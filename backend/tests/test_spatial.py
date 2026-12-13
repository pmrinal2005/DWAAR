import asyncio
import json
from uuid import uuid4

import asyncpg
import pytest

from app.spatial.digipin import encode
from app.spatial.router import NoRoute, Router
from app.spatial.solver import extent, frame_question, vertices


def resolve(client, text="Near Test Park", rid=None, **kwargs):
    body = {
        "transcript": text,
        "lang": "en",
        "request_id": rid or uuid4().hex,
        "input_mode": "typed",
        **kwargs,
    }
    r = client.post("/v1/resolve", json=body)
    assert r.status_code == 200, r.text[:200]
    return r.json()


async def query(admin, sql, *args):
    c = await asyncpg.connect(admin)
    try:
        await c.execute("set search_path=public,extensions")
        return await c.fetchval(sql, *args)
    finally:
        await c.close()


def test_digipin():
    # Output vectors from INDIAPOST-gov/digipin src/digipin.js, v2 storage form.
    for lat, lon, value in [
        (2.5, 63.5, "LLLLLLLLLL"),
        (38.5, 99.5, "8888888888"),
        (13.11179621, 80.20264269, "4T396F42L7"),
        (22.24, 84.84, "2MCT6KFF3K"),
        (20.5, 81.5, "2LLLLLLLLL"),
        (28.6139, 77.209, "39J438TJC7"),
    ]:
        assert encode(lon, lat) == value
    for bad in [(22, 84), (61, 22), (84, float("nan")), (100, 21), (80, 40)]:
        with pytest.raises(ValueError):
            encode(*bad)


def test_rings_and_proof(client, admin):
    r = resolve(client)
    assert r["status"] == "RESOLVED", r["reason_code"]
    assert "digipin" not in r and "not a verified gate pin" in r["reference_label"]
    assert r["proof_hash"] == resolve(client)["proof_hash"]
    assert len(r["hard_exclusions"]) == 2
    assert r["anchor_point"] == [84.8345, 22.24022] and r["anchor_point"] == r["anchor"]["point"]
    assert all(84.78 < x < 84.9 and 22.2 < y < 22.28 for x, y in vertices(r["rings"]["search"]))
    assert r["bbox"] == extent(
        r["rings"]["search"], r["route_polyline"], r["anchor_point"], r["vehicle_stop_point"]
    )
    assert asyncio.run(
        query(
            admin,
            """with r as (select (evidence->'rings_wkb') w from resolutions where id=$1),
      g as (select st_setsrid(st_geomfromwkb(decode(w->>i,'hex')),32645) geom,i from r,generate_series(0,2) i)
      select bool_and(st_isvalid(geom) and st_isempty(st_intersection(geom,x.geom2)) and
         st_coveredby(geom,(select geom from g where i=2))) from g cross join (select st_union(geom) geom2 from map_exclusions) x""",
            r["id"],
        )
    )
    assert asyncio.run(
        query(
            admin,
            "select wgs(metric_point($1,$2))->'coordinates'=$3::jsonb",
            *r["anchor_point"],
            json.dumps(r["anchor_point"]),
        )
    )
    bad = resolve(client, "Near Test Park not near Test Park")
    assert bad["reason_code"] == "CONTRADICTORY_CONSTRAINTS"
    assert bad["geometry"] is bad["center"] is None and "rings" not in bad and not bad["route"]
    assert (
        resolve(client, "Near Test Park near Station School")["reason_code"]
        == "CONTRADICTORY_CONSTRAINTS"
    )
    assert (
        resolve(client, "left of Test Park and right of Test Park")["reason_code"]
        == "CONTRADICTORY_CONSTRAINTS"
    )
    assert resolve(client, "5 minutes near Test Park")["reason_code"] == "UNDERSPECIFIED"


def test_measured_route(client):
    r = resolve(client, "50 m by road from Test Park")
    assert r["reason_code"] == "AMBIGUOUS_FRAME"
    q = r["clarification"]
    assert len(q["candidate_ids"]) == 2
    selected = client.post(
        "/v1/clarify",
        json={"token": q["token"], "candidate_id": q["candidate_ids"][0], "graph_revision": 1},
    ).json()
    assert selected["status"] == "RESOLVED"
    assert selected["route_polyline"][-1] == q["candidates"][0]["point"]


