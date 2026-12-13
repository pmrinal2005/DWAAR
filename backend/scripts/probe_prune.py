"""Opt-in, paid two-prompt validation of the isolated repair lane using public phrases only."""

import argparse
import asyncio
import json
from types import SimpleNamespace

import httpx

from app.config import Settings
from app.parser import prune_client
from app.routes.trust import PRUNE


async def main(provider, verified_cap):
    cfg = Settings()
    if not prune_client.configured(cfg) or not prune_client.public_key(cfg.prune_public):
        raise RuntimeError("Configure the model, gateway key, trusted public key and a per-run limit")
    if not 0 < verified_cap <= 10 or cfg.budget > verified_cap:
        raise RuntimeError("Confirm a low, separate dashboard key spend cap first")
    headers = {"Authorization": "Bearer " + cfg.prune_key}
    examples = []
    pair = []

    class PublicReceipts:
        async def execute(self, sql, state, lane, receipt):
            if state != "verified":
                raise RuntimeError("Signed receipt unavailable. Nothing published.")

    async def capture(response):
        if response.url.path.endswith("/chat/completions") and response.is_success:
            await response.aread()
            meta = response.json().get("prune_metadata", {})
            # Keep only signed fields and the signature; no raw response or arbitrary metadata.
            from prune.verify import _SIGNED_FIELDS_V2

            fields = (*_SIGNED_FIELDS_V2, "receipt_signature", "receipt_signing_key_id")
            signed = {k: meta[k] for k in fields if k in meta}
            if prune_client.verify(signed, cfg.prune_public) != "verified":
                raise RuntimeError("Public receipt verification failed")
            examples.append({"metadata": signed})

    async with httpx.AsyncClient(
        timeout=8, trust_env=False, event_hooks={"response": [capture]}
    ) as http:
        r = await http.post(
            f"{cfg.prune_url}/auth/provider-keys/{provider}/verify", headers=headers, json={}
        )
        r.raise_for_status()
        info = r.json()
        if not (
            info.get("verified") is True or info.get("valid") is True or info.get("status") == "verified"
        ):
            raise RuntimeError("Verify the stored provider key in Prune before making any calls")
        db = SimpleNamespace(cfg=cfg, state=SimpleNamespace(http=http), conn=PublicReceipts())
        for side in ("left", "right"):
            phrase = side + " of Chhend Chowk"
            ast, _ = await prune_client.recovery(db, "schema_repair", phrase, "en")
            if not ast.relations or ast.relations[0].type != side:
                raise RuntimeError("Left/right collision: not publishing")
            pair.append({"phrase": phrase, "parse": side + " : Chhend Chowk"})
    if len(examples) != 2 or examples[0] == examples[1]:
        raise RuntimeError("No independent signed receipts")
    PRUNE.parent.mkdir(exist_ok=True)
    PRUNE.write_text(json.dumps({"examples": examples, "pair": pair}, indent=2) + "\n")
    print("Verified two independent public receipts. Review published/prune.json before sharing.")


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--provider", choices=["openai", "anthropic", "gemini"], required=True)
    cli.add_argument("--confirmed-key-cap-usd", type=float, required=True)
    args = cli.parse_args()
    asyncio.run(main(args.provider, args.confirmed_key_cap_usd))
