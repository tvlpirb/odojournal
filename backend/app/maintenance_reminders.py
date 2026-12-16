"""Maintenance reminder endpoints nested under vehicles."""

from __future__ import annotations

from datetime import UTC
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.access import get_vehicle_access, require_write
from app.auth import get_current_user
from app.db import get_session
from app.models import MaintenanceReminder, User, Vehicle, utcnow
from app.revisions import next_revision
from app.schemas import (
    MaintenanceReminderCreate,
    MaintenanceReminderList,
    MaintenanceReminderRead,
    MaintenanceReminderUpdate,
)

router = APIRouter(prefix="/api/v1/vehicles", tags=["maintenance"])

SessionDependency = Annotated[Session, Depends(get_session)]
UserDependency = Annotated[User, Depends(get_current_user)]


def _get_reminder(session: Session, vehicle_id: UUID, reminder_id: UUID) -> MaintenanceReminder:
    reminder = session.get(MaintenanceReminder, reminder_id)
    if reminder is None or reminder.vehicle_id != vehicle_id or reminder.deleted_at is not None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Maintenance reminder not found",
        )
    return reminder


def _assert_unique_service_type(
    session: Session,
    vehicle_id: UUID,
    service_type: str,
    exclude_id: UUID | None = None,
) -> None:
    existing = session.scalar(
        select(MaintenanceReminder).where(
            MaintenanceReminder.vehicle_id == vehicle_id,
            MaintenanceReminder.service_type == service_type,
            MaintenanceReminder.deleted_at.is_(None),
        )
    )
    if existing is not None and existing.id != exclude_id:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A reminder for this service already exists.",
        )


def _default_baseline(vehicle: Vehicle) -> tuple[object, float | None]:
    created = vehicle.created_at
    baseline_at = created.astimezone(UTC).date() if created.tzinfo else created.date()
    return baseline_at, vehicle.starting_odometer_km


@router.get(
    "/{vehicle_id}/maintenance-reminders",
    response_model=MaintenanceReminderList,
)
def list_reminders(
    vehicle_id: UUID, user: UserDependency, session: SessionDependency
) -> MaintenanceReminderList:
    """List a vehicle's maintenance reminders."""
    get_vehicle_access(session, user, vehicle_id)
    entries = session.scalars(
        select(MaintenanceReminder)
        .where(
            MaintenanceReminder.vehicle_id == vehicle_id,
            MaintenanceReminder.deleted_at.is_(None),
        )
        .order_by(MaintenanceReminder.service_type.asc())
    )
    return MaintenanceReminderList(items=list(entries))


@router.post(
    "/{vehicle_id}/maintenance-reminders",
    response_model=MaintenanceReminderRead,
    status_code=status.HTTP_201_CREATED,
)
def create_reminder(
    vehicle_id: UUID,
    payload: MaintenanceReminderCreate,
    user: UserDependency,
    session: SessionDependency,
) -> MaintenanceReminder:
    """Create a reminder, defaulting its baseline from the vehicle."""
    vehicle = require_write(get_vehicle_access(session, user, vehicle_id)).vehicle
    data = payload.model_dump()
    reminder_id = data.pop("id", None)
    if reminder_id is not None:
        existing = session.get(MaintenanceReminder, reminder_id)
        if existing is not None:
            if existing.vehicle_id != vehicle_id:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Maintenance reminder not found",
                )
            if existing.deleted_at is None:
                return existing
            # A create replayed after its response was lost resurrects the
            # tombstone with the submitted payload.
            _assert_unique_service_type(
                session, vehicle_id, payload.service_type, exclude_id=reminder_id
            )
            default_at, default_km = _default_baseline(vehicle)
            if data["baseline_at"] is None:
                data["baseline_at"] = default_at
            if data["baseline_odometer_km"] is None and payload.baseline_at is None:
                data["baseline_odometer_km"] = default_km
            revision = next_revision(session)
            for field, value in data.items():
                setattr(existing, field, value)
            existing.deleted_at = None
            existing.revision = revision
            session.commit()
            session.refresh(existing)
            return existing

    _assert_unique_service_type(session, vehicle_id, payload.service_type)
    default_at, default_km = _default_baseline(vehicle)
    if data["baseline_at"] is None:
        data["baseline_at"] = default_at
    if data["baseline_odometer_km"] is None and payload.baseline_at is None:
        data["baseline_odometer_km"] = default_km

    revision = next_revision(session)
    reminder = MaintenanceReminder(vehicle_id=vehicle_id, revision=revision, **data)
    if reminder_id is not None:
        reminder.id = reminder_id
    session.add(reminder)
    session.commit()
    session.refresh(reminder)
    return reminder


@router.patch(
    "/{vehicle_id}/maintenance-reminders/{reminder_id}",
    response_model=MaintenanceReminderRead,
)
def update_reminder(
    vehicle_id: UUID,
    reminder_id: UUID,
    payload: MaintenanceReminderUpdate,
    user: UserDependency,
    session: SessionDependency,
) -> MaintenanceReminder:
    """Apply a partial update to a reminder."""
    require_write(get_vehicle_access(session, user, vehicle_id))
    reminder = _get_reminder(session, vehicle_id, reminder_id)
    changes = payload.model_dump(exclude_unset=True)

    service_type = changes.get("service_type", reminder.service_type)
    if service_type != reminder.service_type:
        _assert_unique_service_type(session, vehicle_id, service_type, exclude_id=reminder.id)

    interval_days = changes.get("interval_days", reminder.interval_days)
    interval_km = changes.get("interval_km", reminder.interval_km)
    due_on = changes.get("due_on", reminder.due_on)
    if interval_days is None and interval_km is None and due_on is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Set a due date, an interval, or both.",
        )

    revision = next_revision(session)
    for field, value in changes.items():
        setattr(reminder, field, value)
    reminder.revision = revision
    session.commit()
    session.refresh(reminder)
    return reminder


@router.delete(
    "/{vehicle_id}/maintenance-reminders/{reminder_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
)
def delete_reminder(
    vehicle_id: UUID,
    reminder_id: UUID,
    user: UserDependency,
    session: SessionDependency,
) -> Response:
    """Delete a reminder (a tombstone while sync needs it)."""
    require_write(get_vehicle_access(session, user, vehicle_id))
    reminder = _get_reminder(session, vehicle_id, reminder_id)
    revision = next_revision(session)
    reminder.deleted_at = utcnow()
    reminder.revision = revision
    session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
