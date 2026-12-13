import asyncio
import secrets
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import asyncpg
from fastapi import APIRouter, HTTPException

from app.auth import review_token
from app.auth.session import canonical, sha
from app.db.pool import DB, snapshot
from app.parser import pipeline
from app.parser.patascript_v3 import validate_ast
from app.parser.prepass import normalize
from app.parser.prune_client import GatewayUnavailable, recovery
from app.schemas.requests import Clarify, Resolve
from app.schemas.responses import Result
from app.spatial.solver import Outcome, abstain, solve

router = APIRouter(prefix="/v1")


def unavailable(reason):
    return Outcome("TEMPORARILY_UNAVAILABLE", reason)


async def run(db, text, lang, ast=None, parser=None, choice=None, special=None):
    if ast is None and not special:
        try:
            ast, parser = await pipeline.parse(db, text, lang)
        except ValueError:
            special = abstain("UNUSABLE_SPEECH")
        except GatewayUnavailable:
            special = unavailable("GATEWAY_OUTAGE")
    rev = await snapshot(db.conn)
    version = rev["revision"]
    as_of = rev["published_at"].isoformat()
    outcome = special
    if not outcome and version == 0:
        outcome = unavailable("GATEWAY_OUTAGE")
    if not outcome:
        try:
            # Roll back the subtransaction on cancellation. The outer transaction
            # can still persist the honest outage and its idempotency record.
            async with db.conn.transaction():
                async with asyncio.timeout(2.9):
                    outcome = await solve(db, ast, version, as_of, choice)
        except (TimeoutError, asyncpg.QueryCanceledError, ValueError):
            outcome = unavailable("SOLVER_TIMEOUT")
    rid = uuid4()
    result = {
        "id": str(rid),
        "text": text,
        "lang": lang,
        "zone": "Rourkela",
        "operator": "Private session",
        "graph_revision": version,
        "as_of": as_of,
        "parser": parser or pipeline.DETERMINISTIC,
        **outcome.fields(),
    }
    if ast:
        result["ast"] = ast.view()
    if outcome.choices:
        token = secrets.token_urlsafe(32)
        expiry = datetime.now(timezone.utc) + timedelta(seconds=180)
        result["clarification"] = {
            "token": token,
            "question": outcome.question,
            "expires_at": expiry.isoformat(),
            "graph_revision": version,
            "candidate_ids": list(outcome.choices),
            "candidates": [
                {"id": k, "label": v["label"], "point": v["point"]} for k, v in outcome.choices.items()
            ],
        }
    await db.conn.execute(
        """insert into resolutions(id,graph_revision,result,ast,evidence) values($1,$2,$3,$4,$5)""",
        rid,
        version,
        result,
        ast.wire() if ast else None,
        outcome.evidence,
    )
    if outcome.choices:
        choices = {
            k: {**v, "binding": {**(choice or {}), **v["binding"]}} for k, v in outcome.choices.items()
        }
        await db.conn.execute(
            """insert into clarifications(token_hash,resolution_id,graph_revision,choices,expires_at)
            values($1,$2,$3,$4,$5)""",
            sha(token),
            rid,
            version,
            choices,
            expiry,
        )
    return result


@router.post("/resolve", response_model=Result, response_model_exclude_unset=True)
async def resolve(body: Resolve, db: DB):
    digest = sha(canonical(body.model_dump(exclude_unset=True)))
    created = await db.conn.fetchval(
        """insert into idempotency_keys(operation,request_id,body_hash)
        values('resolve',$1,$2) on conflict do nothing returning true""",
        body.request_id,
        digest,
    )
    if not created:
        row = await db.conn.fetchrow(
            """select k.body_hash,r.result from idempotency_keys k join resolutions r on r.id=k.resolution_id
            where k.operation='resolve' and k.request_id=$1""",
            body.request_id,
        )
        if not row or row["body_hash"] != digest:
            raise HTTPException(409, "Request ID already used for a different input")
        return row["result"]
    if body.input_mode == "voice_reviewed":
        await review_token.consume(db, body)
    result = await run(db, normalize(body.transcript), body.lang)
    await db.conn.execute(
        "update idempotency_keys set resolution_id=$1 where operation='resolve' and request_id=$2",
        result["id"],
        body.request_id,
    )
    return result


@router.post("/clarify", response_model=Result, response_model_exclude_unset=True)
async def clarify(body: Clarify, db: DB):
    token = sha(body.token)
    row = await db.conn.fetchrow(
        """select c.*,r.result,r.ast from clarifications c join resolutions r on r.id=c.resolution_id
        where token_hash=$1 for update of c""",
        token,
    )
    if not row:
        raise HTTPException(403, "Unknown clarification")
    if row["consumed_at"]:
        raise HTTPException(409, "Already answered")
    if row["expires_at"] <= datetime.now(timezone.utc):
        raise HTTPException(410, "Question expired")
    if row["graph_revision"] != body.graph_revision:
        raise HTTPException(409, "Question revision mismatch")
    choices = row["choices"]
    selected = body.candidate_id
    result = row["result"]
    text, lang = result["text"], result["lang"]
    parser = result["parser"]
    if selected is not None and selected not in choices:
        raise HTTPException(422, "Not an issued option")
    if selected is None and not body.user_reply:
        raise HTTPException(422, "Choose an issued option")
    await db.conn.execute(
        "update clarifications set consumed_at=clock_timestamp() where token_hash=$1", token
    )
    if selected is None:
        try:
            selected, receipt = await recovery(
                db,
                "disambiguation",
                normalize(body.user_reply),
                lang,
                {k: c["label"] for k, c in choices.items()},
            )
            parser["repaired"] = receipt
        except GatewayUnavailable:
            return await run(db, text, lang, special=unavailable("GATEWAY_OUTAGE"))
    current = await snapshot(db.conn)
    binding = choices[selected]["binding"] if current["revision"] == body.graph_revision else None
    return await run(db, text, lang, validate_ast(row["ast"], text), parser, binding)
