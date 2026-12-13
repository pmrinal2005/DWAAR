"""Offline importer. Accept Overpass JSON, or a Geofabrik crop with complete ways."""

import argparse
import asyncio
import gzip
import hashlib
import json
import os
from collections import Counter
from pathlib import Path

import asyncpg
import httpx

BOUNDS = "22.20,84.78,22.28,84.90"
CATEGORIES = ("place_of_worship", "bank", "hospital", "school", "fuel", "pharmacy", "park")
POI = "|".join(CATEGORIES)
QUERY = f"""[out:json][timeout:120][bbox:{BOUNDS}];
(node[amenity~"^({POI})$"];way[amenity~"^({POI})$"];
 node[leisure=park];way[leisure=park];node[shop];way[shop];);out center;
(way[highway];way[natural=water];way[barrier];node[barrier];);out geom;"""


def inside(p):
    return 84.78 <= p[0] <= 84.90 and 22.20 <= p[1] <= 22.28


def category(t):
    if t.get("amenity") in CATEGORIES:
        return t["amenity"]
    if t.get("leisure") == "park":
        return "park"
    return t.get("shop")


def pbf_items(path):
    import osmium

    # PBF conversion is an offline-only dependency; it is never loaded on Render.
    for obj in osmium.FileProcessor(path).with_locations():
        tags = dict(obj.tags)
        if not any(k in tags for k in ("amenity", "shop", "leisure", "highway", "natural", "barrier")):
            continue
        if obj.is_node():
            yield {
                "id": obj.id,
                "type": "node",
                "tags": tags,
                "lat": obj.location.lat,
                "lon": obj.location.lon,
            }
        elif obj.is_way() and len(obj.nodes) >= 2:
            yield {
                "id": obj.id,
                "type": "way",
                "tags": tags,
                "nodes": [n.ref for n in obj.nodes],
                "geometry": [{"lon": n.lon, "lat": n.lat} for n in obj.nodes],
            }


def load(args):
    if args.pbf:
        return pbf_items(args.pbf)
    if args.json:
        data = json.loads(
            gzip.decompress(Path(args.json).read_bytes())
            if args.json.endswith(".gz")
            else Path(args.json).read_bytes()
        )
    else:
        response = httpx.post(
            args.endpoint,
            data={"data": QUERY},
            timeout=135,
            headers={"User-Agent": "PataMesh-Rourkela-import/3.0"},
        )
        response.raise_for_status()
        data = response.json()
    if "error" in data or "remark" in data or not data.get("elements"):
        raise RuntimeError(
            "Incomplete Overpass result. No changes made. Supply an approved extract instead."
        )
    return data["elements"]


def export_public_crop(pbf, dest):
    # Strip unrelated POIs, contributor metadata, contact information and private
    # address tags. The highway node IDs and ordered shape vertices are retained.
    fields = {
        "highway",
        "oneway",
        "barrier",
        "junction",
        "access",
        "shop",
        "amenity",
        "leisure",
        "natural",
        "name",
        "name:en",
        "name:hi",
        "name:or",
        "short_name",
        "alt_name",
        "brand",
        "official_name",
    }
    elements = []
    for item in pbf_items(pbf):
        t = item["tags"]
        if not (
            t.get("barrier")
            or (item["type"] == "way" and (t.get("highway") or t.get("natural") == "water"))
            or (category(t) and (t.get("name") or t.get("name:en")))
        ):
            continue
        item["tags"] = {k: v for k, v in t.items() if k in fields}
        elements.append(item)
    data = {
        "copyright": "OpenStreetMap contributors, ODbL 1.0: https://www.openstreetmap.org/copyright",
        "bbox": BOUNDS,
        "elements": elements,
    }
    Path(dest).write_bytes(
        gzip.compress(json.dumps(data, separators=(",", ":"), sort_keys=True).encode(), mtime=0)
    )


