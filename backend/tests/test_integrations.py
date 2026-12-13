import json
import os
import time
from dataclasses import replace

import httpx
from test_spatial import resolve

from app.auth.session import sign
from app.parser.deterministic import parse
from scripts.prepare_datasets import training_rows


def test_sft_balance():
    rows = list(training_rows())
    assert len({r["text"] for r in rows}) == 1200
    assert all(sum(r["lang"] == lang for r in rows) == 300 for lang in ("en", "hi", "hi-Latn", "or"))


def test_privacy_headers(client, cfg, caplog):
    forged = sign(cfg.session, {"actor_id": "x", "tenant_id": "other", "exp": time.time() + 60})
    assert client.get("/v1/graph", headers={"X-Pata-Session": forged}).status_code == 403
    forged = sign(cfg.session, {"actor_id": "x", "tenant_id": "rourkela", "exp": time.time() - 5})
    assert client.get("/v1/graph", headers={"X-Pata-Session": forged}).status_code == 401
    assert client.post("/v1/resolve", json={"transcript": "Do not echo 9321006578"}).json() == {
        "reason": "Invalid request fields"
    }
    assert (
        client.post(
            "/v1/resolve", content="x" * 499999, headers={"Content-Type": "application/json"}
        ).status_code
        == 413
    )
    start = time.perf_counter()
    r = client.get("/v1/health")
    assert r.status_code == 200 and time.perf_counter() - start < 1.5
    assert "no-store" in r.headers["Cache-Control"]
    assert client.post("/v1/auth/logout").status_code == 204
    assert "9321006578" not in caplog.text and cfg.session not in caplog.text
    assert os.environ["SUPERVISOR_KEY_1"] not in caplog.text


def test_locked_parse(client):
    report = client.get("/v1/trust").json()
    assert report["locked"] and len(report["evaluations"]) == 3
    item = report["evaluations"][0]
    body = {"run_id": report["run_id"], "example_id": item["example_id"], "model": "Deterministic"}
    assert client.post("/v1/trust/parse", json=body).json() == item["models"][0]["ast"]
    assert client.post("/v1/trust/parse", json=dict(body, transcript="other")).status_code == 422
    assert client.post("/v1/trust/parse", json=dict(body, example_id="other")).status_code == 404


def test_checkpoint_promotion_and_terminal_shield(client, monkeypatch):
    state = client.app.state
    state.cfg = replace(
        state.cfg,
        adaption_key="test",
        adaption_url="https://example.invalid/responses",
        model="pinned",
        checkpoint="4" * 64,
        run="r",
        prune_key="test",
        prune_model="stock",
        budget=0.1,
    )
    calls = []
    mode = "ok"

    async def post(url, headers, **params):
        calls.append(url)
        req = httpx.Request("POST", url)
        if url.endswith("/responses"):
            assert params["json"]["tools"] == [] and not params["json"]["store"]
            if mode == "timeout":
                raise httpx.ReadTimeout("test")
            obj = parse("Near Test Park", "en").wire() if mode == "ok" else {"coordinates": [1, 2]}
            return httpx.Response(
                200,
                json={
                    "checkpoint_hash": state.cfg.checkpoint,
                    "output": [
                        {
                            "type": "message",
                            "content": [{"type": "output_text", "text": json.dumps(obj)}],
                        }
                    ],
                },
                request=req,
            )
        assert headers["X-Prune-Feature-Id"] == (
            "adaption_timeout" if mode == "timeout" else "schema_repair"
        )
        return httpx.Response(403, headers={"X-Prune-Shield-Code": "block"}, request=req)

    monkeypatch.setattr(state.http, "post", post)
    assert resolve(client)["parser"]["name"] == "Deterministic" and not calls
    state.report = {
        "locked": True,
        "complete": True,
        "promotion": "Promoted",
        "run_id": "r",
        "checkpoint": state.cfg.checkpoint,
        "model_id": "pinned",
        "evaluated_rows": 180,
        "evaluations": [{"models": [{"completed": 60, "accuracy": n, "wrong": 0} for n in (75, 78, 81)]}]
        * 3,
    }
    assert resolve(client)["parser"]["name"] == "Adaption"
    assert len(calls) == 1
    for mode in ("timeout", "invalid"):
        calls.clear()
        answer = resolve(client)
        assert answer["status"] == "TEMPORARILY_UNAVAILABLE" and answer["geometry"] is None
        assert len(calls) == 2
    assert client.get("/v1/health").status_code == 200 and len(calls) == 2
