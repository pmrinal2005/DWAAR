from fastapi import APIRouter, Query, Request, Response

from app.auth.session import Actor, issue
from app.db.pool import DB, transaction
from app.schemas.responses import Anchor

router = APIRouter(prefix="/v1")


@router.get("/health")
async def health(request: Request):
    state = request.app.state
    async with transaction(state, Actor("", state.cfg.tenant, "health"), health=True) as db:
        row = await db.conn.fetchrow(
            "select 1 as ok, (select max(revision) from graph_revisions) as graph_revision"
        )
        return {"ok": bool(row["ok"]), "graph_revision": row["graph_revision"]}


@router.post("/session")
async def session(request: Request):
    return issue(request.app.state.cfg)


@router.post("/auth/logout", status_code=204)
async def logout(db: DB):
    return Response(status_code=204)


@router.get("/graph")
async def graph(db: DB):
    z = await db.conn.fetchrow(
        """select z.slug,z.name,z.metric_srid,z.precision_m::float8,
        wgs(st_geometryn(z.boundary_geom,1)) as boundary, wgs(st_pointonsurface(z.boundary_geom))->'coordinates' as center,
        g.revision,g.published_at,g.notes from coverage_zones z cross join lateral
        (select * from graph_revisions order by revision desc limit 1) g where z.active and z.slug=$1""",
        db.actor.tenant,
    )
    points = z["boundary"]["coordinates"][0]
    x, y = zip(*points)
    return {
        "graph_revision": z["revision"],
        "as_of": z["published_at"],
        "change": z["notes"],
        "bbox": [min(x), min(y), max(x), max(y)],
        "metric_srid": z["metric_srid"],
        "coverage_zones": [
            {
                "slug": z["slug"],
                "name": z["name"],
                "crs": "EPSG:32645",
                "precision_m": z["precision_m"],
                "boundary": z["boundary"],
                "center": z["center"],
                "anchors": [],
                "labels": [],
            }
        ],
        "user": {"name": "Session " + db.actor.id[:8], "role": "Rider", "zones": [z["name"]]},
    }


PLACE = """jsonb_build_object('id',l.id,'name',l.name,'source',l.source,'osm_id',l.osm_id,'osm_type',l.osm_type,
    'lang','en','point',wgs(l.point_geom)->'coordinates','status',l.status,'version',l.version,
    'graph_revision',l.graph_revision,'category',l.category,'half_life_days',l.half_life_days,
    'last_verified',case when l.source='hub_verified' then l.updated_at end,
    'aliases',array(select alias_text from landmark_aliases where landmark_id=l.id order by alias_text))"""


@router.get("/anchors", response_model=list[Anchor])
async def anchors(db: DB, limit: int = Query(default=500, ge=1, le=500)):
    rows = await db.conn.fetch(
        f"""select {PLACE} as place from landmarks l join coverage_zones z on z.id=l.zone_id
        where z.active and z.slug=$1 and l.status='canonical'
        order by l.source,l.graph_revision desc,l.name,l.id limit $2""",
        db.actor.tenant,
        limit,
    )
    return [r["place"] for r in rows]


@router.get("/notifications")
@router.get("/clarifications")
@router.get("/resolutions")
async def deferred(db: DB):
    return []
