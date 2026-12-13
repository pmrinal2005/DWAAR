from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from pydantic import ValidationError

from app.auth.session import sha
from app.db.pool import DB, Context
from app.routes.graph import PLACE
from app.routes.uploads import multipart, read_file
from app.schemas.requests import Decision, Draft, Duplicate, Rejection

router = APIRouter(prefix="/v1")
ACTIONS = {
    "Create": "insert",
    "Edit": "update",
    "Alias": "update",
    "Merge": "merge",
    "Rollback": "rollback",
    "Deprecate": "deprecate",
}


async def check_duplicates(db: Context, item: Duplicate):
    rows = await db.conn.fetch(
        """with search as (select metric_point($1,$2) as p,lower($3) as n)
      select l.name,wgs(l.point_geom)->'coordinates' as point,round(st_distance(l.point_geom,s.p))::int as distance,
        max(greatest(similarity(lower(a.alias),s.n),case when s.n ~ '[a-z]' and
          dmetaphone(a.alias)=dmetaphone(s.n) then .85 else 0 end)) as similarity
      from landmarks l join coverage_zones z on z.id=l.zone_id cross join search s cross join lateral
        (select l.name as alias union all select alias_text from landmark_aliases where landmark_id=l.id) a
      where z.slug=$4 and l.status!='deprecated' and st_dwithin(l.point_geom,s.p,350)
      group by l.id,s.p having min(st_distance(l.point_geom,s.p))<30 or max(similarity(lower(a.alias),s.n))>.23
        or bool_or(s.n ~ '[a-z]' and dmetaphone(a.alias)=dmetaphone(s.n))
      order by similarity desc,distance,l.name limit 8""",
        *item.point,
        item.name,
        db.actor.tenant,
    )
    return [dict(row) for row in rows]


@router.post("/proposals/duplicates")
async def duplicates(item: Duplicate, db: DB):
    return await check_duplicates(db, item)


async def gap_list(db: Context, limit=100):
    rows = await db.conn.fetch(
        """select q.id,q.normalized_public_mention as name,q.demand_count as demand,
      q.first_seen_at as first,q.last_seen_at as last,z.name as zone,wgs(q.cell_geom) as cell,
      exists(select from pending_commits p where p.state='pending' and
        (p.payload_json->>'gap_id'=q.id::text or lower(p.payload_json->>'name')=lower(q.normalized_public_mention))) as drafted
      from coverage_gap_queue q join coverage_zones z on z.id=q.zone_id where z.slug=$1
      order by demand_count desc,last_seen_at desc limit $2""",
        db.actor.tenant,
        limit,
    )
    items = []
    cells = []
    for r in rows:
        item = {k: r[k] for k in ("id", "name", "demand", "first", "last", "zone")}
        item.update(
            district="Sundargarh",
            aliases=[],
            lang="en",
            category="Public landmark",
            status="Drafted" if r["drafted"] else "Open",
            trend=[r["demand"]],
            duplicate_check=r["drafted"],
            history=[],
        )
        items.append(item)
        if r["cell"]:
            cells.append({"region": r["cell"], "demand": r["demand"], "zone": r["zone"]})
    return {"items": items, "cells": cells}


@router.get("/coverage-gaps")
async def gaps(db: DB):
    return await gap_list(db)


async def proposal_list(db: Context, proposal_id: UUID | None = None):
    rows = await db.conn.fetch(
        """select p.id,z.name as zone,p.state,p.payload_json d,p.base_version,
      coalesce(l.version,0) as current_version,p.payload_hash as hash,p.created_at as as_of,p.rejection,
      p.proposer_actor_id,p.source_channel,p.submitted_by,
      case when p.source_channel='ui' and p.submitted_by<>p.proposer_actor_id then
        supervisor_handle(p.proposer_actor_id::uuid) end as handle,
      a.id as audit_id,a.action as decision,supervisor_handle(a.reviewer_id) as reviewer,a.before_hash,a.after_hash,
      a.new_graph_revision,a.committed_at,a.target_id as committed_id
      from pending_commits p join coverage_zones z on p.zone_id=z.id left join landmarks l on l.id=p.target_id
      left join audit_log a on a.proposal_id=p.id where z.slug=$1 and ($2::uuid is null or p.id=$2)
      order by p.created_at desc limit 100""",
        db.actor.tenant,
        proposal_id,
    )
    results = []
    for row in rows:
        p = {k: row[k] for k in ("id", "zone", "state", "current_version", "hash", "as_of")}
        proposer = row["handle"] or (
            "Session " + row["submitted_by"][:8]
            if row["source_channel"] == "ui"
            else row["proposer_actor_id"]
        )
        p.update(
            **{k: v for k, v in row["d"].items() if k not in ("category", "name")},
            base_version=row["base_version"] or 0,
            proposer=proposer,
            payload_hash=row["hash"],
            district="Sundargarh",
        )
        if p["state"] == "pending" and p["base_version"] != p["current_version"]:
            p["state"] = "stale"
        if row["rejection"]:
            p["rejection"] = row["rejection"]
        if row["audit_id"]:
            p["audit"] = {
                "id": row["audit_id"],
                "reviewer": row["reviewer"],
                "action": row["decision"],
                "before": row["before_hash"] or "",
                "after": row["after_hash"] or "",
                "graph_revision": row["new_graph_revision"] or row["d"]["revision_at_draft"],
                "timestamp": row["committed_at"],
            }
            p.update(
                audit_log=p["audit"],
                target_id=row["committed_id"],
                graph_revision=row["new_graph_revision"],
            )
        results.append(p)
    return results


