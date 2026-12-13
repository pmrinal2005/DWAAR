"""Optional offline indexing of existing alias rows. Uses the same local trigrams as the binder."""

import asyncio
import os

import asyncpg

from app.spatial.binder import vector


async def index():
    conn = await asyncpg.connect(os.environ["SUPABASE_DB_URL_MIGRATE"], statement_cache_size=0)
    try:
        async with conn.transaction():
            await conn.execute(
                "set local search_path=public,extensions;select pg_advisory_xact_lock(32645,1)"
            )
            rows = await conn.fetch("select id,alias_text from landmark_aliases where embedding is null")
            if not rows:
                print("Alias index already up to date")
                return
            await conn.executemany(
                "update landmark_aliases set embedding=$2::text::vector where id=$1",
                [(r["id"], vector(r["alias_text"])) for r in rows],
            )
            await conn.execute("""insert into graph_revisions(revision,source_checksum,notes)
                select max(revision)+1,encode(digest(string_agg(source_checksum,',' order by revision),'sha256'),'hex'),
                'Indexed public aliases' from graph_revisions""")
            print("Indexed", len(rows), "public aliases")
    finally:
        await conn.close()


if __name__ == "__main__":
    asyncio.run(index())
