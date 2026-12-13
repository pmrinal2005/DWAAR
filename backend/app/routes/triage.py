import asyncio
import re
from uuid import uuid4

import asyncpg
from fastapi import APIRouter

from app.db.pool import DB, snapshot
from app.parser.deterministic import parse
from app.parser.prepass import normalize
from app.schemas.requests import Batch
from app.spatial.solver import solve

router = APIRouter(prefix="/v1/triage")
ASSUMPTIONS = {"minutes_per_review": 2, "review_when": "not resolved", "advisory_only": True}


async def assess(db, text, rev, remaining):
    if remaining < 0.05:
        return "TEMPORARILY_UNAVAILABLE", "SOLVER_TIMEOUT"
    if not rev["revision"]:
        return "TEMPORARILY_UNAVAILABLE", "GATEWAY_OUTAGE"
    lang = (
        "or"
        if re.search("[\u0b00-\u0b7f]", text)
        else "hi"
        if re.search("[\u0900-\u097f]", text)
        else "en"
    )
    try:
        ast = parse(normalize(text), lang)
    except ValueError:
        return "UNRESOLVABLE", "UNUSABLE_SPEECH"
    try:
        async with db.conn.transaction():
            async with asyncio.timeout(min(remaining, 2.9)):
                outcome = await solve(
                    db, ast, rev["revision"], rev["published_at"].isoformat(), queue=False
                )
        return outcome.status, outcome.reason
    except (asyncpg.QueryCanceledError, TimeoutError, ValueError):
        return "TEMPORARILY_UNAVAILABLE", "SOLVER_TIMEOUT"


@router.post("/batch")
async def batch(body: Batch, db: DB):
    rev = await snapshot(db.conn)
    deadline = asyncio.get_running_loop().time() + 16
    rows = []
    for i, text in enumerate(body.addresses):
        status, reason = await assess(db, text, rev, deadline - asyncio.get_running_loop().time())
        rows.append(
            {
                "id": str(uuid4()),
                "masked": f"Row {i + 1} / " + " ".join("***" for _ in text.split()[:8]),
                "status": status,
                "reason_code": reason,
                "action": "Check handoff area" if status == "RESOLVED" else "Request address detail",
            }
        )
    hours = sum(r["status"] != "RESOLVED" for r in rows) * ASSUMPTIONS["minutes_per_review"] / 60
    bid = await db.conn.fetchval(
        "insert into triage_batches(reviewer_hours,assumptions) values($1,$2) returning id",
        hours,
        ASSUMPTIONS,
    )
    await db.conn.executemany(
        """insert into triage_rows(id,batch_id,masked,status,reason_code,action)
        values($1,$2,$3,$4,$5,$6)""",
        [(r["id"], bid, r["masked"], r["status"], r["reason_code"], r["action"]) for r in rows],
    )
    return {"rows": rows, "reviewer_hours": hours, "assumptions": ASSUMPTIONS}


@router.get("")
async def list_triage(db: DB):
    rows = await db.conn.fetch(
        """select id,masked,status,reason_code,action from triage_rows order by created_at desc,id limit 100"""
    )
    return {"limit": 100, "private_rows": [dict(r) for r in rows], "historical": []}
