import os

from test_governance import approve
from test_spatial import resolve


def test_heal(client):
    headers = {
        "Authorization": "Bearer " + os.environ["TEAMSKI_MCP_SECRET"],
        "Accept": "application/json, text/event-stream",
    }

    def call(method, **params):
        r = client.post(
            "/mcp", headers=headers, json={"id": 1, "method": method, "params": params, "jsonrpc": "2.0"}
        )
        assert r.status_code == 200, r.text[:150]
        return r.json()

    assert client.post("/mcp", json={}).status_code == 403
    assert call("initialize", protocolVersion="2025-06-18")["result"]["protocolVersion"] == "2025-06-18"
    assert {x["name"] for x in call("tools/list")["result"]["tools"]} == {
        "get_coverage_gaps",
        "check_landmark_duplicates",
        "draft_landmark_proposal",
    }
    assert call("tools/call", name="approve", arguments={})["error"]["code"] == -32602
    assert resolve(client, "Near Nehru Park")["reason_code"] == "MISSING_ANCHOR"
    args = {"zone_slug": "rourkela"}
    gaps = call("tools/call", name="get_coverage_gaps", arguments=args)["result"]["structuredContent"]
    assert len(gaps["items"]) == 1
    args.update(name="Nehru Park", lat=22.2401, lon=84.837)
    assert (
        "matches"
        in call("tools/call", name="check_landmark_duplicates", arguments=args)["result"][
            "structuredContent"
        ]
    )
    args.update(evidence_notes="Synthetic test only", category="park", proposer_ref="sup_rourkela_lead")
    r = call("tools/call", name="draft_landmark_proposal", arguments=args)["result"]["structuredContent"]
    assert r["review_url"].endswith("/hub?proposal=" + r["proposal_id"] + "&hash=" + r["payload_hash"])
    p = client.get("/v1/proposals/" + r["proposal_id"]).json()
    assert client.get("/v1/health").json()["graph_revision"] == 1
    assert approve(client, p, 1).status_code == 403
    assert approve(client, p, 2).json()["graph_revision"] == 2
    assert not client.get("/v1/coverage-gaps").json()["items"]
    result = resolve(client, "Near Nehru Park")
    assert result["status"] == "RESOLVED" and result["anchor"]["source"] == "hub_verified"
    assert result["anchor_point"] == [args["lon"], args["lat"]]
