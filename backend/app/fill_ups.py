"""Fill-up endpoints nested under vehicles."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.access import get_vehicle_access, require_write
from app.auth import get_current_user
from app.db import get_session
from app.models import FillUp, User, utcnow
from app.revisions import next_revision
from app.schemas import FillUpCreate, FillUpList, FillUpRead, FillUpUpdate

router = APIRouter(prefix="/api/v1/vehicles", tags=["fill-ups"])

SessionDependency = Annotated[Session, Depends(get_session)]
UserDependency = Annotated[User, Depends(get_current_user)]


def _get_fill_up(session: Session, vehicle_id: UUID, fill_up_id: UUID) -> FillUp:
    """Return a live fill-up scoped to ``vehicle_id`` or raise a 404."""
    fill_up = session.get(FillUp, fill_up_id)
    if fill_up is None or fill_up.vehicle_id != vehicle_id or fill_up.deleted_at is not None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Fill-up not found")
    return fill_up


def _live_fill_ups(session: Session, vehicle_id: UUID) -> list[FillUp]:
    """All non-deleted entries, including quarantined ones, in log order."""
    return list(
        session.scalars(
            select(FillUp)
            .where(FillUp.vehicle_id == vehicle_id, FillUp.deleted_at.is_(None))
            .order_by(FillUp.filled_at, FillUp.odometer_km)
        )
    )


def _sequence_violation(fill_ups: list[FillUp]) -> str | None:
    """Return why the ordered log is invalid, or ``None`` when it is fine."""
    previous: FillUp | None = None
    for entry in fill_ups:
        if previous is not None:
            if (entry.filled_at, entry.odometer_km) == (
                previous.filled_at,
                previous.odometer_km,
            ):
                return "A fill-up with this date and odometer already exists."
            if entry.odometer_km <= previous.odometer_km:
                return "Odometer must be greater than the previous fill-up's odometer."
        previous = entry
    return None


def _assert_odometer_ordering(
    session: Session,
    vehicle_id: UUID,
    *,
    exclude_id: UUID | None,
    filled_at: datetime,
    odometer_km: float,
) -> None:
    """Reject an odometer that breaks the vehicle's time/odometer ordering."""
    entries = [entry for entry in _live_fill_ups(session, vehicle_id) if entry.id != exclude_id]

    predecessor = None
    successor = None
    for entry in entries:
        key = (entry.filled_at, entry.odometer_km)
        if key == (filled_at, odometer_km):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A fill-up with this date and odometer already exists.",
            )
        if key < (filled_at, odometer_km):
            predecessor = entry
        else:
            successor = entry
            break

    if predecessor is not None and odometer_km <= predecessor.odometer_km:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Odometer must be greater than the previous fill-up's odometer.",
        )
    if successor is not None and odometer_km >= successor.odometer_km:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Odometer must be less than the next fill-up's odometer.",
        )


def _set_quarantine(fill_up: FillUp, reason: str | None) -> None:
    """Mark or clear the out-of-order review state."""
    if reason is None:
        fill_up.quarantined_at = None
        fill_up.quarantine_reason = None
    else:
        fill_up.quarantined_at = utcnow()
        fill_up.quarantine_reason = reason


@router.get("/{vehicle_id}/fill-ups", response_model=FillUpList)
def list_fill_ups(
    vehicle_id: UUID,
    user: UserDependency,
    session: SessionDependency,
    include_quarantined: Annotated[bool, Query()] = False,
) -> FillUpList:
    """List a vehicle's fill-ups, newest first.

    Quarantined entries are excluded by default so totals, charts, and logs
    stay stable; the review and edit screens ask for them explicitly.
    """
    get_vehicle_access(session, user, vehicle_id)
    statement = select(FillUp).where(FillUp.vehicle_id == vehicle_id, FillUp.deleted_at.is_(None))
    if not include_quarantined:
        statement = statement.where(FillUp.quarantined_at.is_(None))
    statement = statement.order_by(FillUp.filled_at.desc(), FillUp.odometer_km.desc())
    return FillUpList(items=list(session.scalars(statement)))


