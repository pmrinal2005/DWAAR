"""Interactive CLI for publication-safe test evidence. Never infer or default to a passing result."""

import asyncio
import json
import os

import asyncpg

from app.routes.gates import CHECKS, RELEASE, Check, Publication
from app.routes.trust import load_report


async def main():
    report = load_report()
    if not report:
        raise RuntimeError("Publish locked results first")
    c = await asyncpg.connect(os.environ["SUPABASE_DB_URL_APP"], statement_cache_size=0)
    try:
        revision = await c.fetchval("select max(revision) from graph_revisions")
    finally:
        await c.close()
    evidence = Publication(
        origin=os.environ["PUBLIC_APP_URL"].rstrip("/"),
        run_id=report["run_id"],
        checkpoint=report["checkpoint"],
        graph_revision=revision,
        checks={},
    )
    print(
        "Only enter publication-safe references. No private addresses, passkeys, URLs with tokens, or customer data."
    )
    for group in list(CHECKS.values())[1:]:
        for name in group:
            state = input(name + " [Pass/Fail; blank for Untested]: ").strip()
            if state:
                evidence.checks[name] = Check(
                    state=state, evidence=input("Public evidence (8 to 220 characters): ").strip()
                )
    contents = json.dumps(evidence.model_dump(), ensure_ascii=False, indent=2)
    print(contents)
    if input("Confirm public disclosure of these results (type PUBLISH): ") == "PUBLISH":
        RELEASE.write_text(contents + "\n")


if __name__ == "__main__":
    asyncio.run(main())
