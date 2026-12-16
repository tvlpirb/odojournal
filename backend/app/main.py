"""FastAPI application factory."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send

from app._version import __version__
from app.admin import router as admin_router
from app.analytics import AnalyticsRateLimiters
from app.analytics import router as analytics_router
from app.attachments import router as attachments_router
from app.auth import router as account_router
from app.config import Settings, get_settings
from app.db import build_engine, build_session_factory
from app.db import lifespan as database_lifespan
from app.fill_ups import router as fill_ups_router
from app.health import router as health_router
from app.maintenance import router as maintenance_router
from app.maintenance_reminders import router as maintenance_reminders_router
from app.notifications import (
    notification_scheduler,
    stop_notification_scheduler,
)
from app.notifications import (
    router as notifications_router,
)
from app.sync import PUSH_MAX_BYTES
from app.sync import router as sync_router
from app.vehicles import router as vehicles_router
from app.webhooks import router as webhooks_router


class PushBodyLimitMiddleware:
    """Reject an oversized sync push before FastAPI parses the JSON body."""

    def __init__(self, app: ASGIApp, max_bytes: int = PUSH_MAX_BYTES) -> None:
        self.app = app
        self.max_bytes = max_bytes

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if (
            scope["type"] != "http"
            or scope.get("method") != "POST"
            or scope.get("path") != "/api/v1/sync/push"
        ):
            await self.app(scope, receive, send)
            return

        for name, value in scope.get("headers", []):
            if name.lower() == b"content-length":
                try:
                    declared = int(value)
                except ValueError:
                    break
                if declared > self.max_bytes:
                    await self._reject(scope, receive, send)
                    return
                break

        chunks: list[bytes] = []
        total = 0
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            chunk = message.get("body", b"")
            total += len(chunk)
            if total > self.max_bytes:
                await self._reject(scope, receive, send)
                return
            chunks.append(chunk)
            if not message.get("more_body", False):
                break

        body = b"".join(chunks)
        replayed = False

        async def replay() -> dict:
            nonlocal replayed
            if replayed:
                return {"type": "http.disconnect"}
            replayed = True
            return {"type": "http.request", "body": body, "more_body": False}

        await self.app(scope, replay, send)

    async def _reject(self, scope: Scope, receive: Receive, send: Send) -> None:
        response = JSONResponse(
            {"detail": "The push batch is too large."},
            status_code=413,
        )
        await response(scope, receive, send)


def create_app(settings: Settings | None = None) -> FastAPI:
    """Build the API application.

    ``settings`` is injectable for tests; production uses environment values.
    """
    resolved = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        async with database_lifespan(app):
            task = asyncio.create_task(notification_scheduler(app))
            try:
                yield
            finally:
                await stop_notification_scheduler(task)

    app = FastAPI(
        title="OdoJournal API",
        version=__version__,
        lifespan=lifespan,
        # Every request body is bounded before FastAPI parses it (and before
        # authentication dependencies run). Routes that legitimately accept
        # larger bodies, such as attachment uploads, override this per route.
        max_body_size=PUSH_MAX_BYTES,
    )
    app.state.settings = resolved
    app.state.engine = build_engine(resolved.database_url)
    app.state.session_factory = build_session_factory(app.state.engine)
    app.state.analytics_rate_limiters = AnalyticsRateLimiters()

    app.add_middleware(PushBodyLimitMiddleware, max_bytes=PUSH_MAX_BYTES)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=resolved.cors_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["*"],
    )

    app.include_router(health_router)
    app.include_router(account_router)
    app.include_router(vehicles_router)
    app.include_router(fill_ups_router)
    app.include_router(maintenance_router)
    app.include_router(maintenance_reminders_router)
    app.include_router(attachments_router)
    app.include_router(notifications_router)
    app.include_router(sync_router)
    app.include_router(admin_router)
    app.include_router(webhooks_router)
    app.include_router(analytics_router)
    return app


app = create_app()
