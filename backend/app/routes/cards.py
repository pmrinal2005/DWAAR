import hmac
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, HTTPException, Query
from ulid import ULID

from app.auth.session import capability, sha
from app.db.pool import DB
from app.schemas.requests import Feedback, NewCard, Observation
from app.schemas.responses import Card
from app.spatial.svg_renderer import render

router = APIRouter(prefix="/v1")
EXACT_FIELDS = (
    "bbox",
    "route",
    "roads",
    "waypoints",
    "anchor",
    "center",
    "rings",
    "entrance",
    "stop",
    "branches",
    "exclusions",
    "digipin",
    "reference",
    "reason_code",
    "anchor_point",
    "entrance_point",
    "vehicle_stop_point",
)


def present(row, db):
    if row["expires_at"] <= datetime.now(timezone.utc):
        raise HTTPException(410, "Drop Card expired")
    card = row["payload"]
    card["cap"] = capability(db.cfg, row["id"])
    if row["tier"] == "exact" and card.get("fuzzy_id"):
        card["fuzzy_cap"] = capability(db.cfg, card["fuzzy_id"])
    return card


async def access(db, id, cap):
    if cap is not None:
        if not cap.isascii() or not hmac.compare_digest(capability(db.cfg, id), cap):
            raise HTTPException(403, "Invalid Drop Card capability")
        await db.conn.execute(
            "select set_config('app.capability_hash',$1,true),set_config('app.card_id',$2,true)",
            sha(cap),
            id,
        )
    row = await db.conn.fetchrow("select * from pata_cards where id=$1", id)
    if not row:
        raise HTTPException(403, "Card unavailable to this session")
    return present(row, db)


async def issue(db, row, tier):
    rid = row["id"]
    old = await db.conn.fetchrow(
        "select * from pata_cards where resolution_id=$1 and tier=$2", rid, tier
    )
    if old:
        return present(old, db)
    r = row["result"]
    fuzzy = tier == "fuzzy"
    card_id = "pata_" + str(ULID())
    expires = datetime.now(timezone.utc) + timedelta(hours=48)
    # Allowlist, not a redacted copy. A fuzzy card never contains a related resource ID.
    card = {
        "id": card_id,
        "tier": tier.title(),
        "version": 1,
        "expires_at": expires.isoformat(),
        "title": "Rourkela handoff area",
        "zone": "Rourkela",
        "lang": r["lang"],
        "graph_revision": row["graph_revision"],
        "status": "RESOLVED",
        "as_of": r["as_of"],
        "svg": await render(db.conn, row["evidence"], fuzzy),
    }
    if fuzzy:
        card["area"] = "Rourkela, Odisha"
    else:
        card.update({k: r[k] for k in EXACT_FIELDS if k in r})
        card["title"] = r["anchor"]["name"]
        steps = [{"text": "Public landmark: " + w["name"]} for w in r["waypoints"][:2]]
        if r.get("digipin"):
            if r["entrance"]["status"] != "verified" or not r["entrance"].get("point"):
                raise HTTPException(409, "Missing entrance evidence")
            steps.append({"text": "Use the verified entrance marked on the card."})
        elif r["rings"]["core"]:
            steps.append({"text": "Confirm the handoff inside the shaded area. No gate is verified."})
        card["steps"] = steps
        card["recipient"] = ["The handoff area matches", "The location needs correction"]
        card["fuzzy_id"] = (await issue(db, row, "fuzzy"))["id"]
    stored = await db.conn.fetchrow(
        """insert into pata_cards(id,resolution_id,tier,capability_hash,payload,expires_at)
        values($1,$2,$3,$4,$5,$6) returning *""",
        card_id,
        rid,
        tier,
        sha(capability(db.cfg, card_id)),
        card,
        expires,
    )
    return present(stored, db)


@router.post("/cards", response_model=Card, response_model_exclude_unset=True)
async def create_card(body: NewCard, db: DB):
    await db.conn.execute(
        "select pg_advisory_xact_lock(hashtextextended($1,1))", str(body.resolution_id)
    )
    row = await db.conn.fetchrow("select * from resolutions where id=$1", body.resolution_id)
    if not row:
        raise HTTPException(403, "Unknown resolution")
    if row["result"]["status"] != "RESOLVED" or not row["evidence"].get("bindings"):
        raise HTTPException(409, "No evidenced handoff area")
    return await issue(db, row, body.tier)


@router.get("/cards", response_model=list[Card], response_model_exclude_unset=True)
async def cards(db: DB, limit: int = Query(50, ge=1, le=50)):
    rows = await db.conn.fetch(
        "select * from pata_cards where expires_at>now() order by created_at desc,id limit $1", limit
    )
    return [present(r, db) for r in rows]


@router.get("/cards/{id}", response_model=Card, response_model_exclude_unset=True)
async def card(id: str, db: DB, cap: str | None = None):
    return await access(db, id, cap)


@router.post("/cards/{id}/recipient-feedback")
async def feedback(id: str, body: Feedback, db: DB, cap: str | None = None):
    await access(db, id, cap)
    await db.conn.execute(
        "insert into recipient_feedback(card_id,choice,correction,report) values($1,$2,$3,$4)",
        id,
        body.choice,
        body.correction,
        body.report,
    )
    return {"accepted": True}


@router.post("/observations")
async def observation(body: Observation, db: DB, cap: str | None = None):
    card = await access(db, body.card_id, cap)
    if card["tier"] != "Exact":
        raise HTTPException(403, "Exact card required")
    await db.conn.execute(
        """insert into delivery_observations(card_id,gnss_accuracy_m,provenance,point_geom)
        values($1,$2,$3,metric_point($4,$5))""",
        body.card_id,
        body.gnss_accuracy_m,
        body.provenance,
        *(body.point or [None, None]),
    )
    return {"accepted": True}