def prepare(items):
    pois = {}
    barriers = {}
    roads = {}
    exclusions = []
    counts = Counter()
    for item in items:
        t = item.get("tags", {})
        i = item["id"]
        coords = [(v["lon"], v["lat"]) for v in item.get("geometry", [])]
        c = item.get("center", item)
        if "lon" in c:
            center = (c["lon"], c["lat"])
        elif coords:
            center = tuple((min(x) + max(x)) / 2 for x in zip(*coords))
        else:
            continue
        name = t.get("name") or t.get("name:en")
        if name and category(t) and inside(center):
            aliases = {
                t[k]
                for k in (
                    "short_name",
                    "alt_name",
                    "name:en",
                    "name:hi",
                    "name:or",
                    "brand",
                    "official_name",
                )
                if t.get(k)
            }
            if "state bank of india" in name.casefold():
                aliases.add("SBI")
            pois[item["type"], i] = (
                item["type"],
                i,
                name,
                category(t),
                *center,
                sorted(aliases - {name}),
            )
        if item["type"] == "node":
            if t.get("barrier") and inside(center):
                barriers[i] = t["barrier"]
                exclusions.append((i, "barrier", json.dumps({"type": "Point", "coordinates": center})))
            continue
        if not coords:
            continue
        if t.get("natural") == "water" and coords[0] == coords[-1] and len(coords) >= 4:
            exclusions.append((i, "water", json.dumps({"type": "Polygon", "coordinates": [coords]})))
        if t.get("barrier"):
            exclusions.append((i, "barrier", json.dumps({"type": "LineString", "coordinates": coords})))
        if t.get("highway") and t["highway"] not in ("construction", "proposed", "abandoned"):
            if len(coords) != len(item["nodes"]):
                raise ValueError("Missing highway vertices")
            counts.update(item["nodes"])
            roads[i] = (t, list(zip(item["nodes"], coords)))
    edges = []
    for i, (t, vertices) in sorted(roads.items()):
        oneway = t.get("oneway", "yes" if t.get("junction") == "roundabout" else "no")
        direction = (
            "-1" if oneway in ("-1", "reverse") else "yes" if oneway in ("yes", "true", "1") else "no"
        )
        # Split only at junctions, barriers and crop cuts. All intermediate OSM vertices remain intact.
        run = []
        for k, (n, xy) in enumerate(vertices):
            if not inside(xy):
                run = []
                continue
            run.append((n, xy))
            if (
                counts[n] > 1
                or n in barriers
                or k + 1 == len(vertices)
                or not inside(vertices[k + 1][1])
            ):
                if len(run) > 1:
                    start = run[0][0]
                    barrier = t.get("barrier") or barriers.get(start) or barriers.get(n)
                    if t.get("access") in ("private", "no"):
                        barrier = t["access"]
                    line = json.dumps({"type": "LineString", "coordinates": [p for _, p in run]})
                    edges.append((i, t.get("name"), start, n, direction, barrier, line))
                run = [(n, xy)]
    if len(edges) < 100 or not pois or not any(e[1] == "water" for e in exclusions):
        raise RuntimeError("Incomplete Rourkela extract, refusing to publish")
    return sorted(pois.values()), edges, sorted(exclusions)


