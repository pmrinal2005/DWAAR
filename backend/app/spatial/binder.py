import hashlib
import json
import re
from pathlib import Path

from app.routes.graph import PLACE


def vector(value: str):
    # A small, deterministic character-trigram embedding. No external address embedding service.
    text = "  " + value.casefold().strip() + " "
    counts = [0] * 384
    for i in range(len(text) - 2):
        pos = (
            int.from_bytes(hashlib.blake2s(text[i : i + 3].encode(), digest_size=2).digest(), "big")
            % 384
        )
        counts[pos] += 1
    return str(counts)


async def candidates(db, phrase: str):
    rows = await db.conn.fetch(
        f"""with labels as (
      select id,name as label,0 as semantic from landmarks union all
      select landmark_id,alias_text,coalesce(1-(embedding <=> $3::text::vector),0) from landmark_aliases
    ), ranked as (
      select distinct on (id) id,label,lower(label)=lower($1) as exact,
        greatest(similarity(lower(label),lower($1)),0.86*semantic) as score
      from labels order by id,exact desc,score desc,label
    ) select {PLACE} as place, r.score,r.label,r.exact,l.id,l.zone_id,
      case when l.entrance_access_status='verified' then wgs(l.verified_entrance_geom)->'coordinates' end as entrance,
      case when l.entrance_access_status='verified' then l.verified_entrance_bearing end as bearing,
      st_x(st_transform(l.verified_entrance_geom,4326)) as gate_lon,
      st_y(st_transform(l.verified_entrance_geom,4326)) as gate_lat,
      wgs(l.vehicle_stop_geom)->'coordinates' as stop,l.vehicle_access_status as stop_status
      from ranked r join landmarks l using(id) join coverage_zones z on z.id=l.zone_id
      where l.status='canonical' and z.active and z.slug=$2 and (r.exact or r.score>=0.56)
      order by r.exact desc,r.score desc,l.osm_id,l.id limit 12""",
        phrase,
        db.actor.tenant,
        vector(phrase),
    )
    if not rows:
        return []
    # Fuzzy lexical matches never silently replace a stated sector/branch number.
    digits = re.findall(r"\d+", phrase)
    return [
        r
        for r in rows
        if r["score"] >= rows[0]["score"] - 0.075
        and (not digits or re.findall(r"\d+", r["label"]) == digits)
    ]


async def road_ids(db, name: str):
    rows = await db.conn.fetch(
        """select e.id from road_edges e join coverage_zones z on e.zone_id=z.id
        where z.slug=$2 and lower(e.name)=lower($1)""",
        name,
        db.actor.tenant,
    )
    return [r["id"] for r in rows]


# Use only controlled public terms in the demand queue. Never publish a customer's arbitrary substring.
PUBLIC_TERMS = set(
    (
        "rourkela sector chhend koelnagar koel nagar basanti colony ispat panposh civil township "
        "udit vedvyas ring road chowk pul market daily bazaar park temple mandir shiva shiv hanuman shakti "
        "school hospital bank library public square water tower pani tanki community centre new old government "
        "sbi nehru gurudwara bridge bus stand station traffic church mosque garden railway city post office "
        "मंदिर विद्यालय अस्पताल चौक बाजार ମନ୍ଦିର ବଜାର ଛକ"
    ).split()
)
PUBLIC_KINDS = set(
    "chowk pul market bazaar park temple mandir school hospital bank library square tower tanki centre gurudwara bridge stand station church mosque garden office मंदिर विद्यालय अस्पताल चौक बाजार ମନ୍ଦିର ବଜାର ଛକ".split()
)
CATALOG = {
    name.casefold(): name
    for name in json.loads((Path(__file__).parent / "public_mentions.json").read_text())
}


def public_name(name):
    if name.casefold() in CATALOG:
        return CATALOG[name.casefold()]
    words = name.casefold().split()
    if not 2 <= len(words) <= 5 or not PUBLIC_KINDS.intersection(words):
        return None
    if all(
        w in PUBLIC_TERMS or (i and words[i - 1] == "sector" and w.isdecimal() and 1 <= int(w) <= 40)
        for i, w in enumerate(words)
    ):
        return " ".join(words)[:80]
    return None


async def record_gap(db, name, nearby=None):
    value = public_name(name)
    if not value:
        return
    # A cell is based solely on a prior public anchor, never a private address centroid.
    await db.conn.execute(
        """insert into coverage_gap_queue(zone_id,normalized_public_mention,cell_geom)
        select z.id,$1,case when l.id is not null then st_envelope(st_buffer(st_snaptogrid(l.point_geom,500),250)) end
        from coverage_zones z left join landmarks l on l.zone_id=z.id and l.id=$3 where z.slug=$2
        on conflict(zone_id,normalized_public_mention) do update set
        demand_count=coverage_gap_queue.demand_count+1,last_seen_at=now()""",
        value,
        db.actor.tenant,
        nearby,
    )