def test_tight_verified(client, admin):
    asyncio.run(
        query(
            admin,
            """update landmarks set verified_entrance_geom=point_geom,verified_entrance_bearing=30,
           entrance_access_status='verified' where name='Test Park'""",
        )
    )
    r = resolve(client)
    assert r["reason_code"] == "EXACT_GATE_VERIFIED" and 0 < r["rings"]["areas"][0] < 50
    assert r["digipin"] == encode(*r["entrance_point"])
    for relation in ("left", "right"):
        result = resolve(client, relation + " of Test Park")
        assert result["reason_code"] == "BOUNDED_AREA_ONLY" and "digipin" not in result
        assert result["proof"][2]["evidence"] == "Verified entrance bearing"


def test_directed_corridor(client, admin):
    r = resolve(client, "From First Bank to Second Bank")
    assert r["status"] == "RESOLVED"
    assert len(r["route_polyline"]) >= 6
    assert [84.8345, 22.2401] in r["route_polyline"]
    assert asyncio.run(
        query(
            admin,
            """with r as (select st_setsrid(st_geomfromwkb(decode(evidence->>'route_wkb','hex')),32645) as path from resolutions where id=$1)
        select st_coveredby(path,(select st_buffer(st_union(line_geom),.01) from road_edges)) from r""",
            r["id"],
        )
    )
    asyncio.run(query(admin, "update road_edges set oneway='yes'"))
    assert resolve(client, "From Second Bank to First Bank")["status"] == "UNRESOLVABLE"
    assert resolve(client, "From First Bank to Second Bank")["status"] == "RESOLVED"


def test_compact_graph(client, admin):
    async def check():
        c = await asyncpg.connect(admin)
        try:
            async with c.transaction():
                graph = Router(False)
                await graph.load(c)
                assert graph.memory_bytes < 15_000_000
                assert len((await graph.path(c, {2: 0}, {7: 0}, set()))[-1]) == 5
                blocked = await c.fetchval("select id from road_edges where source_node=4")
                with pytest.raises(NoRoute):
                    await graph.path(c, {2: 0}, {7: 0}, {blocked})
        finally:
            await c.close()

    asyncio.run(check())


def test_three_branches(client):
    ring = resolve(client)["rings"]["core"]
    result = frame_question(
        [({"region": ring, "center": [84.8345 + i * 0.001, 22.24]}, i, f"Frame {i}") for i in range(4)]
    )
    assert len(result.data["branches"]) == len(result.choices) == 4


def test_actual_frame_branches(client, admin):
    asyncio.run(
        query(
            admin,
            """insert into road_edges(zone_id,osm_way_id,source_node,target_node,oneway,length_m,line_geom)
        select zone_id,200+k,101+k,201+k,'no',st_length(e),e from landmarks l cross join generate_series(0,3) k
        cross join lateral (select st_translate(st_rotate(st_makeline(st_makepoint(-45,6),st_makepoint(45,6)),
              radians(k*90)),st_x(l.point_geom),st_y(l.point_geom)) as e) s where l.name='Station School'""",
        )
    )
    r = resolve(client, "left of Station School")
    assert r["reason_code"] == "AMBIGUOUS_FRAME" and len(r["branches"]) >= 3
    q = r["clarification"]
    assert len(q["candidate_ids"]) == len(r["branches"])
    picked = client.post(
        "/v1/clarify",
        json={"token": q["token"], "candidate_id": q["candidate_ids"][1], "graph_revision": 1},
    ).json()
    assert picked["status"] == "RESOLVED"
    assert picked["center"] == r["branches"][1]["center"]


def test_lane_exclusion(client, admin):
    asyncio.run(
        query(
            admin,
            """insert into road_edges(zone_id,osm_way_id,source_node,target_node,oneway,length_m,line_geom,name)
      select id,700,501,502,'no',st_length(line),line,'North Lane' from coverage_zones
      cross join lateral (select st_makeline(metric_point(84.834,22.2407),metric_point(84.835,22.2407)) as line) s where active""",
        )
    )
    r = resolve(client, "Near Test Park not North Lane")
    assert r["status"] == "RESOLVED" and len(r["hard_exclusions"]) == 3
    assert asyncio.run(
        query(
            admin,
            """select not st_intersects(st_buffer(line_geom,8),
        st_setsrid(st_geomfromwkb(decode(evidence->'rings_wkb'->>2,'hex')),32645))
        from resolutions r,road_edges e where r.id=$1 and e.name='North Lane'""",
            r["id"],
        )
    )
