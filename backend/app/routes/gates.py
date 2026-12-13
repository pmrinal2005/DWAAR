"""Release evidence is a reviewed deployment artifact, not writable through HTTP."""

import json
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from app.parser.adaption_client import promoted


class Check(BaseModel):
    model_config = ConfigDict(extra="forbid")
    state: Literal["Pass", "Fail"]
    evidence: str = Field(min_length=8, max_length=220)


class Publication(BaseModel):
    model_config = ConfigDict(extra="forbid")
    origin: str
    run_id: str
    checkpoint: str
    graph_revision: int
    checks: dict[str, Check]


RELEASE = Path(__file__).resolve().parents[2] / "published" / "release.json"
CHECKS = {
    "Locked three-way model comparison": ["Locked 180-row comparison and promotion"],
    "Geometry, basemap and real-phone offline": [
        "Five OSM landmarks",
        "Healed landmark and satellite evidence",
        "Desktop and mobile HUD",
        "Phone restart in airplane mode",
        "Fuzzy payload audit",
    ],
    "Production governance and privacy": [
        "Supabase RLS and rejection suite",
        "Server and proxy log audit",
    ],
    "Live sponsor evidence": [
        "Pinned Adaption resolution",
        "Verified Prune left/right pair",
        "Teamski to independent reviewer",
    ],
}


async def readiness(db, report, receipts, pair):
    checks = {}
    if RELEASE.exists():
        try:
            release = Publication.model_validate_json(RELEASE.read_bytes())
            revision = await db.conn.fetchval("select max(revision) from graph_revisions")
            if (release.origin, release.run_id, release.checkpoint, release.graph_revision) == (
                db.cfg.public_url,
                report["run_id"],
                report["checkpoint"],
                revision,
            ):
                checks = release.checks.copy()
        except (ValidationError, json.JSONDecodeError):
            pass
    model = promoted(db.cfg, report)
    if report.get("complete"):
        checks["Locked 180-row comparison and promotion"] = Check(
            state="Pass" if model else "Fail", evidence="Locked run " + report["run_id"]
        )
    else:
        checks.pop("Locked 180-row comparison and promotion", None)
    if not model:
        checks.pop("Pinned Adaption resolution", None)
    if not db.cfg.mcp:
        checks.pop("Teamski to independent reviewer", None)
    if (
        len(receipts) != 2
        or len({r["signature"] for r in receipts if r["state"] == "verified"}) != 2
        or len({p["parse"] for p in pair}) != 2
    ):
        checks.pop("Verified Prune left/right pair", None)
    return [
        {
            "name": name,
            "checks": [
                {"name": c, **(checks[c].model_dump() if c in checks else {"state": "Untested"})}
                for c in names
            ],
        }
        for name, names in CHECKS.items()
    ]
