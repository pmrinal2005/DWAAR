import math
import re
import secrets
from dataclasses import dataclass, field
from pathlib import Path

from app.auth.session import canonical, sha
from app.parser.patascript_v3 import PataScript
from app.spatial import binder, digipin
from app.spatial.router import OPEN, NoRoute

SQL = Path(__file__).with_name("regions.sql").read_text()
SOLVER_VERSION = "rkl-3.0.0"
OFFSETS = {"left": -90, "right": 90, "behind": 180, "opposite": 0, "front": 0, "before": 180, "after": 0}


@dataclass
class Outcome:
    status: str
    reason: str
    data: dict = field(default_factory=dict)
    evidence: dict = field(default_factory=dict)
    choices: dict = field(default_factory=dict)
    question: str = ""

    def fields(self):
        base = {
            "status": self.status,
            "reason_code": self.reason,
            "center": None,
            "geometry": None,
            "route": [],
            "roads": [],
            "waypoints": [],
            "branches": [],
            "exclusions": [],
            "proof": [],
        }
        return {**base, **self.data}


def abstain(reason="CONTRADICTORY_CONSTRAINTS", **extra):
    return Outcome("UNRESOLVABLE", reason, extra)


def question(reason, prompt, options, branches=None):
    choices = {
        secrets.token_urlsafe(12): {"label": label, "point": point, "binding": choice}
        for label, point, choice in options
    }
    return Outcome(
        "NEEDS_CLARIFICATION", reason, {"branches": branches or []}, choices=choices, question=prompt
    )


def proof_hash(ast: PataScript, revision, as_of, rings):
    return sha(
        canonical(
            {
                "ast": ast.wire(),
                "solver_version": SOLVER_VERSION,
                "metric_srid": 32645,
                "precision_m": 0.1,
                "graph_revision": revision,
                "as_of": as_of,
                "rings_wkb": rings,
            }
        )
    )


def vertices(g):
    if isinstance(g, dict):
        yield from vertices(g["coordinates"])
    elif isinstance(g[0], (int, float)):
        yield g
    else:
        for child in g:
            yield from vertices(child)


def extent(*shapes):
    xs, ys = zip(*(pt for shape in shapes if shape for pt in vertices(shape)))
    return [min(xs), min(ys), max(xs), max(ys)]


def signed_delta(a, b):
    return (a - b + 180) % 360 - 180


async def frames(conn, anchor, route, prior, relation):
    if not relation:
        return [(None, 0, "Proximity to the public anchor")]
    offset = OFFSETS[relation]
    if anchor["bearing"] is not None:
        return [((anchor["bearing"] + offset) % 360, 23, "Verified entrance bearing")]
    if prior and route["bearing"] is not None:
        return [((route["bearing"] + offset) % 360, 38, "Directed approach from prior waypoint")]
    rows = await conn.fetch(
        f"""with n as (select l.point_geom as p,e.line_geom as line,
          st_closestpoint(e.line_geom,l.point_geom) as q,e.id from landmarks l join road_edges e on e.zone_id=l.zone_id
          where l.id=$1 and {OPEN} and st_dwithin(e.line_geom,l.point_geom,75)),
        candidates as (select *,st_distance(p,q) as d from n)
        select degrees(st_azimuth(p,q)) as normal,
          degrees(st_azimuth(st_startpoint(line),st_endpoint(line))) as tangent,d
          from candidates where d<=(select min(d)+4 from candidates) order by d,id""",
        anchor["id"],
    )
    bearings = []
    for normal, tangent, distance in rows:
        if normal is not None and distance > 1:
            options = [normal]
        elif tangent is not None:
            options = [tangent + 90, tangent - 90]
        else:
            continue
        for axis in options:
            if all(abs(signed_delta(axis, other)) > 38 for other in bearings):
                bearings.append(axis)
    return [((axis + offset) % 360, 62, "Weak road-normal evidence") for axis in bearings]


async def region(conn, zone, point, radii, inner, frame, negatives, lanes, required):
    row = await conn.fetchrow(
        SQL, zone, *point, radii, inner, frame[0], frame[1], negatives, list(lanes), required
    )
    if row and not row["valid"]:
        raise ValueError("Topology invariant failed")
    return row


def frame_question(variants):
    branches = []
    options = []
    for i, (shape, _, frame) in enumerate(variants):
        label = chr(65 + i) if i < 26 else str(i + 1)
        branches.append({"label": label, "region": shape["region"], "center": shape["center"]})
        options.append((frame, shape["center"], {"frame": i}))
    return question("AMBIGUOUS_FRAME", "Which approach matches the handoff?", options, branches)


