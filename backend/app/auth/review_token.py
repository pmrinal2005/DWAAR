import time
from datetime import datetime, timezone
from uuid import UUID, uuid4

from fastapi import HTTPException

from app.auth.session import sha, sign, verify
from app.parser.prepass import normalize


def issue(db, text: str, lang: str) -> str:
    return sign(
        db.cfg.review,
        {
            "owner": db.actor.id,
            "tenant": db.actor.tenant,
            "nonce": str(uuid4()),
            "exp": int(time.time()) + 300,
            "digest": sha(normalize(text)),
            "lang": lang,
        },
    )


async def consume(db, body):
    try:
        data = verify(db.cfg.review, body.review_token)
    except HTTPException:
        raise HTTPException(403, "Speech review expired; record again or retype") from None
    if (
        data["owner"] != db.actor.id
        or data["tenant"] != db.actor.tenant
        or data["digest"] != sha(normalize(body.transcript))
        or data["lang"] != body.lang
    ):
        raise HTTPException(403, "Reviewed transcript changed; confirm a typed correction")
    valid = await db.conn.fetchval(
        """insert into review_uses(nonce,expires_at) values ($1,$2)
        on conflict do nothing returning true""",
        UUID(data["nonce"]),
        datetime.fromtimestamp(data["exp"], timezone.utc),
    )
    if not valid:
        raise HTTPException(409, "Speech review has already been submitted")