@router.post(
    "/{vehicle_id}/fill-ups",
    response_model=FillUpRead,
    status_code=status.HTTP_201_CREATED,
)
def create_fill_up(
    vehicle_id: UUID,
    payload: FillUpCreate,
    user: UserDependency,
    session: SessionDependency,
) -> FillUp:
    """Create a fill-up, returning the existing one when its id is supplied."""
    require_write(get_vehicle_access(session, user, vehicle_id))
    data = payload.model_dump()
    fill_up_id = data.pop("id", None)
    if fill_up_id is not None:
        existing = session.get(FillUp, fill_up_id)
        if existing is not None:
            if existing.vehicle_id != vehicle_id:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND, detail="Fill-up not found"
                )
            if existing.deleted_at is None:
                return existing
            # A create replayed after its response was lost resurrects the
            # tombstone with the submitted payload.
            _assert_odometer_ordering(
                session,
                vehicle_id,
                exclude_id=fill_up_id,
                filled_at=payload.filled_at,
                odometer_km=payload.odometer_km,
            )
            revision = next_revision(session)
            for field, value in data.items():
                setattr(existing, field, value)
            existing.deleted_at = None
            existing.revision = revision
            _set_quarantine(existing, None)
            session.commit()
            session.refresh(existing)
            return existing
    _assert_odometer_ordering(
        session,
        vehicle_id,
        exclude_id=None,
        filled_at=payload.filled_at,
        odometer_km=payload.odometer_km,
    )
    revision = next_revision(session)
    fill_up = FillUp(vehicle_id=vehicle_id, revision=revision, **data)
    if fill_up_id is not None:
        fill_up.id = fill_up_id
    session.add(fill_up)
    session.commit()
    session.refresh(fill_up)
    return fill_up


@router.patch("/{vehicle_id}/fill-ups/{fill_up_id}", response_model=FillUpRead)
def update_fill_up(
    vehicle_id: UUID,
    fill_up_id: UUID,
    payload: FillUpUpdate,
    user: UserDependency,
    session: SessionDependency,
) -> FillUp:
    """Apply a partial update to a fill-up.

    A quarantined entry can be edited even while it is still out of order; the
    whole sequence is revalidated and the flag clears once it fits. Normal
    entries keep the existing 409 behaviour.
    """
    require_write(get_vehicle_access(session, user, vehicle_id))
    fill_up = _get_fill_up(session, vehicle_id, fill_up_id)

    changes = payload.model_dump(exclude_unset=True)
    filled_at: datetime = changes.get("filled_at", fill_up.filled_at)
    odometer_km: float = changes.get("odometer_km", fill_up.odometer_km)
    was_quarantined = fill_up.quarantined_at is not None
    if not was_quarantined:
        _assert_odometer_ordering(
            session,
            vehicle_id,
            exclude_id=fill_up.id,
            filled_at=filled_at,
            odometer_km=odometer_km,
        )

    revision = next_revision(session)
    for field, value in changes.items():
        setattr(fill_up, field, value)
    if was_quarantined:
        # Autoflush is off; write the changes before re-reading the ordered log.
        session.flush()
        _set_quarantine(fill_up, _sequence_violation(_live_fill_ups(session, vehicle_id)))
    fill_up.revision = revision
    session.commit()
    session.refresh(fill_up)
    return fill_up


@router.delete(
    "/{vehicle_id}/fill-ups/{fill_up_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
)
def delete_fill_up(
    vehicle_id: UUID,
    fill_up_id: UUID,
    user: UserDependency,
    session: SessionDependency,
) -> Response:
    """Delete a fill-up (a tombstone while sync needs it)."""
    require_write(get_vehicle_access(session, user, vehicle_id))
    fill_up = _get_fill_up(session, vehicle_id, fill_up_id)
    revision = next_revision(session)
    fill_up.deleted_at = utcnow()
    fill_up.revision = revision
    session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
