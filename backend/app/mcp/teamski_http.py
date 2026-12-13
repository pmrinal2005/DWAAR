"""Stateless MCP Streamable HTTP. One JSON-RPC request/notification per POST."""

import hmac
import json
from typing import Literal

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.encoders import jsonable_encoder
from pydantic import Field, ValidationError

from app.auth.session import Actor
from app.db.pool import transaction
from app.routes.proposals import check_duplicates, draft, gap_list
from app.schemas.requests import Draft, Duplicate, Latitude, Longitude, Name, Strict

router = APIRouter()
VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26")


class Zone(Strict):
    zone_slug: Literal["rourkela"]


class Gaps(Zone):
    limit: int = Field(default=20, ge=1, le=100)


class Check(Zone):
    name: Name
    lat: Latitude
    lon: Longitude


class Propose(Check):
    category: Name
    evidence_notes: str = Field(min_length=3, max_length=1000)
    proposer_ref: str = Field(pattern="^[a-zA-Z0-9_-]{2,64}$")


TOOLS = {
    "get_coverage_gaps": (Gaps, "Read aggregated public Rourkela coverage gaps."),
    "check_landmark_duplicates": (
        Check,
        "Look for nearby public landmark duplicates and alias matches.",
    ),
    "draft_landmark_proposal": (
        Propose,
        "Draft a public landmark for independent human review. Never applies a change.",
    ),
}


async def call(db, name, args):
    if name == "get_coverage_gaps":
        return await gap_list(db, args.limit)
    point = (args.lon, args.lat)
    if name == "check_landmark_duplicates":
        return {"matches": await check_duplicates(db, Duplicate(name=args.name, point=point))}
    if name == "draft_landmark_proposal":
        proposal = await draft(
            db,
            Draft(name=args.name, point=point, category=args.category, evidence=args.evidence_notes),
            proposer_ref=args.proposer_ref,
        )
        pid, digest = proposal["id"], proposal["hash"]
        return {
            "proposal_id": str(pid),
            "payload_hash": digest,
            "state": "pending",
            "review_url": f"{db.cfg.public_url}/hub?proposal={pid}&hash={digest}",
        }
    raise ValueError("Unknown tool")


@router.post("/mcp")
async def mcp(request: Request):
    state = request.app.state
    cfg = state.cfg
    auth = request.headers.get("authorization", "")
    if not cfg.mcp or not auth.isascii() or not hmac.compare_digest(auth, "Bearer " + cfg.mcp):
        raise HTTPException(403, "Authorization required")
    if request.headers.get("origin") not in (None, cfg.public_url):
        raise HTTPException(403, "Origin denied")
    if request.headers.get("mcp-protocol-version", VERSIONS[0]) not in VERSIONS:
        raise HTTPException(400, "Unsupported protocol version")
    if not request.headers.get("content-type", "").startswith("application/json"):
        raise HTTPException(415, "JSON required")
    try:
        body = await request.json()
    except (ValueError, RecursionError):
        return {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}}
    if (
        not isinstance(body, dict)
        or body.get("jsonrpc") != "2.0"
        or not isinstance(body.get("method"), str)
    ):
        return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid request"}}
    method = body["method"]
    params = body.get("params", {})
    if "id" not in body:
        return Response(status_code=202)
    if type(body["id"]) not in (int, str):
        return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid request ID"}}
    envelope = {"jsonrpc": "2.0", "id": body["id"]}
    if not isinstance(params, dict):
        return {**envelope, "error": {"code": -32602, "message": "Invalid arguments"}}
    if method == "initialize":
        v = params.get("protocolVersion")
        result = {
            "protocolVersion": v if v in VERSIONS else VERSIONS[0],
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": {"name": "patamesh-rourkela", "version": "3.0.0"},
        }
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = {
            "tools": [
                {
                    "name": name,
                    "description": desc,
                    "inputSchema": model.model_json_schema(),
                    "annotations": {
                        "readOnlyHint": model is not Propose,
                        "destructiveHint": False,
                        "openWorldHint": False,
                    },
                }
                for name, (model, desc) in TOOLS.items()
            ]
        }
    elif method == "tools/call":
        name = params.get("name")
        try:
            if not isinstance(name, str) or name not in TOOLS:
                raise ValueError
            args = TOOLS[name][0].model_validate(params.get("arguments", {}))
            async with transaction(state, Actor("teamski", cfg.tenant, "mcp")) as db:
                response = await call(db, name, args)
        except (ValidationError, ValueError, HTTPException):
            return {
                **envelope,
                "error": {"code": -32602, "message": "Unknown tool or invalid public arguments"},
            }
        state.mcp_used = True
        data = jsonable_encoder(response)
        result = {
            "content": [{"type": "text", "text": json.dumps(data, ensure_ascii=False)}],
            "structuredContent": data,
            "isError": False,
        }
    else:
        return {**envelope, "error": {"code": -32601, "message": "Method not found"}}
    return {**envelope, "result": result}
