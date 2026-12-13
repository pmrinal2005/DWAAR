import asyncio
import logging
from contextlib import asynccontextmanager

import asyncpg
import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteError
from starlette.types import ASGIApp, Receive, Scope, Send

from app.auth.session import Actor
from app.config import Settings
from app.db.pool import open_pool, transaction
from app.mcp import teamski_http
from app.routes import cards, graph, proposals, resolve, triage, trust
from app.spatial.router import Router
from app.speech import intake

log = logging.getLogger("patamesh")
for name in ("uvicorn.access", "httpx", "httpcore", "python_multipart"):
    logging.getLogger(name).disabled = True


@asynccontextmanager
async def lifespan(app: FastAPI):
    state = app.state
    state.cfg.validate()
    state.report = trust.load_report()
    state.mcp_used = False
    state.adaption_state = "Fallback"
    state.prune_state = "unavailable"
    state.pool = await open_pool(state.cfg)
    try:
        async with httpx.AsyncClient(timeout=5.5, follow_redirects=False, trust_env=False) as http:
            state.http = http
            async with transaction(state, Actor("", state.cfg.tenant, "startup")) as db:
                state.pgrouting = await db.conn.fetchval(
                    "select exists(select from pg_extension where extname='pgrouting')"
                )
                state.router = Router(state.pgrouting)
                await state.router.load(db.conn)
            yield
    finally:
        await state.pool.close()


class Deadline:
    def __init__(self, app: ASGIApp):
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        path = scope["path"]
        limit = (
            1.35
            if path == "/v1/health"
            else 4.75
            if path == "/mcp"
            else 6.8
            if scope["method"] == "GET"
            else 23.5
        )
        size = 0
        started = False
        max_bytes = 2097152 + 65536 if path in ("/v1/transcribe", "/v1/proposals") else 450000

        async def bounded():
            nonlocal size
            event = await receive()
            size += len(event.get("body", b""))
            if size > max_bytes:
                raise HTTPException(413, "Request too large")
            return event

        async def response(event):
            nonlocal started
            if event["type"] == "http.response.start":
                started = True
                event["headers"].extend(
                    [
                        (b"cache-control", b"private, no-store"),
                        (b"referrer-policy", b"no-referrer"),
                        (b"x-content-type-options", b"nosniff"),
                    ]
                )
            await send(event)

        try:
            async with asyncio.timeout(limit):
                await self.app(scope, bounded, response)
            return
        except (TimeoutError, asyncpg.QueryCanceledError, asyncpg.LockNotAvailableError):
            code, reason = 503, "Service temporarily unavailable"
        except asyncpg.PostgresError as exc:
            state = exc.sqlstate or ""
            if state in ("PM403", "PM404", "PM409", "PM422"):
                code, reason = int(state[2:]), exc.message
            else:
                log.error("Database operation failed: %s", state)
                code, reason = 503, "Database unavailable"
        except Exception as exc:
            # Never log URL/query, request body, PostgreSQL detail, credentials, or traceback.
            log.error("Request failed: %s", type(exc).__name__)
            code, reason = 503, "Service unavailable"
        if not started:
            await JSONResponse({"reason": reason}, status_code=code)(scope, receive, response)


async def invalid(_: Request, exc: RequestValidationError):
    return JSONResponse({"reason": "Invalid request fields"}, status_code=422)


async def error(_: Request, exc: StarletteError):
    return JSONResponse({"reason": exc.detail}, status_code=exc.status_code)


def create_app(cfg: Settings | None = None):
    api = FastAPI(title="PataMesh", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    api.state.cfg = cfg or Settings()
    api.add_middleware(Deadline)
    api.add_exception_handler(RequestValidationError, invalid)
    api.add_exception_handler(StarletteError, error)
    for module in (graph, proposals, resolve, cards, triage, trust, intake, teamski_http):
        api.include_router(module.router)
    return api


app = create_app()
