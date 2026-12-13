import asyncio
import json
import re
from xml.etree import ElementTree

from conftest import new_session
from test_governance import approve, new
from test_spatial import query, resolve


def create(client, r, tier="exact"):
    return client.post("/v1/cards", json={"resolution_id": r["id"], "tier": tier})


def test_session_and_idempotency(client):
    assert client.get("/v1/graph", headers={"X-Pata-Session": "bad"}).status_code == 401
    a = resolve(client, rid="r1")
    assert resolve(client, rid="r1") == a
    response = client.post(
        "/v1/resolve",
        json={"transcript": "Other", "lang": "en", "request_id": "r1", "input_mode": "typed"},
    )
    assert response.status_code == 409
    exact = create(client, a).json()
    assert create(client, a).json() == exact
    assert re.fullmatch("pata_[0-9A-Z]{26}", exact["id"])
    r = client.post(
        "/v1/triage/batch",
        json={"addresses": ["Near Test Park", "Missing place", "My phone 9876543210"]},
    )
    assert r.status_code == 200 and "9876543210" not in r.text
    assert r.json()["reviewer_hours"] == 2 / 30
    assert client.post("/v1/triage/batch", json={"addresses": ["Near SBI"] * 101}).status_code == 422
    assert len(client.get("/v1/triage").json()["private_rows"]) == 3
    client.headers.update(new_session(client))
    assert resolve(client, rid="r1")["id"] != a["id"]
    assert create(client, a).status_code == 403
    assert client.get("/v1/triage").json() == {"limit": 100, "private_rows": [], "historical": []}
    assert client.get("/v1/cards").json() == []
    url = "/v1/cards/" + exact["id"]
    assert client.get(url).status_code == 403
    assert client.get(url + "?cap=bad").status_code == 403
    assert client.get(url, params={"cap": exact["cap"]}).json() == exact
    assert client.get(url, params={"cap": exact["cap"]}, headers={"X-Pata-Session": ""}).json() == exact
    assert client.get(url, headers={"X-Pata-Session": ""}).status_code == 403
    assert client.get(url).status_code == 403
    assert client.post(
        url + "/recipient-feedback",
        params={"cap": exact["cap"]},
        json={"choice": "A", "correction": "private"},
    ).json() == {"accepted": True}
    assert (
        client.post(
            "/v1/observations",
            params={"cap": exact["cap"]},
            json={"card_id": exact["id"], "gnss_accuracy_m": 5, "provenance": "rider"},
        ).status_code
        == 200
    )
    assert client.get("/v1/health").json()["graph_revision"] == 1


def test_fuzzy(client, admin):
    r = resolve(client)
    exact = create(client, r).json()
    fuzzy = create(client, r, "fuzzy").json()
    assert set(fuzzy) == {
        "id",
        "cap",
        "svg",
        "as_of",
        "version",
        "tier",
        "lang",
        "zone",
        "area",
        "graph_revision",
        "expires_at",
        "title",
        "status",
    }
    assert exact["fuzzy_id"] == fuzzy["id"] and fuzzy["cap"] != exact["cap"]
    assert not re.search(
        r"\b(?:coordinates|digipin|route|center|point|exif|steps|metadata|script)\b|\d{1,3}\.\d{5,}",
        json.dumps({**fuzzy, "as_of": "", "expires_at": ""}),
        re.I,
    )
    for value in (
        exact["id"],
        exact["cap"],
        r["id"],
        r["reference"],
        "Test Park",
        "84.8345",
        "22.24022",
    ):
        assert value not in json.dumps(fuzzy)
    for item in (exact, fuzzy):
        assert "OpenStreetMap contributors" in item["svg"]
        assert ElementTree.fromstring(item["svg"]).attrib["viewBox"] == "0 0 400 300"
        assert not re.search(r"84\.83|22\.24|<image|<metadata", item["svg"])
    assert fuzzy["svg"].count("<path ") == 1
    asyncio.run(query(admin, "update pata_cards set expires_at=now()-interval '1 second'"))
    assert client.get("/v1/cards/" + fuzzy["id"]).status_code == 410


def test_clarification(client, admin):
    r = resolve(client, "Near SBI")
    assert r["status"] == "NEEDS_CLARIFICATION" and r["center"] is None
    assert create(client, r).status_code == 409
    q = r["clarification"]
    body = {"token": q["token"], "candidate_id": q["candidate_ids"][0], "graph_revision": 1}
    url = "/v1/clarify"
    assert client.post(url, json=body, headers=new_session(client)).status_code == 403
    assert client.post(url, json={**body, "candidate_id": "spoof"}).status_code == 422
    assert client.post(url, json={**body, "graph_revision": 2}).status_code == 409
    assert client.post(url, json=body).json()["status"] == "RESOLVED"
    assert client.post(url, json=body).status_code == 409
    q = resolve(client, "Near SBI")["clarification"]
    body.update(token=q["token"], candidate_id=q["candidate_ids"][1])
    assert approve(client, new(client)).status_code == 200
    changed = client.post(url, json=body).json()
    assert changed["graph_revision"] == 2 and changed["clarification"]["token"] != body["token"]
    q = changed["clarification"]
    asyncio.run(query(admin, "update clarifications set expires_at=now()-interval '1 second'"))
    assert (
        client.post(
            url, json={"token": q["token"], "candidate_id": q["candidate_ids"][0], "graph_revision": 2}
        ).status_code
        == 410
    )


def test_independent_waypoint_choices(client):
    answer = resolve(client, "From SBI to SBI")
    for i in range(2):
        q = answer["clarification"]
        answer = client.post(
            "/v1/clarify",
            json={"token": q["token"], "candidate_id": q["candidate_ids"][i], "graph_revision": 1},
        ).json()
    assert answer["status"] == "RESOLVED"
    assert [p["name"] for p in answer["waypoints"]] == ["First Bank", "Second Bank"]


def test_public_privacy(client):
    for text in (
        "Near 9876543210",
        "Near Priya Das Park",
        "Near private letter box",
        "Near Nehru Park",
        "Near Nehru Park",
    ):
        resolve(client, text)
    data = client.get("/v1/coverage-gaps").json()
    assert (
        len(data["items"]) == 1
        and data["items"][0]["name"] == "nehru park"
        and data["items"][0]["demand"] == 2
    )
