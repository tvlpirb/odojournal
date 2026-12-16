"""Administrator endpoints: syncing accounts and attachment quotas (ADR 0025)."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, aliased

from app.auth import get_current_user
from app.config import Settings, get_settings
from app.db import get_session
from app.models import (
    AnalyticsDaily,
    AnalyticsInstall,
    Attachment,
    FillUp,
    InviteCode,
    MaintenanceRecord,
    User,
    Vehicle,
    utcnow,
)
from app.registration import (
    generate_invite_code,
    invite_status,
    registration_enabled,
    set_registration_enabled,
)
from app.schemas import (
    AdminAnalyticsDay,
    AdminAnalyticsRead,
    AdminAnalyticsTotals,
    AdminInviteRead,
    AdminRegistrationRead,
    AdminRegistrationState,
    AdminRegistrationUpdate,
    AdminUserList,
    AdminUserRead,
    AdminUserUpdate,
)

router = APIRouter(prefix="/api/v1/admin", tags=["admin"])

SessionDependency = Annotated[Session, Depends(get_session)]
SettingsDependency = Annotated[Settings, Depends(get_settings)]
UserDependency = Annotated[User, Depends(get_current_user)]


def require_admin(user: UserDependency, settings: SettingsDependency) -> User:
    """Allow only emails on the configured admin allowlist."""
    if not settings.is_admin_identity(user.email, user.provider_subject):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator access required.",
        )
    return user


AdminDependency = Annotated[User, Depends(require_admin)]


def _vehicle_counts(session: Session) -> dict[UUID, int]:
    rows = session.execute(
        select(Vehicle.owner_id, func.count())
        .where(Vehicle.deleted_at.is_(None), Vehicle.owner_id.is_not(None))
        .group_by(Vehicle.owner_id)
    ).all()
    return {owner_id: count for owner_id, count in rows if owner_id is not None}


def _attachment_totals(session: Session) -> dict[UUID, tuple[int, int]]:
    rows = session.execute(
        select(
            Attachment.owner_id,
            func.count(),
            func.coalesce(func.sum(Attachment.size_bytes), 0),
        )
        .where(Attachment.deleted_at.is_(None))
        .group_by(Attachment.owner_id)
    ).all()
    return {owner_id: (count, int(usage)) for owner_id, count, usage in rows}


def _read_user(
    user: User,
    *,
    settings: Settings,
    vehicles: dict[UUID, int],
    attachments: dict[UUID, tuple[int, int]],
) -> AdminUserRead:
    count, usage = attachments.get(user.id, (0, 0))
    return AdminUserRead(
        id=user.id,
        email=user.email,
        display_name=user.display_name,
        created_at=user.created_at,
        last_sync_at=user.last_sync_at,
        access_version=user.access_version,
        vehicle_count=vehicles.get(user.id, 0),
        attachment_count=count,
        attachment_usage_bytes=usage,
        attachment_quota_bytes=user.attachment_quota_bytes,
        is_admin=settings.is_admin_identity(user.email, user.provider_subject),
    )


def _read_invite(
    invite: InviteCode,
    created_by_email: str | None,
    used_by_email: str | None,
) -> AdminInviteRead:
    return AdminInviteRead(
        id=invite.id,
        code=invite.code,
        status=invite_status(invite),
        created_at=invite.created_at,
        created_by_email=created_by_email,
        used_at=invite.used_at,
        used_by_email=used_by_email,
    )


def _registration_read(session: Session) -> AdminRegistrationRead:
    creator = aliased(User)
    consumer = aliased(User)
    rows = session.execute(
        select(InviteCode, creator.email, consumer.email)
        .outerjoin(creator, InviteCode.created_by_id == creator.id)
        .outerjoin(consumer, InviteCode.used_by_id == consumer.id)
        .order_by(InviteCode.created_at.desc())
    ).all()
    return AdminRegistrationRead(
        registration_enabled=registration_enabled(session),
        invites=[
            _read_invite(invite, creator_email, consumer_email)
            for invite, creator_email, consumer_email in rows
        ],
    )


@router.get("/registration", response_model=AdminRegistrationRead)
def read_registration(
    admin: AdminDependency,
    session: SessionDependency,
) -> AdminRegistrationRead:
    """Return the registration policy and every invite code."""
    del admin
    return _registration_read(session)


@router.patch("/registration", response_model=AdminRegistrationState)
def update_registration(
    payload: AdminRegistrationUpdate,
    admin: AdminDependency,
    session: SessionDependency,
) -> AdminRegistrationState:
    """Open or close new-account registration."""
    set_registration_enabled(
        session,
        enabled=payload.registration_enabled,
        admin_id=admin.id,
    )
    session.commit()
    return AdminRegistrationState(registration_enabled=payload.registration_enabled)


@router.post(
    "/invites",
    response_model=AdminInviteRead,
    status_code=status.HTTP_201_CREATED,
)
def create_invite(
    admin: AdminDependency,
    session: SessionDependency,
) -> AdminInviteRead:
    """Generate a single-use registration code."""
    invite = InviteCode(code=generate_invite_code(session), created_by_id=admin.id)
    session.add(invite)
    session.commit()
    session.refresh(invite)
    return _read_invite(invite, admin.email, None)


@router.delete(
    "/invites/{invite_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
)
def revoke_invite(
    invite_id: UUID,
    admin: AdminDependency,
    session: SessionDependency,
) -> Response:
    """Revoke an unused invite code; used codes are historical."""
    del admin
    invite = session.get(InviteCode, invite_id)
    if invite is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invite not found")
    if invite.used_at is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Used invite codes cannot be revoked.",
        )
    if invite.revoked_at is None:
        invite.revoked_at = utcnow()
        session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/users", response_model=AdminUserList)
def list_users(
    admin: AdminDependency,
    session: SessionDependency,
    settings: SettingsDependency,
) -> AdminUserList:
    """List accounts with their sync activity, storage usage, and quota."""
    del admin  # authentication and authorization only
    users = list(session.scalars(select(User).order_by(User.created_at, User.email)))
    vehicles = _vehicle_counts(session)
    attachments = _attachment_totals(session)
    return AdminUserList(
        items=[
            _read_user(
                user,
                settings=settings,
                vehicles=vehicles,
                attachments=attachments,
            )
            for user in users
        ]
    )


@router.patch("/users/{user_id}", response_model=AdminUserRead)
def update_user_quota(
    user_id: UUID,
    payload: AdminUserUpdate,
    admin: AdminDependency,
    session: SessionDependency,
    settings: SettingsDependency,
) -> AdminUserRead:
    """Change one account's attachment quota."""
    del admin
    user = session.get(User, user_id)
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Account not found")
    user.attachment_quota_bytes = payload.attachment_quota_bytes
    session.commit()
    session.refresh(user)
    vehicles = _vehicle_counts(session)
    attachments = _attachment_totals(session)
    return _read_user(
        user,
        settings=settings,
        vehicles=vehicles,
        attachments=attachments,
    )


