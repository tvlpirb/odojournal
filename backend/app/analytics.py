"""First-party, privacy-safe product analytics ingestion (ADR 0033).

Clients batch coarse events (app opens and active seconds) and, for the local
workspace only, a vehicle-count and odometer snapshot. The top-level endpoint
is public so local workspaces can participate without initializing Clerk; an
optional bearer token links account installs to their user for active-user
counting. No vehicle names, notes, locations, or other record content is
accepted.
"""

from __future__ import annotations

import logging
from datetime import date, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Response, status
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth import bearer_scheme, verify_token
from app.config import Settings, get_settings
from app.db import get_session
from app.models import (
    AnalyticsBatch,
    AnalyticsDaily,
    AnalyticsInstall,
    User,
    utcnow,
)
from app.schemas import AnalyticsBatchCreate

logger = logging.getLogger(__name__)

router = APIRouter(tags=["analytics"])

BATCH_RETENTION = timedelta(days=2)

SessionDependency = Annotated[Session, Depends(get_session)]
SettingsDependency = Annotated[Settings, Depends(get_settings)]


def _optional_user_id(
    credentials: HTTPAuthorizationCredentials | None,
    settings: Settings,
    session: Session,
) -> User | None:
    """Resolve a valid bearer token to an account, ignoring invalid tokens."""
    if credentials is None:
        return None
    try:
        claims = verify_token(credentials.credentials, settings)
    except HTTPException:
        return None
    return session.scalar(select(User).where(User.provider_subject == str(claims["sub"])))


@router.post(
    "/analytics/events",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
)
def ingest_analytics(
    payload: AnalyticsBatchCreate,
    session: SessionDependency,
    settings: SettingsDependency,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)] = None,
) -> Response:
    """Store one idempotent batch of coarse usage analytics."""
    if session.get(AnalyticsBatch, payload.batch_id) is not None:
        return Response(status_code=status.HTTP_204_NO_CONTENT)

    user = _optional_user_id(credentials, settings, session)
    user_id = user.id if user is not None else None
    workspace = payload.workspace.value
    now = utcnow()

    install = session.get(AnalyticsInstall, payload.install_id)
    if install is None:
        install = AnalyticsInstall(
            install_id=payload.install_id,
            user_id=user_id,
            workspace=workspace,
            vehicle_count=0,
            odometer_km=0.0,
            first_seen_at=now,
            last_seen_at=now,
        )
        session.add(install)
    else:
        install.last_seen_at = now
        install.workspace = workspace
        # Keep an existing account link when the same browser switches to or
        # uses the local workspace, so one install stays one identity.
        if user_id is not None:
            install.user_id = user_id

    if workspace == "local" and payload.snapshot is not None:
        install.vehicle_count = payload.snapshot.vehicle_count
        install.odometer_km = payload.snapshot.odometer_km
    elif workspace == "account":
        install.vehicle_count = 0
        install.odometer_km = 0.0
    # Flush the parent row first so SQLite's foreign-key check sees it before
    # the daily rows inserted below.
    session.flush()

    by_day: dict[date, dict[str, int]] = {}
    for event in payload.events:
        if event.type.value == "identify":
            # Only links this install to the signed-in account; no usage row.
            continue
        day = event.occurred_at.date()
        slot = by_day.setdefault(day, {"opens": 0, "active_seconds": 0})
        if event.type.value == "open":
            slot["opens"] += 1
        else:
            slot["active_seconds"] += event.seconds

    for day, counts in by_day.items():
        daily = session.get(AnalyticsDaily, (payload.install_id, day))
        if daily is None:
            daily = AnalyticsDaily(
                install_id=payload.install_id,
                day=day,
                workspace=workspace,
                user_id=user_id,
                opens=0,
                active_seconds=0,
            )
            session.add(daily)
        daily.opens += counts["opens"]
        daily.active_seconds += counts["active_seconds"]
        daily.workspace = workspace
        if user_id is not None:
            daily.user_id = user_id
        daily.updated_at = now

    session.add(AnalyticsBatch(batch_id=payload.batch_id, received_at=now))
    session.execute(
        delete(AnalyticsBatch).where(AnalyticsBatch.received_at < now - BATCH_RETENTION)
    )
    try:
        session.commit()
    except IntegrityError as error:
        # Another request committed the same batch id concurrently.
        logger.warning("Analytics insert failed: %s", error)
        session.rollback()
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
