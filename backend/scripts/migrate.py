"""Apply versioned migrations and provision two zone keys. CLI only."""

import asyncio
import hashlib
import os
import re
import secrets
from pathlib import Path

import asyncpg


async def migrate():
    keys = [os.environ[f"SUPERVISOR_KEY_{n}"] for n in (1, 2)]
    if keys[0] == keys[1] or any(not re.fullmatch(r"[!-~]{16,256}", k) for k in keys):
        raise ValueError("Use distinct random supervisor passkeys, 16-256 printable ASCII characters")
    conn = await asyncpg.connect(os.environ["SUPABASE_DB_URL_MIGRATE"], statement_cache_size=0)
    try:
        async with conn.transaction():
            await conn.execute("select pg_advisory_xact_lock(32645,0)")
            await conn.execute("""create table if not exists public.pata_migrations
                (name text primary key, checksum text not null, applied_at timestamptz default now());
                alter table public.pata_migrations enable row level security""")
            for path in sorted(
                (Path(__file__).resolve().parents[1] / "app/db/migrations").glob("*.sql")
            ):
                script = path.read_bytes()
                digest = hashlib.sha256(script).hexdigest()
                previous = await conn.fetchval(
                    "select checksum from pata_migrations where name=$1", path.name
                )
                if previous and previous != digest:
                    raise RuntimeError(f"Applied migration changed: {path.name}")
                if not previous:
                    await conn.execute(script.decode())
                    await conn.execute(
                        "insert into pata_migrations(name,checksum) values ($1,$2)", path.name, digest
                    )
                    print("Applied", path.name)
            for key, label in zip(keys, ("lead", "ops")):
                salt = secrets.token_hex(24)
                hashed = salt + ":" + hashlib.sha256(f"{salt}:{key}".encode()).hexdigest()
                await conn.execute(
                    """insert into supervisors(handle,display_name,zone_id,passkey_hash)
                    select $1,$2,id,$3 from coverage_zones where slug='rourkela'
                    on conflict(handle) do update set passkey_hash=excluded.passkey_hash""",
                    "sup_rourkela_" + label,
                    "Rourkela " + label.title(),
                    hashed,
                )
            password = os.getenv("DB_APP_PASSWORD")
            if password:
                if not re.fullmatch("[a-zA-Z0-9_-]{32,128}", password):
                    raise ValueError("Use a 32-128 character random URL-safe DB_APP_PASSWORD")
                # Send a SCRAM verifier, not a plaintext password, in the DDL.
                import base64
                import hmac

                def b64(b):
                    return base64.b64encode(b).decode()

                salt_bytes = secrets.token_bytes(16)
                secret = hashlib.pbkdf2_hmac("sha256", password.encode(), salt_bytes, 4096)
                stored = hashlib.sha256(hmac.digest(secret, b"Client Key", "sha256")).digest()
                server = hmac.digest(secret, b"Server Key", "sha256")
                verifier = f"SCRAM-SHA-256$4096:{b64(salt_bytes)}${b64(stored)}:{b64(server)}"
                await conn.execute(f"alter role patamesh_app password '{verifier}'")
        print(
            "Provisioned reviewers. pgRouting:",
            await conn.fetchval("select extversion from pg_extension where extname='pgrouting'")
            or "compact routing",
        )
    finally:
        await conn.close()


if __name__ == "__main__":
    asyncio.run(migrate())
