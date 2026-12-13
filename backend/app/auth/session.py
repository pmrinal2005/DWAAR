import base64
import hashlib
import hmac
import json
import time
from dataclasses import dataclass
from uuid import UUID, uuid4

from fastapi import HTTPException

from app.config import Settings


def canonical(obj) -> bytes:
    return json.dumps(
        obj, ensure_ascii=False, separators=(",", ":"), sort_keys=True, allow_nan=False
    ).encode()


def sha(text: bytes | str) -> str:
    return hashlib.sha256(text.encode() if isinstance(text, str) else text).hexdigest()


def encode(binary: bytes) -> str:
    return base64.urlsafe_b64encode(binary).decode().rstrip("=")


def signature(key: str, value: str) -> str:
    return encode(hmac.digest(key.encode(), value.encode(), "sha256"))


def sign(key: str, data: dict) -> str:
    body = encode(canonical(data))
    return body + "." + signature(key, body)


def verify(key: str, token: str) -> dict:
    try:
        body, mac = token.split(".")
        if len(body) > 2048 or not hmac.compare_digest(signature(key, body), mac):
            raise ValueError
        data = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
        if data["exp"] <= time.time():
            raise ValueError
        return data
    except (ValueError, TypeError, KeyError, UnicodeError):
        raise HTTPException(401, "Invalid or expired token") from None


@dataclass(frozen=True)
class Actor:
    id: str
    tenant: str
    role: str = "browser"


def issue(settings: Settings) -> dict:
    exp = int(time.time()) + 86400
    token = sign(settings.session, {"actor_id": str(uuid4()), "tenant_id": settings.tenant, "exp": exp})
    return {"token": token, "expires_at": exp}


def authenticate(settings: Settings, token: str) -> Actor:
    data = verify(settings.session, token)
    if data["tenant_id"] != settings.tenant:
        raise HTTPException(403, "Outside session scope")
    return Actor(str(UUID(data["actor_id"])), settings.tenant)


def capability(settings: Settings, card_id: str) -> str:
    return signature(settings.capability, f"card:v1:{settings.tenant}:{card_id}")