def _server_inventory(session: Session) -> tuple[int, float]:
    """Count live vehicles and sum their highest recorded odometer (km)."""
    vehicles = list(session.scalars(select(Vehicle).where(Vehicle.deleted_at.is_(None))))
    fill_max = {
        vehicle_id: float(value or 0.0)
        for vehicle_id, value in session.execute(
            select(FillUp.vehicle_id, func.max(FillUp.odometer_km))
            .where(
                FillUp.deleted_at.is_(None),
                FillUp.quarantined_at.is_(None),
            )
            .group_by(FillUp.vehicle_id)
        )
    }
    maintenance_max = {
        vehicle_id: float(value or 0.0)
        for vehicle_id, value in session.execute(
            select(MaintenanceRecord.vehicle_id, func.max(MaintenanceRecord.odometer_km))
            .where(MaintenanceRecord.deleted_at.is_(None))
            .group_by(MaintenanceRecord.vehicle_id)
        )
    }
    odometer = sum(
        max(
            vehicle.starting_odometer_km or 0.0,
            fill_max.get(vehicle.id, 0.0),
            maintenance_max.get(vehicle.id, 0.0),
        )
        for vehicle in vehicles
    )
    return len(vehicles), odometer


def _identity_key(
    row: AnalyticsDaily,
    install_users: dict[UUID, UUID | None],
    row_users: dict[UUID, UUID],
) -> tuple[str, UUID]:
    """One stable identity per account, or per unsigned-in browser install.

    Signed-in rows use the account id so multiple devices/browsers collapse to
    one user. Rows without a token use the install's linked account when known
    (including earlier sign-in-screen or local rows on the same browser), and
    otherwise the install id. One browser install therefore always counts once.
    """
    if row.user_id is not None:
        return ("user", row.user_id)
    linked = install_users.get(row.install_id) or row_users.get(row.install_id)
    if linked is not None:
        return ("user", linked)
    return ("install", row.install_id)