def radii_for(distance, gate):
    if not distance:
        return ([3.5, 12, 30] if gate else [35, 65, 100]), [0, 0, 0]
    widths = [max(2, distance * f) for f in (0.06, 0.13, 0.2)]
    return [distance + w for w in widths], [max(0, distance - w) for w in widths]


def direction(bearing):
    if bearing is None:
        return "Local street"
    return ("North", "Northeast", "East", "Southeast", "South", "Southwest", "West", "Northwest")[
        round(bearing / 45) % 8
    ]


async def solve(db, ast: PataScript, revision, as_of, choice=None, queue=True):
    if not ast.place_mentions:
        return abstain("UNUSABLE_SPEECH")
    if any(
        re.search(r"\b(?:bhubaneswar|delhi city|mumbai|kolkata|cuttack|ranchi)\b", m.raw_span, re.I)
        for m in ast.place_mentions
    ):
        return abstain("OUT_OF_COVERAGE")
    choice = choice or {}
    negative = {n.mention for n in ast.negations}
    lanes = set()
    positives = []
    excluded = []
    evidence = []
    required = []
    for i, mention in enumerate(ast.place_mentions):
        raw = mention.raw_span
        if i in negative:
            ids = await binder.road_ids(db, raw)
            if ids:
                lanes.update(ids)
                continue
        matches = await binder.candidates(db, raw)
        if not matches:
            if queue and i not in negative:
                await binder.record_gap(db, raw, positives[-1]["id"] if positives else None)
            return abstain("MISSING_ANCHOR", missing_anchor=raw)
        selection_key = f"mention_{i}"
        if selection_key in choice:
            matches = [x for x in matches if str(x["id"]) == choice[selection_key]]
            if not matches:
                return abstain("MISSING_ANCHOR", missing_anchor=raw)
        elif len(matches) > 1 or not matches[0]["exact"]:
            # Even a high trigram score is a suggestion, not verified identity.
            options = []
            ordered = sorted(matches, key=lambda m: m["place"]["point"])
            for rank, m in enumerate(ordered):
                label = m["place"]["name"]
                if len(ordered) > 1:
                    label += f" ({rank + 1} of {len(ordered)}, west to east)"
                options.append((label, m["place"]["point"], {selection_key: str(m["id"])}))
            return question("AMBIGUOUS_ANCHOR", "Which public landmark did you mean?", options)
        match = matches[0]
        evidence.append(
            {
                "mention": i,
                "label": match["label"],
                "id": str(match["id"]),
                "score": match["score"],
                "version": match["place"]["version"],
            }
        )
        if i in negative:
            excluded.append(match["id"])
        else:
            positives.append(match)
            if any(r.type in ("near", "at") and r.mention == i for r in ast.relations):
                required.append(match["id"])
    if not positives or any(m["id"] in excluded for m in positives):
        return abstain()
    anchor = positives[-1]
    place = anchor["place"]
    required = [p for p in required if p != anchor["id"]]
    orientations = {r.type for r in ast.relations if r.type in OFFSETS and r.mention not in negative}
    if len(orientations) > 1:
        return abstain()
    relation = next(iter(orientations), None)
    distance = None
    route_distance = None
    for amount in ast.distances:
        if amount.unit in ("minutes", "steps"):
            if choice.get("proximity") is False:
                return abstain("UNUSABLE_SPEECH")
            if "proximity" not in choice:
                return question(
                    "UNDERSPECIFIED",
                    "Can the rider use the landmark vicinity instead of a travel time or step count?",
                    [
                        ("Use the nearby area", place["point"], {"proximity": True}),
                        ("No, more details are needed", place["point"], {"proximity": False}),
                    ],
                )
            continue
        if amount.basis == "inferred_default":
            continue
        meters = amount.value * (1000 if amount.unit == "km" else 1)
        if meters > 3000:
            return abstain("OUT_OF_COVERAGE")
        if distance or route_distance:
            return abstain()
        if amount.mode == "route":
            route_distance = meters
        else:
            distance = meters
    gate = bool(
        anchor["entrance"] and not (relation or distance or route_distance or ast.gate_descriptors)
    )
    origin = anchor["entrance"] if gate else place["point"]
    router = db.state.router
    try:
        snaps = [await router.snap(db.conn, a["place"]["point"], lanes) for a in positives]
        if route_distance:
            candidates = await router.at_distance(db.conn, snaps[-1], route_distance, lanes)
            ends = []
            for end in candidates:
                if all(math.dist(end["point"], p["point"]) > 0.00009 for p in ends):
                    ends.append(end)
            if not ends:
                return abstain()
            if len(ends) > 1 and "end" not in choice:
                return question(
                    "AMBIGUOUS_FRAME",
                    "Which road approach did you mean?",
                    [(f"Approach {i + 1}", e["point"], {"end": i}) for i, e in enumerate(ends)],
                )
            end = ends[choice.get("end", 0)]
            snaps.append(end)
            origin = end["point"]
        elif anchor["stop"] or gate:
            snaps.append(await router.snap(db.conn, anchor["stop"] or origin, lanes))
        route = await router.route(db.conn, snaps, lanes)
    except NoRoute:
        return abstain()
    frames_found = await frames(db.conn, anchor, route, len(positives) > 1, relation)
    radii, inner = radii_for(distance, gate)
    variants = []
    valid = []
    for frame in frames_found:
        solved = await region(
            db.conn, anchor["zone_id"], origin, radii, inner, frame, excluded, lanes, required
        )
        if not solved:
            continue
        valid.append((solved, frame))
        for component in solved["components"]:
            variants.append((component, len(valid) - 1, direction(frame[0]) + " side"))
    if not variants:
        return abstain()
    # No intersection across competing frames. Disconnected parts of the same
    # frame stay in its MultiPolygon, including very small legitimate matches.
    if len(valid) > 1 and "frame" not in choice:
        return frame_question(variants)
    index = choice.get("frame", 0)
    if index >= len(variants):
        return abstain()
    result, frame = valid[variants[index][1]]
    if gate:
        gate = await db.conn.fetchval(
            """select st_covers(st_setsrid(st_geomfromwkb(decode($1,'hex')),32645),verified_entrance_geom)
            from landmarks where id=$2""",
            result["wkb"][0],
            anchor["id"],
        )
    proof = proof_hash(ast, revision, as_of, result["wkb"])
    rings = {k: result[k] for k in ("core", "broader", "search")}
    rings.update(boundary=rings["search"], areas=[round(a, 2) for a in result["areas"]])
    line = route["line"]
    stop = anchor["stop"] if not route_distance and anchor["stop"] else line[-1]
    waypoints = [{"point": a["place"]["point"], "name": a["place"]["name"]} for a in positives]
    data = {
        "center": result["center"],
        "rings": rings,
        "geometry": rings["core"],
        "proof_hash": proof,
        "hard_exclusions": result["exclusions"],
        "exclusions": result["exclusions"],
        "route_polyline": line,
        "route": line,
        "roads": [line],
        "waypoints": waypoints,
        "anchor_point": place["point"],
        "anchor": place,
        "entrance_point": anchor["entrance"] if gate else None,
        "vehicle_stop_point": stop,
        "stop": {
            "point": stop,
            "status": anchor["stop_status"] if stop == anchor["stop"] else "unknown",
            "description": "Recorded vehicle stop"
            if stop == anchor["stop"]
            else "Nearest road access, stopping not verified",
        },
        "bbox": extent(rings["search"], line, stop, [w["point"] for w in waypoints], origin),
        "proof": [
            {
                "text": place["name"],
                "evidence": f"{place['source']} / revision {place['graph_revision']}",
                "layer": "anchor",
            },
            {
                "text": "Street approach",
                "evidence": f"{len(route['edges'])} directed OSM edge(s)",
                "layer": "route",
            },
            {"text": "Handoff area", "evidence": frame[2], "layer": "core"},
        ],
    }
    if result["exclusions"]:
        data["proof"].append(
            {"text": "Hard exclusions", "evidence": "Removed before publication", "layer": "exclusions"}
        )
    if gate:
        data["digipin"] = digipin.encode(anchor["gate_lon"], anchor["gate_lat"])
        data["entrance"] = {
            "point": origin,
            "status": "verified",
            "description": "Verified Gate Pin",
            "evidence": f"Verified entrance, revision {place['graph_revision']}",
        }
    else:
        data["reference"] = digipin.encode(result["lon"], result["lat"])
        data["reference_label"] = "Area Reference (not a verified gate pin)"
    private = {
        "bindings": evidence,
        "rings_wkb": result["wkb"],
        "route_wkb": route["wkb"],
        "road_edges": route["edges"],
        "bearing": frame,
        "negated_edges": sorted(lanes),
        "solver_version": SOLVER_VERSION,
    }
    return Outcome("RESOLVED", "EXACT_GATE_VERIFIED" if gate else "BOUNDED_AREA_ONLY", data, private)
