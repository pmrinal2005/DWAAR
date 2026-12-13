import base64
import io
import json
import wave
from dataclasses import replace
from types import SimpleNamespace
from uuid import uuid4

import httpx
import pytest
from conftest import new_session
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from prune.verify import _canonical_bytes

from app.config import Settings
from app.parser.adaption_client import passed
from app.parser.deterministic import parse
from app.parser.patascript_v3 import validate_ast
from app.parser.prepass import normalize
from app.parser.prune_client import GatewayUnavailable, ShieldBlocked, recovery, verify
from scripts.prepare_datasets import TRAIN
from scripts.run_locked_eval import locked


def test_unicode_and_safety():
    for lang, text in [("or", "୫ ମିନିଟ ଟ୍ରାଫିକ ପାର୍କ ପାଖରେ"), ("hi", "टेस्ट के पास ५० मीटर"), ("en", "Near SBI")]:
        text = normalize(text)
        obj = parse(text, lang)
        assert obj.place_mentions
        for span in obj.view()["spans"]:
            assert text[span["start"] : span["end"]] == span["text"]
    assert normalize("Rahul 9876543210") == "[NAME_1] [PHONE_1]"
    assert normalize("Near [NAME_1] ୯୮୭୬୫୪୩୨୧୦") == "Near [NAME_1] [PHONE_1]"
    assert parse("Near SBI", "en").place_mentions[0].raw_span == "SBI"
    assert parse("near State Bank of India", "en").place_mentions[0].raw_span == "State Bank of India"
    assert parse("near Sun and Sand", "en").place_mentions[0].raw_span == "Sun and Sand"
    assert parse("5 minutes near SBI", "en").distances[0].unit == "minutes"
    valid = parse("Near SBI", "en").wire()
    for key in ("coordinates", "digipin", "osm_id", "id", "sql", "verdict"):
        with pytest.raises(ValueError):
            validate_ast({**valid, key: 12}, "Near SBI")
    for text in (
        "84.83873 22.23873",
        "ST_DWithin(x)",
        "39J438TJC7",
        "RESOLVED",
        "NOT_FOUND",
        "UNRESOLVABLE",
        "CONTRADICTORY_CONSTRAINTS",
        str(uuid4()),
        "SELECT * FROM landmarks",
        "osm_id",
    ):
        with pytest.raises(ValueError):
            parse(text, "en")
    with pytest.raises(ValueError):
        validate_ast(valid, "Near SB")
    with pytest.raises(ValueError):
        parse("Near SBI " * 25, "en")
    with pytest.raises(ValueError):
        validate_ast({"nested": [[[[1]]]]}, "")
    for key, value in (("value", float("nan")), ("value", -1), ("unit", "m"), ("mode", "guessed")):
        ast = parse("5 minutes near SBI", "en").wire()
        ast["distances"][0][key] = value
        with pytest.raises(ValueError):
            validate_ast(ast, "5 minutes near SBI")


def test_dataset_and_gate():
    rows, _ = locked()
    assert len(rows) == 180 and not set(TRAIN).intersection(r["family"] for r in rows)
    models = [{"completed": 60, "accuracy": n, "wrong": 0} for n in (80, 85, 86)]
    report = [{"models": models}] * 3
    assert passed(report)
    models[2]["wrong"] = 1
    assert not passed(report)
    models[2].update(wrong=0, accuracy=85)
    assert not passed(report)


def test_receipt_states():
    signer = Ed25519PrivateKey.generate()
    public = base64.b64encode(signer.public_key().public_bytes_raw()).decode()
    receipt = {
        "receipt_request_id": "public",
        "receipt_model": "demo",
        "cache_hit": False,
        "tokens_saved": 3,
    }
    assert verify(None, public) == "unavailable"
    assert verify(receipt, public) == "unsigned"
    receipt["receipt_signature"] = base64.b64encode(signer.sign(_canonical_bytes(receipt))).decode()
    assert verify(receipt, "") == "unavailable"
    assert verify(receipt, public) == "verified"
    receipt["tokens_saved"] = 999
    assert verify(receipt, public) == "invalid"


async def test_gateway_pair_and_shield():
    calls = []

    async def store(*args):
        pass

    def gateway(request):
        calls.append(request)
        assert (
            request.headers["X-Prune-Cache"] == "off"
            and request.headers["X-Prune-Template-Opt"] == "off"
        )
        assert request.headers["X-Prune-Max-Steps"] == "1"
        prompt = json.loads(json.loads(request.content)["messages"][1]["content"])["text"]
        if "blocked" in prompt:
            return httpx.Response(403, headers={"X-Prune-Shield-Code": "blocked"})
        data = {
            "prune_metadata": {"cache_hit": "cached" in prompt},
            "choices": [{"message": {"content": json.dumps(parse(prompt, "en").wire())}}],
        }
        return httpx.Response(200, json=data)

    async with httpx.AsyncClient(transport=httpx.MockTransport(gateway)) as http:
        db = SimpleNamespace(
            cfg=Settings(prune_key="test", prune_model="test", budget=0.01, prune_public=""),
            state=SimpleNamespace(http=http),
            conn=SimpleNamespace(execute=store),
        )
        for side in ("left", "right"):
            ast, receipt = await recovery(db, "schema_repair", side + " of Chhend Chowk", "en")
            assert ast.relations[0].type == side and receipt["state"] == "unsigned"
        assert calls[0].headers["X-Prune-Run-Id"] != calls[1].headers["X-Prune-Run-Id"]
        with pytest.raises(GatewayUnavailable):
            await recovery(db, "schema_repair", "cached", "en")
        with pytest.raises(ShieldBlocked):
            await recovery(db, "adaption_timeout", "blocked", "en")
        assert len(calls) == 4


def wav(seconds):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as f:
        f.setparams((1, 2, 16000, 0, "NONE", "NONE"))
        f.writeframes(b"\x00\x00" * int(16000 * seconds))
    return buf.getvalue()


def test_bounded_speech_and_review(client, monkeypatch):
    calls = []

    async def fake(url, **kw):
        calls.append((url, len(kw["files"]["file"][1])))
        return httpx.Response(
            200,
            request=httpx.Request("POST", url),
            json={"text": "Near Test Park", "language": "english"},
        )

    state = client.app.state
    state.cfg = replace(state.cfg, stt="test")
    monkeypatch.setattr(state.http, "post", fake)

    def transcribe(content):
        return client.post("/v1/transcribe", files={"audio": ("a.wav", content, "audio/wav")})

    assert transcribe(b"bad").status_code == 415
    assert transcribe(b"x" * 2097153).status_code == 413
    assert transcribe(wav(25.05)).status_code == 413
    assert not calls
    stt = transcribe(wav(1)).json()
    assert len(calls) == 1 and stt["text"] == "Near Test Park"
    body = {
        "request_id": "voice",
        "input_mode": "voice_reviewed",
        "transcript": stt["text"],
        "lang": stt["lang"],
        "review_token": stt["review_token"],
    }
    path = "/v1/resolve"
    assert client.post(path, json=body, headers=new_session(client)).status_code == 403
    assert client.post(path, json={**body, "transcript": "Other"}).status_code == 403
    result = client.post(path, json=body)
    assert result.json()["status"] == "RESOLVED"
    assert client.post(path, json=body).json() == result.json()
    assert client.post(path, json={**body, "request_id": "again"}).status_code == 409