async def publish(data):
    checksum = hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()
    pois, edges, exclusions = data
    conn = await asyncpg.connect(os.environ["SUPABASE_DB_URL_MIGRATE"], statement_cache_size=0)
    try:
        async with conn.transaction():
            await conn.execute(
                "set local search_path=public,extensions;set local statement_timeout=0;select pg_advisory_xact_lock(32645,1)"
            )
            last = await conn.fetchval(
                "select source_checksum from graph_revisions where notes like 'OSM import%' order by revision desc limit 1"
            )
            if last == checksum:
                print("Extract already published:", checksum)
                return
            zone = await conn.fetchval("select id from coverage_zones where slug='rourkela' and active")
            rev = await conn.fetchval(
                """insert into graph_revisions(revision,source_checksum,notes)
                select max(revision)+1,$1,'OSM import: Rourkela' from graph_revisions returning revision""",
                checksum,
            )
            await conn.execute("""create temp table edges(way bigint,name text,s bigint,t bigint,oneway text,barrier text,g text) on commit drop;
                create temp table pois(kind text,osm bigint,name text,category text,x float8,y float8,aliases text[]) on commit drop;
                create temp table blocks(osm bigint,kind text,g text) on commit drop""")
            for table, rows in [("edges", edges), ("pois", pois), ("blocks", exclusions)]:
                await conn.copy_records_to_table(table, records=rows)
            await conn.execute("delete from road_edges where zone_id=$1", zone)
            await conn.execute("delete from map_exclusions where zone_id=$1", zone)
            await conn.execute(
                """insert into road_edges(zone_id,osm_way_id,name,source_node,target_node,oneway,barrier,length_m,line_geom)
                select $1,way,name,s,t,oneway,barrier,st_length(line),line from
                (select *,st_transform(st_geomfromgeojson(g),32645) as line from edges) e where st_length(line)>0 order by way,s,t""",
                zone,
            )
            await conn.execute(
                """insert into map_exclusions(zone_id,osm_id,kind,geom)
                select $1,osm,kind,st_multi(st_collectionextract(st_makevalid(case when kind='water' then shape
                  else st_buffer(shape,1.5) end),3)) from
                (select *,st_transform(st_geomfromgeojson(g),32645) as shape from blocks) b""",
                zone,
            )
            await conn.execute("analyze road_edges; analyze map_exclusions")
            await conn.execute(
                "delete from landmark_aliases using landmarks l where landmark_id=l.id and l.source='osm' and l.zone_id=$1",
                zone,
            )
            await conn.execute(
                "update landmarks set status='deprecated', version=version+1 where source='osm' and zone_id=$1 and status!='deprecated'",
                zone,
            )
            await conn.execute(
                """insert into landmarks(zone_id,osm_id,osm_type,source,name,category,point_geom,graph_revision)
                select z.id,p.osm,p.kind,'osm',p.name,p.category,q.g,$2 from pois p cross join coverage_zones z
                cross join lateral (select metric_point(p.x,p.y) g) q where z.id=$1 and st_contains(z.boundary_geom,q.g)
                and exists(select from road_edges e where e.zone_id=z.id and st_dwithin(e.line_geom,q.g,75))
                and not exists(select from map_exclusions m where m.zone_id=z.id and m.kind='water' and st_intersects(m.geom,q.g))
                on conflict(zone_id,osm_type,osm_id) do update set name=excluded.name,category=excluded.category,
                point_geom=excluded.point_geom,status='canonical',graph_revision=$2,updated_at=now() where landmarks.source='osm' """,
                zone,
                rev,
            )
            await conn.execute(
                """insert into landmark_aliases(landmark_id,alias_text,lang)
                select l.id,unnest(p.aliases),'und' from pois p join landmarks l on p.osm=l.osm_id and p.kind=l.osm_type
                where l.source='osm' and l.zone_id=$1 and l.status='canonical' on conflict do nothing""",
                zone,
            )
            n = await conn.fetchval(
                "select count(*) from landmarks where zone_id=$1 and graph_revision=$2", zone, rev
            )
            if not n:
                raise RuntimeError("All anchors failed spatial checks")
            print(
                f"Published rev {rev}: {n}/{len(pois)} POIs, {len(edges)} directed edges, {len(exclusions)} exclusions. SHA256 {checksum}"
            )
    finally:
        await conn.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--pbf")
    source.add_argument("--json")
    source.add_argument("--endpoint", default="https://overpass-api.de/api/interpreter")
    parser.add_argument(
        "--export", help="Export a public JSON gzip from --pbf without touching the database"
    )
    args = parser.parse_args()
    if args.export:
        if not args.pbf:
            parser.error("--export requires --pbf")
        export_public_crop(args.pbf, args.export)
    else:
        asyncio.run(publish(prepare(load(args))))
