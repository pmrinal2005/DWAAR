import json
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, HTTPException

from app.db.pool import DB
from app.parser import adaption_client, deterministic, prune_client
from app.routes.gates import readiness
from app.schemas.requests import ParseExample

router = APIRouter(prefix="/v1")
PUBLISHED = Path(__file__).resolve().parents[2] / "published"
EVAL = PUBLISHED / "locked.json"
PRUNE = PUBLISHED / "prune.json"


def load_report():
    if not EVAL.exists():
        return None
    report = json.loads(EVAL.read_text())
    if (
        not report.get("locked")
        or report.get("dataset") != (PUBLISHED.parent / "eval" / "locked.sha256").read_text().strip()
    ):
        return None
    return report


@router.get("/trust")
async def trust(db: DB):
    report = db.state.report or {
        "date": datetime.now(timezone.utc).isoformat(),
        "run_id": "Not run",
        "dataset": "Unmeasured",
        "checkpoint": "Not configured",
        "version": "patascript_v3",
        "locked": False,
        "promotion": "Pending",
        "evaluations": [],
        "replays": [],
        "limitations": ["No locked evaluation has been published."],
    }
    proof = json.loads(PRUNE.read_text()) if PRUNE.exists() else {}
    receipts = []
    for m in proof.get("examples", []):
        metadata = m["metadata"]
        verified = prune_client.verify(metadata, db.cfg.prune_public)
        fields = (
            {
                k: str(metadata[k])
                for k in ["receipt_model", "cache_hit", "tokens_saved", "receipt_signed_at"]
                if k in metadata
            }
            if verified == "verified"
            else {}
        )
        receipts.append(
            {
                "route": "public schema repair",
                "state": verified,
                "signature": metadata.get("receipt_signature"),
                "fields": fields,
            }
        )
    gates = await readiness(db, report, receipts, proof.get("pair", []))
    return {
        **report,
        "gates": gates,
        "receipts": receipts,
        "pair": proof.get("pair", []),
        "rejections": proof.get("rejections"),
    }


@router.post("/trust/parse")
async def parse_example(body: ParseExample, db: DB):
    report = db.state.report
    if not report or report["run_id"] != body.run_id:
        raise HTTPException(404, "Locked run unavailable")
    for row in report["evaluations"]:
        if row["example_id"] != body.example_id:
            continue
        if body.model == "Deterministic":
            return deterministic.parse(row["transcript"], row["lang"]).view()
        # The two paid lanes are replayed only from their published, locked executions.
        model = next(m for m in row["models"] if m["model"] == body.model)
        if model["ast"] is None:
            raise HTTPException(503, "No measured parse for this model")
        return model["ast"]
    raise HTTPException(404, "Unknown example")


@router.get("/sponsor-status")
async def sponsors(db: DB):
    cfg, state = db.cfg, db.state
    active = adaption_client.promoted(cfg, state.report)
    key_loaded = prune_client.public_key(cfg.prune_public) is not None
    return [
        {
            "name": "Adaption AI",
            "role": "Linguistic parser only",
            "state": state.adaption_state
            if active
            else ("Fallback" if cfg.adaption_key else "Not configured"),
            "details": {
                "run_id": cfg.run or None,
                "checkpoint_hash": cfg.checkpoint or None,
                "parser": "Active" if active else "Gated; deterministic baseline",
            },
            "active": active,
            "hash": cfg.checkpoint,
        },
        {
            "name": "Prune Pro",
            "role": "Recovery only",
            "semantic_cache": False,
            "key_loaded": key_loaded,
            "state": ("Live" if state.prune_state == "verified" else "Unavailable")
            if prune_client.configured(cfg)
            else "Not configured",
            "details": {
                "semantic_cache": "off",
                "template_cache": "off",
                "Ed25519 key": "Loaded" if key_loaded else "Not configured",
                "latest verification": state.prune_state,
            },
        },
        {
            "name": "Teamski Pro",
            "role": "Read gaps and draft proposals only",
            "active": bool(cfg.mcp),
            "state": ("Live" if state.mcp_used else "Unavailable") if cfg.mcp else "Not configured",
            "details": {
                "path": "/mcp",
                "transport": "Stateless Streamable HTTP",
                "connection": "Observed a tool call" if state.mcp_used else "Not observed",
                "approval": "Disabled",
            },
        },
    ]