@router.get("/analytics", response_model=AdminAnalyticsRead)
def read_analytics(
    admin: AdminDependency,
    session: SessionDependency,
    days: int = Query(default=30, ge=1, le=365),
) -> AdminAnalyticsRead:
    """Return aggregate product analytics for the administrator dashboard."""
    del admin
    range_days = days
    today = datetime.now(UTC).date()
    start_day = today - timedelta(days=range_days - 1)

    total_opens, total_seconds = session.execute(
        select(
            func.coalesce(func.sum(AnalyticsDaily.opens), 0),
            func.coalesce(func.sum(AnalyticsDaily.active_seconds), 0),
        )
    ).one()

    daily_totals = session.execute(
        select(
            AnalyticsDaily.day,
            func.coalesce(func.sum(AnalyticsDaily.opens), 0),
            func.coalesce(func.sum(AnalyticsDaily.active_seconds), 0),
        )
        .where(AnalyticsDaily.day >= start_day)
        .group_by(AnalyticsDaily.day)
    ).all()
    install_users = {
        install_id: user_id
        for install_id, user_id in session.execute(
            select(AnalyticsDaily.install_id, AnalyticsInstall.user_id)
            .join(
                AnalyticsInstall,
                AnalyticsInstall.install_id == AnalyticsDaily.install_id,
            )
            .where(
                AnalyticsDaily.day >= start_day,
                AnalyticsInstall.user_id.is_not(None),
            )
            .distinct()
        ).all()
    }
    row_users = {
        install_id: user_id
        for install_id, user_id in session.execute(
            select(AnalyticsDaily.install_id, AnalyticsDaily.user_id)
            .where(
                AnalyticsDaily.day >= start_day,
                AnalyticsDaily.user_id.is_not(None),
            )
            .distinct()
        ).all()
    }
    per_day: dict[date, dict[str, object]] = {
        day: {
            "opens": int(opens or 0),
            "active_seconds": int(seconds or 0),
            "identities": set(),
        }
        for day, opens, seconds in daily_totals
    }
    active_identities: set[tuple[str, UUID]] = set()
    active_rows = session.execute(
        select(
            AnalyticsDaily.day,
            AnalyticsDaily.install_id,
            AnalyticsDaily.user_id,
        )
        .where(
            AnalyticsDaily.day >= start_day,
            or_(AnalyticsDaily.opens > 0, AnalyticsDaily.active_seconds > 0),
        )
        .distinct()
    ).yield_per(1000)
    for day, install_id, row_user_id in active_rows:
        if row_user_id is not None:
            identity = ("user", row_user_id)
        else:
            linked = install_users.get(install_id) or row_users.get(install_id)
            identity = ("user", linked) if linked is not None else ("install", install_id)
        entry = per_day.setdefault(
            day,
            {"opens": 0, "active_seconds": 0, "identities": set()},
        )
        identities = entry["identities"]
        if isinstance(identities, set):
            identities.add(identity)
        active_identities.add(identity)

    daily: list[AdminAnalyticsDay] = []
    for offset in range(range_days):
        day = start_day + timedelta(days=offset)
        entry = per_day.get(day)
        identities = entry["identities"] if entry else set()
        daily.append(
            AdminAnalyticsDay(
                date=day,
                opens=int(entry["opens"]) if entry else 0,
                active_seconds=int(entry["active_seconds"]) if entry else 0,
                active_users=len(identities) if isinstance(identities, set) else 0,
            )
        )

    server_cars, server_odometer = _server_inventory(session)
    local_cars, local_odometer = session.execute(
        select(
            func.coalesce(func.sum(AnalyticsInstall.vehicle_count), 0),
            func.coalesce(func.sum(AnalyticsInstall.odometer_km), 0),
        ).where(AnalyticsInstall.workspace == "local")
    ).one()

    return AdminAnalyticsRead(
        range_days=range_days,
        generated_at=utcnow(),
        totals=AdminAnalyticsTotals(
            opens=int(total_opens),
            active_seconds=int(total_seconds),
            active_users=len(active_identities),
            cars=server_cars + int(local_cars),
            odometer_km=round(server_odometer + float(local_odometer), 1),
        ),
        daily=daily,
    )
