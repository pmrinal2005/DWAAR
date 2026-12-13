import asyncio
import os
from urllib.parse import urlsplit

import asyncpg
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


@pytest.fixture(scope="session")
def admin():
    # Never clear a Supabase project. Require an explicitly selected, disposable local DB.
    url = os.getenv("PATA_TEST_DB", "")
    if not url:
        pytest.skip("Set PATA_TEST_DB for live Postgres tests")
    p = urlsplit(url)
    assert p.hostname in (None, "localhost", "127.0.0.1") and p.path.endswith("_test") and not p.query
    return url


@pytest.fixture(scope="session")
def cfg(admin):
    url = os.environ["SUPABASE_DB_URL_APP"]
    assert urlsplit(url).hostname in ("127.0.0.1", "localhost")
    return Settings(
        db=url.rsplit("/", 1)[0] + urlsplit(admin).path, adaption_key="", prune_key="", stt=""
    )


async def seed(url):
    conn = await asyncpg.connect(url)
    try:
        await conn.execute("""set search_path=public,extensions;
          truncate landmarks,road_edges,map_exclusions,pending_commits,coverage_gap_queue,graph_revisions,
                   triage_batches,receipts,review_uses cascade;
          insert into graph_revisions(revision,source_checksum,notes) values(1,'test','Spatial test fixture');
          insert into road_edges(zone_id,osm_way_id,source_node,target_node,oneway,length_m,line_geom,name)
            select z.id,k+500,k,k+1,'no',st_length(line),line,'Test Lane'
            from coverage_zones z cross join generate_series(1,10) k cross join lateral
              (select st_makeline(array[metric_point(84.83+.001*k,22.24),metric_point(84.8305+.001*k,22.2401),
                  metric_point(84.831+.001*k,22.24)]) line) a where z.active;
          insert into landmarks(zone_id,osm_id,osm_type,source,name,category,point_geom,graph_revision)
            select z.id,k,'node','osm',t.name,'test',metric_point(x,22.24022),1 from coverage_zones z
            cross join (values (1,'Test Park',84.8345),(2,'First Bank',84.833),(3,'Second Bank',84.836),
                               (4,'Station School',84.839)) t(k,name,x) where z.active;
          insert into landmark_aliases(landmark_id,alias_text,lang) select id,'SBI','en' from landmarks where name like '%Bank';
          insert into map_exclusions(zone_id,osm_id,kind,geom) select id,9,'water',st_multi(st_buffer(metric_point(84.83475,22.2402),5)) from coverage_zones;
          insert into map_exclusions(zone_id,osm_id,kind,geom) select id,10,'barrier',st_multi(st_buffer(metric_point(84.8344,22.2404),3)) from coverage_zones;""")
    finally:
        await conn.close()


def new_session(client):
    return {"X-Pata-Session": client.post("/v1/session").json()["token"]}


@pytest.fixture()
def client(cfg, admin):
    asyncio.run(seed(admin))
    with TestClient(create_app(cfg)) as t:
        t.headers.update(new_session(t))
        yield t
