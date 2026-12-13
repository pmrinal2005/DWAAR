from fastapi import HTTPException


async def unlock(conn, key: str):
    reviewer = await conn.fetchrow("select * from verify_supervisor($1)", key) if key else None
    if not reviewer:
        raise HTTPException(403, "Valid Supervisor Authorization Key required")
    await conn.execute(
        "select set_config('app.role','supervisor',true),set_config('app.supervisor_proof',$1,true)",
        reviewer["proof"],
    )
    return reviewer
