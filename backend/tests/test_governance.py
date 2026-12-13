import asyncio
import json
import os
from concurrent.futures import ThreadPoolExecutor

import asyncpg
import pytest
from conftest import new_session


def key(n):
    return {"X-Supervisor-Key": os.environ[f"SUPERVISOR_KEY_{n}"]}


def new(client, name="Local Library", point=(84.837, 22.2401), **extra):
    r = client.post(
        "/v1/proposals",
        headers=key(1),
        files={"proposal": (None, json.dumps({"name": name, "point": point, **extra}))},
    )
    assert r.status_code == 200, r.text
    return r.json()


def approve(client, p, n=2, **changes):
    return client.post(
        "/v1/proposals/" + p["id"] + "/approve",
        headers=key(n) if n else {},
        json={"expected_payload_hash": p["hash"], "expected_base_version": p["base_version"], **changes},
    )


def test_role(cfg):
    async def check():
        conn = await asyncpg.connect(cfg.db)
        try:
            for name in ("landmarks", "coverage_zones", "landmark_aliases", "road_edges"):
                for cmd in (
                    f"insert into {name} default values",
                    f"update {name} set id=id",
                    f"delete from {name}",
                ):
                    with pytest.raises(asyncpg.InsufficientPrivilegeError):
                        await conn.execute(cmd)
            for cmd in (
                "select * from supervisors",
                "delete from audit_log",
                "update audit_log set id=id",
                "update pending_commits set state='consumed'",
                "select * from proposal_evidence",
            ):
                with pytest.raises(asyncpg.InsufficientPrivilegeError):
                    await conn.execute(cmd)
        finally:
            await conn.close()

    asyncio.run(check())


def test_review(client):
    p = new(client)
    assert p["proposer"] == "sup_rourkela_lead"
    assert approve(client, p, 0).status_code == 403
    assert client.get("/v1/proposals", headers={"X-Supervisor-Key": "bad"}).status_code == 403
    assert approve(client, p, 1).status_code == 403
    assert approve(client, p, reviewer_id="spoof").status_code == 422
    assert approve(client, p, expected_payload_hash="wrong").status_code == 409
    assert approve(client, p, expected_base_version=12).status_code == 409
    r = approve(client, p)
    assert r.status_code == 200, r.text
    assert r.json()["audit"]["graph_revision"] == 2
    assert approve(client, p).status_code == 409
    assert client.get("/v1/health").json()["graph_revision"] == 2
    assert client.get("/v1/anchors").json()[0]["source"] == "hub_verified"
    a = new(client, "Updated", action="Edit", target="Local Library")
    b = new(client, "Other", action="Edit", target="Local Library")
    assert approve(client, a).status_code == 200
    assert approve(client, b).status_code == 409


def test_concurrency(client):
    p = new(client)
    with ThreadPoolExecutor(2) as ex:
        assert sorted(ex.map(lambda _: approve(client, p).status_code, range(2))) == [200, 409]
    assert len(client.get("/v1/proposals").json()["activity"]) == 1
    a, b = new(client, "Twin Park"), new(client, "Twin Park")
    with ThreadPoolExecutor(2) as ex:
        assert sorted(ex.map(lambda d: approve(client, d).status_code, [a, b])) == [200, 409]


def test_sanity_and_rejection(client):
    for point in ((84.83475, 22.2402), (84.83, 22.259), (85, 22)):
        assert approve(client, new(client, point=point)).status_code == 422
    p = new(client)
    r = client.post(
        "/v1/proposals/" + p["id"] + "/reject",
        headers=key(2),
        json={
            "reason": "Unclear evidence",
            "expected_payload_hash": p["hash"],
            "expected_base_version": 0,
        },
    )
    assert r.status_code == 200 and r.json()["state"] == "rejected"
    assert approve(client, p).status_code == 409
    assert client.get("/v1/health").json()["graph_revision"] == 1


def test_session_approval(client):
    p = client.post(
        "/v1/proposals",
        files={"proposal": (None, json.dumps({"name": "Test Ghat", "point": [84.837, 22.24]}))},
    ).json()
    assert approve(client, p).status_code == 403
    client.headers.update(new_session(client))
    assert approve(client, p).status_code == 200


def test_inactive_and_wrong_zone(client, admin):
    async def set_reviewer(restore, active=True):
        conn = await asyncpg.connect(admin)
        try:
            await conn.execute("""insert into coverage_zones(slug,name,boundary_geom,active)
                select 'test','Other test zone',boundary_geom,false from coverage_zones where slug='rourkela'
                on conflict do nothing""")
            await conn.execute(
                "update supervisors set active=$1,zone_id=(select id from coverage_zones where slug=$2) where handle='sup_rourkela_ops'",
                active,
                "rourkela" if restore else "test",
            )
        finally:
            await conn.close()

    p = new(client)
    try:
        asyncio.run(set_reviewer(True, False))
        assert approve(client, p).status_code == 403
        asyncio.run(set_reviewer(False))
        assert approve(client, p).status_code == 403
    finally:
        asyncio.run(set_reviewer(True))
    assert approve(client, p).status_code == 200


def test_alias_and_rollback(client):
    start = new(
        client, "Station School", action="Alias", target="Station School", aliases=["School West"]
    )
    r = approve(client, start)
    assert r.status_code == 200 and r.json()["after"]["aliases"] == ["School West"]
    assert r.json()["current_version"] == 2
    revert = new(client, "Station School", action="Rollback", target="Station School")
    assert revert["after"]["aliases"] == []
    committed = approve(client, revert).json()
    assert committed["current_version"] == 3
    assert len(client.get("/v1/proposals").json()["activity"]) == 2


def test_forged_transaction_role(client, cfg):
    p = new(client)

    async def attempt():
        c = await asyncpg.connect(cfg.db)
        try:
            async with c.transaction():
                await c.execute(
                    "set local app.actor_id='forged'; set local app.tenant_id='rourkela'; set local app.role='supervisor'"
                )
                reviewer = await c.fetchval(
                    "select id from verify_supervisor($1)", os.environ["SUPERVISOR_KEY_2"]
                )
            # Reviewer id is not a credential, even if an event exposed it.
            async with c.transaction():
                await c.execute(
                    "set local app.actor_id='forged'; set local app.tenant_id='rourkela'; set local app.role='supervisor'"
                )
                await c.fetchval(
                    "select apply_approved_commit($1,$2,$3,0)", p["id"], reviewer, p["hash"]
                )
        finally:
            await c.close()

    with pytest.raises(asyncpg.PostgresError) as e:
        asyncio.run(attempt())
    assert e.value.sqlstate == "PM403"