@router.get("/proposals")
async def proposals(db: DB):
    activity = await db.conn.fetch(
        """select supervisor_handle(a.reviewer_id) as name,a.action as tool,
        a.committed_at as timestamp from audit_log a join pending_commits p on p.id=a.proposal_id
        join coverage_zones z on z.id=p.zone_id where z.slug=$1 order by a.id desc limit 30""",
        db.actor.tenant,
    )
    return {"items": await proposal_list(db), "activity": [dict(r) for r in activity]}


@router.get("/proposals/{id}")
async def detail(id: UUID, db: DB):
    items = await proposal_list(db, id)
    if not items:
        raise HTTPException(404, "Proposal not found")
    return items[0]


async def draft(db: Context, item: Draft, attachment=None, proposer_ref=None):
    zone_id = await db.conn.fetchval(
        "select id from coverage_zones where active and slug=$1", db.actor.tenant
    )
    if not zone_id or (db.supervisor and db.supervisor["zone_id"] != zone_id):
        raise HTTPException(403, "Zone unavailable")
    before = None
    target = None
    version = 0
    category = item.category or "public landmark"
    if item.action != "Create":
        found = await db.conn.fetch(
            f"""select {PLACE} as place,l.id,l.category from landmarks l
           where l.zone_id=$1 and (l.id::text=$2 or lower(l.name)=lower($2)) limit 2""",
            zone_id,
            item.target,
        )
        if len(found) != 1:
            raise HTTPException(409, "Choose a single existing landmark")
        old = found[0]["place"]
        before = {k: old[k] for k in ("name", "point", "aliases", "version", "status")}
        version = before["version"]
        target = found[0]["id"]
        category = item.category or found[0]["category"]
    after = {
        "name": item.name,
        "point": item.point,
        "status": "canonical",
        "version": version + 1,
        "aliases": sorted(set(item.aliases)),
    }
    if item.action in ("Alias", "Merge"):
        merged = sorted(set(before["aliases"] + item.aliases + [item.name]) - {before["name"]})
        if merged == sorted(before["aliases"]):
            raise HTTPException(422, "Add a distinct public alias")
        after.update(before, version=version + 1, aliases=merged)
        category = old["category"]
    if item.action == "Deprecate":
        after.update(before, version=version + 1, status="deprecated")
    if item.action == "Rollback":
        previous = await db.conn.fetchval(
            """select payload_json->'before' from pending_commits
            where target_id=$1 and state='consumed' and base_version=$2 order by consumed_at desc limit 1""",
            target,
            version - 1,
        )
        if not previous:
            raise HTTPException(409, "Previous snapshot unavailable")
        after = {**previous, "version": version + 1}
    payload = {
        "action": item.action,
        "name": after["name"],
        "before": before,
        "after": after,
        "category": category,
        "target": str(target) if target else None,
        "zone_id": str(zone_id),
        "duplicates": await check_duplicates(db, item),
        "evidence": item.evidence,
        "attachments": [],
        "demand": 0,
        "revision_at_draft": await db.conn.fetchval("select max(revision) from graph_revisions"),
    }
    if attachment:
        binary, mime = attachment
        payload["attachments"] = [mime + " sha256:" + sha(binary)]
    if item.gap_id:
        count = await db.conn.fetchval(
            "select demand_count from coverage_gap_queue where id=$1 and zone_id=$2",
            item.gap_id,
            zone_id,
        )
        if not count:
            raise HTTPException(409, "Gap no longer available")
        payload.update(gap_id=str(item.gap_id), demand=count)
    proposer = proposer_ref or (str(db.supervisor["id"]) if db.supervisor else db.actor.id)
    pid = await db.conn.fetchval(
        """insert into pending_commits(zone_id,entity,target_id,action,base_version,
      payload_json,payload_hash,proposer_actor_id,submitted_by,source_channel)
      values($1,$2,$3,$4,$5,$6::jsonb,encode(digest($6::jsonb::text,'sha256'),'hex'),$7,$8,$9) returning id""",
        zone_id,
        "landmark_aliases" if item.action == "Alias" else "landmarks",
        target,
        ACTIONS[item.action],
        version or None,
        payload,
        proposer,
        db.actor.id,
        "teamski" if proposer_ref else "ui",
    )
    if attachment:
        await db.conn.execute(
            "insert into proposal_evidence values($1,$2,$3,$4)", pid, sha(binary), mime, binary
        )
    return await detail(pid, db)


@router.post("/proposals")
async def submit(request: Request, db: DB):
    async with multipart(request) as form:
        try:
            item = Draft.model_validate_json(form.get("proposal", ""))
        except (ValidationError, TypeError):
            raise HTTPException(422, "Invalid public landmark draft") from None
        attachment = await read_file(form.get("attachment")) if form.get("attachment") else None
        if attachment:
            content, mime = attachment
            headers = {
                "image/jpeg": b"\xff\xd8\xff",
                "image/png": b"\x89PNG\r\n\x1a\n",
                "application/pdf": b"%PDF-",
            }
            if mime not in headers or not content.startswith(headers[mime]):
                raise HTTPException(415, "Attach a PDF, JPEG or PNG")
        return await draft(db, item, attachment)


async def decide(id: UUID, decision: Decision, db: Context, reason=None):
    if not db.supervisor:
        raise HTTPException(403, "Supervisor Authorization Key required")
    await db.conn.fetchval(
        "select apply_approved_commit($1,$2,$3,$4,$5)",
        id,
        db.supervisor["id"],
        decision.expected_payload_hash,
        decision.expected_base_version,
        reason,
    )
    return await detail(id, db)


@router.post("/proposals/{id}/approve")
async def approve(id: UUID, decision: Decision, db: DB):
    return await decide(id, decision, db)


@router.post("/proposals/{id}/reject")
async def reject(id: UUID, decision: Rejection, db: DB):
    return await decide(id, decision, db, decision.reason)
