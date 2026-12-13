import asyncio
import base64
import json
import secrets

import httpx
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from cryptography.hazmat.primitives.serialization import load_pem_public_key
from prune.verify import ReceiptVerificationError, verify_receipt

from app.parser.adaption_client import messages
from app.parser.patascript_v3 import validate_ast


class GatewayUnavailable(Exception):
    pass


class ShieldBlocked(GatewayUnavailable):
    pass


def public_key(value):
    try:
        if value.startswith("-----"):
            obj = load_pem_public_key(value.replace("\\n", "\n").encode())
            return obj.public_bytes_raw() if isinstance(obj, Ed25519PublicKey) else None
        raw = base64.b64decode(value, validate=True)
        return raw if len(raw) == 32 else None
    except (TypeError, ValueError):
        return None


def verify(metadata, key):
    if metadata is None:
        return "unavailable"
    if not isinstance(metadata, dict):
        return "invalid"
    if not metadata.get("receipt_signature"):
        return "unsigned"
    if not (raw := public_key(key)):
        return "unavailable"
    try:
        verify_receipt(metadata, public_key_bytes=raw)
    except (ReceiptVerificationError, TypeError, ValueError):
        return "invalid"
    return "verified"


def configured(cfg):
    return bool(cfg.prune_key and cfg.prune_model and 0 < cfg.budget <= 1)


async def recovery(db, lane, text, lang, options=None):
    cfg = db.cfg
    if lane not in ("schema_repair", "adaption_timeout", "disambiguation") or not configured(cfg):
        raise GatewayUnavailable
    if lane == "disambiguation":
        if not options:
            raise ValueError("No issued candidates")
        prompt = [
            {
                "role": "system",
                "content": 'Return only {"candidate_id":"..."} selecting one issued option or null. No other output.',
            },
            {
                "role": "user",
                "content": json.dumps({"reply": text, "options": options}, ensure_ascii=False),
            },
        ]
    else:
        prompt = messages(text, lang)
    run = secrets.token_hex(16)
    # No replay across private inputs, even if a gateway defaults to exact-match caching.
    prompt[0]["content"] += " Request nonce: " + run
    headers = {
        "Authorization": "Bearer " + cfg.prune_key,
        "X-Prune-Cache": "off",
        "X-Prune-Max-Cache-Error": "0",
        "X-Prune-Template-Opt": "off",
        "X-Prune-Feature-Id": lane,
        "X-Prune-Run-Id": run,
        "X-Prune-Run-Budget-Usd": str(cfg.budget),
        "X-Prune-Max-Steps": "1",
        "Cache-Control": "no-store",
    }
    metadata = None
    try:
        async with asyncio.timeout(5.95):
            response = await db.state.http.post(
                cfg.prune_url + "/chat/completions",
                headers=headers,
                timeout=5.9,
                json={
                    "model": cfg.prune_model,
                    "messages": prompt,
                    "temperature": 0,
                    "stream": False,
                    "response_format": {"type": "json_object"},
                },
            )
            if response.headers.get("X-Prune-Shield-Code") or response.status_code in (403, 451):
                raise ShieldBlocked
            response.raise_for_status()
            data = response.json()
            metadata = data.get("prune_metadata", {})
            if (
                metadata.get("shield_blocked")
                or metadata.get("pii_shield", {}).get("blocked")
                or metadata.get("blocked")
                or metadata.get("shield", {}).get("blocked")
            ):
                raise ShieldBlocked
            if (
                metadata.get("cache_hit")
                or metadata.get("cache_type") in ("semantic", "exact", "template")
                or any("template" in stage for stage in metadata.get("optimizations_applied", []))
            ):
                raise GatewayUnavailable
            value = json.loads(data["choices"][0]["message"]["content"])
            if lane == "disambiguation":
                if set(value) != {"candidate_id"} or value["candidate_id"] not in options:
                    raise GatewayUnavailable
                result = value["candidate_id"]
            else:
                result = validate_ast(value, text)
    except (TimeoutError, httpx.HTTPError, ValueError, TypeError, AttributeError, IndexError, KeyError):
        raise GatewayUnavailable from None
    finally:
        state = verify(metadata, cfg.prune_public)
        raw = metadata if isinstance(metadata, dict) else {}
        fields = (
            {
                k: str(raw[k])
                for k in ("receipt_model", "receipt_signed_at", "cache_hit", "tokens_saved")
                if k in raw
            }
            if state == "verified"
            else {}
        )
        receipt = {
            "state": state,
            "fields": fields,
            "signature": raw.get("receipt_signature") if state == "verified" else None,
            "route": lane,
        }
        await db.conn.execute(
            "insert into receipts(state,lane,metadata) values($1,$2,$3)", state, lane, receipt
        )
        db.state.prune_state = state
    if state == "invalid":
        raise GatewayUnavailable
    return result, receipt
