import hmac
import json
from contextlib import asynccontextmanager
from dataclasses import dataclass
from typing import Annotated

import asyncpg
from fastapi import Depends, HTTPException, Request

from app.auth.session import Actor, authenticate, capability, sha
from app.auth.supervisor import unlock
from app.config import Settings


async def setup(conn):
    for typ in ("json", "jsonb"):
        await conn.set_type_codec(
            typ, schema="pg_catalog", encoder=json.dumps, decoder=json.loads, format="text"
        )


async def open_pool(cfg: Settings):
    pool = await asyncpg.create_pool(
        cfg.db,
        min_size=1,
        max_size=5,
        command_timeout=6.5,
        timeout=8,
        init=setup,
        statement_cache_size=0,
    )
    async with pool.acquire() as c:
        ok = await c.fetchval("""select current_user='patamesh_app' and not rolbypassrls and not rolsuper
              and not has_table_privilege(current_user,'landmarks','INSERT,UPDATE,DELETE')
              and not pg_has_role(current_user,'patamesh_governance_owner','MEMBER')
              from pg_roles where rolname=current_user""")
        if not ok:
            raise RuntimeError("Refusing privileged or unexpected DB role")
    return pool


@dataclass
class Context:
    conn: asyncpg.Connection
    actor: Actor
    cfg: Settings
    state: object
    supervisor: asyncpg.Record | None = None


@asynccontextmanager
async def transaction(state, actor: Actor, key: str = "", health=False):
    async with state.pool.acquire(timeout=1.0 if health else 4) as conn:
        async with conn.transaction():
            # Parameterized SET LOCAL, also safe with Supavisor transaction pooling.
            await conn.execute(
                """select set_config('search_path','public, extensions',true),
              set_config('app.actor_id',$1,true),set_config('app.tenant_id',$2,true),
              set_config('app.role',$3,true),set_config('statement_timeout',$4,true),
              set_config('lock_timeout','2500',true),set_config('jit','off',true)""",
                actor.id,
                actor.tenant,
                actor.role,
                "900" if health else "6000",
            )
            reviewer = await unlock(conn, key) if key else None
            yield Context(conn, actor, state.cfg, state, reviewer)


async def scoped(request: Request):
    state = request.app.state
    token = request.headers.get("x-pata-session", "")
    if not token and request.url.path.startswith("/v1/cards/"):
        card_id = request.path_params.get("id", "")
        cap = request.query_params.get("cap", "")
        if (
            not card_id
            or not cap.isascii()
            or not hmac.compare_digest(capability(state.cfg, card_id), cap)
        ):
            raise HTTPException(403, "Card capability required")
        actor = Actor("card:" + sha(cap), state.cfg.tenant, "recipient")
    else:
        actor = authenticate(state.cfg, token)
    key = (
        request.headers.get("x-supervisor-key", "")
        if request.url.path.startswith("/v1/proposals")
        else ""
    )
    async with transaction(state, actor, key) as ctx:
        yield ctx


DB = Annotated[Context, Depends(scoped, scope="function")]


async def snapshot(conn):
    # Shared while binding and solving, exclusive only during canonical publication.
    await conn.execute("select pg_advisory_xact_lock_shared(32645,1)")
    return await conn.fetchrow(
        "select revision,published_at from graph_revisions order by revision desc limit 1"
    )
