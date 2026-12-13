"""Read-only production audit. Does not run fixture seeding, approvals, or DDL."""

import asyncio
import os
from uuid import uuid4

import asyncpg


async def main():
    c = await asyncpg.connect(os.environ["SUPABASE_DB_URL_APP"], statement_cache_size=0)
    try:
        async with c.transaction(readonly=True):
            await c.execute("set local search_path=public,extensions")
            restricted = await c.fetchval("""select not rolsuper and not rolbypassrls and current_user='patamesh_app'
                and not pg_has_role(current_user,'patamesh_governance_owner','MEMBER') from pg_roles where rolname=current_user""")
            if not restricted:
                raise RuntimeError("Unsafe application role")
            for table in [
                "landmarks",
                "landmark_aliases",
                "coverage_zones",
                "road_edges",
                "graph_revisions",
                "map_exclusions",
            ]:
                if await c.fetchval(
                    "select has_table_privilege(current_user,$1::text,'INSERT,UPDATE,DELETE,TRUNCATE')",
                    table,
                ):
                    raise RuntimeError("Unexpected canonical grant on " + table)
            if await c.fetchval(
                "select has_table_privilege(current_user,'supervisors','SELECT') or has_table_privilege(current_user,'audit_log','UPDATE,DELETE,TRUNCATE')"
            ):
                raise RuntimeError("Unexpected governance privilege")
            await c.execute(
                "select set_config('app.tenant_id','rourkela',true),set_config('app.actor_id',$1,true)",
                str(uuid4()),
            )
            for table in [
                "resolutions",
                "clarifications",
                "pata_cards",
                "recipient_feedback",
                "delivery_observations",
                "triage_batches",
                "triage_rows",
                "idempotency_keys",
                "review_uses",
                "receipts",
            ]:
                if not await c.fetchval(
                    "select relrowsecurity and relforcerowsecurity from pg_class where oid=$1::text::regclass",
                    table,
                ):
                    raise RuntimeError("RLS disabled: " + table)
                condition = "where not is_public_demo" if table == "receipts" else ""
                if await c.fetchval(f"select exists(select from {table} {condition})"):
                    raise RuntimeError("Unexpected cross-session row: " + table)
            print("Application role, canonical privileges and new-session isolation passed.")
    finally:
        await c.close()


if __name__ == "__main__":
    asyncio.run(main())
