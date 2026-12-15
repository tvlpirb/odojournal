"""SQLAlchemy models for domain resources."""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    PrimaryKeyConstraint,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    false,
    text,
    true,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def utcnow() -> datetime:
    """Return the current time as an aware UTC datetime."""
    return datetime.now(UTC)


class Base(DeclarativeBase):
    """Declarative base for all domain models."""


class User(Base):
    """An account, keyed by the identity provider's subject claim."""

    __tablename__ = "users"
    __table_args__ = (
        UniqueConstraint("provider_subject", name="uq_users_provider_subject"),
        UniqueConstraint("email", name="uq_users_email"),
        CheckConstraint(
            "notification_hour >= 0 AND notification_hour <= 23",
            name="ck_users_notification_hour",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    provider_subject: Mapped[str] = mapped_column(String(255), nullable=False)
    email: Mapped[str] = mapped_column(String(320), nullable=False)
    display_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    # Bumped whenever the set of vehicles this user can access changes, so a
    # syncing device knows to reset its cursor and prune its local scope.
    access_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    # Server-side attachment quota and the last successful pull/push time,
    # used by the admin user list (ADR 0025).
    attachment_quota_bytes: Mapped[int] = mapped_column(
        BigInteger,
        nullable=False,
        default=50 * 1024 * 1024,
        server_default=str(50 * 1024 * 1024),
    )
    last_sync_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Notification digest preferences (ADR 0031). Email is opt-in and only
    # sends when SMTP is configured.
    notification_timezone: Mapped[str] = mapped_column(
        String(64), nullable=False, default="UTC", server_default="UTC"
    )
    notification_hour: Mapped[int] = mapped_column(
        Integer, nullable=False, default=8, server_default="8"
    )
    notify_due: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=true()
    )
    notify_weekly: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=true()
    )
    email_notifications: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=false()
    )
    last_digest_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    last_weekly_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )


class RegistrationSettings(Base):
    """Singleton policy for whether new accounts may be created.

    A missing row means registration is enabled, so existing installs keep
    working and a fresh install can create its first admin (ADR 0026).
    """

    __tablename__ = "registration_settings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    registration_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=true()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )
    updated_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )


class InviteCode(Base):
    """A single-use code that allows one account while registration is closed."""

    __tablename__ = "invite_codes"
    __table_args__ = (
        UniqueConstraint("code", name="uq_invite_codes_code"),
        Index("ix_invite_codes_created_at", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    code: Mapped[str] = mapped_column(String(32), nullable=False)
    created_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    used_by_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class DeletedAccount(Base):
    """A provider subject whose OdoJournal account was deleted.

    The tombstone blocks an unexpired token from re-provisioning the account
    after Clerk reports the identity as deleted (ADR 0028).
    """

    __tablename__ = "deleted_accounts"

    provider_subject: Mapped[str] = mapped_column(String(255), primary_key=True)
    deleted_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )


class Vehicle(Base):
    """A vehicle owned by the single OdoJournal user.

    Future vehicle-owned tables must declare a foreign key to ``vehicles`` with
    ``ondelete="CASCADE"``; permanent vehicle deletion cascades (ADR 0004).
    """

    __tablename__ = "vehicles"
    __table_args__ = (
        CheckConstraint("year >= 1886", name="ck_vehicles_year_min"),
        CheckConstraint(
            "starting_odometer_km IS NULL OR starting_odometer_km >= 0",
            name="ck_vehicles_odometer_non_negative",
        ),
        Index("ix_vehicles_archived_at", "archived_at"),
        Index("ix_vehicles_updated_at", "updated_at"),
        Index("ix_vehicles_revision", "revision"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    # Nullable only for rows that predate accounts; the first account claims
    # them on sign-in (ADR 0012). New rows always set an owner.
    owner_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=True
    )
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    make: Mapped[str] = mapped_column(String(80), nullable=False)
    model: Mapped[str] = mapped_column(String(80), nullable=False)
    year: Mapped[int] = mapped_column(Integer, nullable=False)
    license_plate: Mapped[str | None] = mapped_column(String(32), nullable=True)
    starting_odometer_km: Mapped[float | None] = mapped_column(Float, nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Server-assigned, globally monotonic revision used by incremental sync.
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    # Soft-delete tombstone. Deleted vehicles are out of pull scope; child
    # tombstones are delivered so other devices can delete them.
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )

    @property
    def server_revision(self) -> int:
        """Revision under the name exposed by the API contract."""
        return self.revision


class FillUp(Base):
    """A fuel fill-up owned by a vehicle.

    Permanent vehicle deletion cascades here via the foreign key (ADR 0004).
    """

    __tablename__ = "fill_ups"
    __table_args__ = (
        CheckConstraint("odometer_km >= 0", name="ck_fill_ups_odometer_non_negative"),
        CheckConstraint("volume_l > 0", name="ck_fill_ups_volume_positive"),
        CheckConstraint("price_per_liter > 0", name="ck_fill_ups_price_positive"),
        Index(
            "ix_fill_ups_vehicle_filled_at_odometer",
            "vehicle_id",
            "filled_at",
            "odometer_km",
        ),
        Index("ix_fill_ups_vehicle_revision", "vehicle_id", "revision"),
        Index("ix_fill_ups_revision", "revision"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    vehicle_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("vehicles.id", ondelete="CASCADE"), nullable=False
    )
    filled_at: Mapped[datetime] = mapped_column(DateTime, nullable=False)
    odometer_km: Mapped[float] = mapped_column(Float, nullable=False)
    volume_l: Mapped[float] = mapped_column(Float, nullable=False)
    price_per_liter: Mapped[float] = mapped_column(Float, nullable=False)
    is_partial: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    station: Mapped[str | None] = mapped_column(String(80), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    # A fill-up that entered the log out of odometer order is kept for review
    # but excluded from statistics until corrected or discarded.
    quarantined_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    quarantine_reason: Mapped[str | None] = mapped_column(Text, nullable=True)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )

    @property
    def server_revision(self) -> int:
        """Revision under the name exposed by the API contract."""
        return self.revision


class PushSubscription(Base):
    """A browser Web Push subscription for one account/device."""

    __tablename__ = "push_subscriptions"
    __table_args__ = (
        UniqueConstraint("endpoint", name="uq_push_subscriptions_endpoint"),
        Index("ix_push_subscriptions_user", "user_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    endpoint: Mapped[str] = mapped_column(Text, nullable=False)
    p256dh: Mapped[str] = mapped_column(Text, nullable=False)
    auth: Mapped[str] = mapped_column(Text, nullable=False)
    user_agent: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )
    last_success_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    failure_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )


class VehicleMember(Base):
    """Grants a user access to a vehicle they do not own.

    The owner is implicit through ``Vehicle.owner_id``; members are ``editor``
    or ``viewer`` (ADR 0012).
    """

    __tablename__ = "vehicle_members"
    __table_args__ = (
        PrimaryKeyConstraint("vehicle_id", "user_id", name="pk_vehicle_members"),
        CheckConstraint(
            "role IN ('editor', 'viewer')",
            name="ck_vehicle_members_role",
        ),
    )

    vehicle_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("vehicles.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )


class MaintenanceRecord(Base):
    """A service performed on a vehicle.

    Permanent vehicle deletion cascades here via the foreign key (ADR 0004).
    """

    __tablename__ = "maintenance_records"
    __table_args__ = (
        CheckConstraint("odometer_km >= 0", name="ck_maintenance_odometer_non_negative"),
        CheckConstraint("cost IS NULL OR cost >= 0", name="ck_maintenance_cost_non_negative"),
        Index(
            "ix_maintenance_vehicle_performed",
            "vehicle_id",
            "performed_at",
        ),
        Index("ix_maintenance_vehicle_revision", "vehicle_id", "revision"),
        Index("ix_maintenance_revision", "revision"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    vehicle_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("vehicles.id", ondelete="CASCADE"), nullable=False
    )
    service_type: Mapped[str] = mapped_column(String(80), nullable=False)
    performed_at: Mapped[date] = mapped_column(Date, nullable=False)
    odometer_km: Mapped[float] = mapped_column(Float, nullable=False)
    cost: Mapped[float | None] = mapped_column(Float, nullable=True)
    vendor: Mapped[str | None] = mapped_column(String(80), nullable=True)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )
    items: Mapped[list[MaintenanceItem]] = relationship(
        cascade="all, delete-orphan",
        order_by="MaintenanceItem.created_at",
        lazy="selectin",
    )
    services: Mapped[list[MaintenanceRecordService]] = relationship(
        cascade="all, delete-orphan",
        order_by="MaintenanceRecordService.service_type",
        lazy="selectin",
    )

    @property
    def service_types(self) -> list[str]:
        """All service types done, with the primary type first."""
        return [
            self.service_type,
            *(
                service.service_type
                for service in self.services
                if service.service_type != self.service_type
            ),
        ]

    @property
    def server_revision(self) -> int:
        """Revision under the name exposed by the API contract."""
        return self.revision


class MaintenanceRecordService(Base):
    """A service type completed by a maintenance record.

    A record's ``service_type`` stays the primary/display type; this table
    records every type the job covered so reminders and histories can match
    any of them.
    """

    __tablename__ = "maintenance_record_services"
    __table_args__ = (Index("ix_maintenance_record_services_type", "service_type"),)

    record_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("maintenance_records.id", ondelete="CASCADE"), primary_key=True
    )
    service_type: Mapped[str] = mapped_column(String(80), primary_key=True)


class MaintenanceItem(Base):
    """An optional line item on a maintenance record."""

    __tablename__ = "maintenance_items"
    __table_args__ = (
        CheckConstraint("cost >= 0", name="ck_maintenance_item_cost_non_negative"),
        Index("ix_maintenance_items_record", "record_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    record_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("maintenance_records.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    cost: Mapped[float] = mapped_column(Float, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )


class MaintenanceReminder(Base):
    """Configuration for a recurring maintenance reminder.

    Due state is derived from the latest matching service record, falling back
    to the baseline stored here (ADR 0013).
    """

    __tablename__ = "maintenance_reminders"
    __table_args__ = (
        CheckConstraint(
            "interval_days IS NULL OR interval_days > 0",
            name="ck_maintenance_reminder_days_positive",
        ),
        CheckConstraint(
            "interval_km IS NULL OR interval_km > 0",
            name="ck_maintenance_reminder_km_positive",
        ),
        CheckConstraint(
            "interval_days IS NOT NULL OR interval_km IS NOT NULL OR due_on IS NOT NULL",
            name="ck_maintenance_reminder_has_trigger",
        ),
        CheckConstraint(
            "baseline_odometer_km IS NULL OR baseline_odometer_km >= 0",
            name="ck_maintenance_reminder_baseline_odometer",
        ),
        Index(
            "uq_maintenance_reminder_service_active",
            "vehicle_id",
            "service_type",
            unique=True,
            sqlite_where=text("deleted_at IS NULL"),
            postgresql_where=text("deleted_at IS NULL"),
        ),
        Index("ix_maintenance_reminders_vehicle", "vehicle_id"),
        Index("ix_maintenance_reminders_vehicle_revision", "vehicle_id", "revision"),
        Index("ix_maintenance_reminders_revision", "revision"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    vehicle_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("vehicles.id", ondelete="CASCADE"), nullable=False
    )
    service_type: Mapped[str] = mapped_column(String(80), nullable=False)
    interval_days: Mapped[int | None] = mapped_column(Integer, nullable=True)
    interval_km: Mapped[float | None] = mapped_column(Float, nullable=True)
    due_on: Mapped[date | None] = mapped_column(Date, nullable=True)
    baseline_at: Mapped[date] = mapped_column(Date, nullable=False)
    baseline_odometer_km: Mapped[float | None] = mapped_column(Float, nullable=True)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )

    @property
    def server_revision(self) -> int:
        """Revision under the name exposed by the API contract."""
        return self.revision


class SyncCounter(Base):
    """Single-row globally monotonic revision counter."""

    __tablename__ = "sync_counter"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    value: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class SyncOperation(Base):
    """A processed push operation, retained for idempotent replay."""

    __tablename__ = "sync_operations"
    __table_args__ = (
        UniqueConstraint("user_id", "operation_id", name="uq_sync_operations_user_op"),
        Index("ix_sync_operations_user_created", "user_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    operation_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    result: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )


class SyncConflict(Base):
    """A same-record conflict awaiting review, or a resolved one held briefly."""

    __tablename__ = "sync_conflicts"
    __table_args__ = (
        Index("ix_sync_conflicts_user_resolved", "user_id", "resolved_at"),
        Index("ix_sync_conflicts_entity", "entity", "entity_id"),
        Index(
            "uq_sync_conflicts_open",
            "user_id",
            "entity",
            "entity_id",
            unique=True,
            sqlite_where=text("status = 'open'"),
            postgresql_where=text("status = 'open'"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    entity: Mapped[str] = mapped_column(String(16), nullable=False)
    entity_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    vehicle_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, nullable=True)
    action: Mapped[str] = mapped_column(String(16), nullable=False)
    base_revision: Mapped[int | None] = mapped_column(Integer, nullable=True)
    server_revision: Mapped[int | None] = mapped_column(Integer, nullable=True)
    server_deleted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    incoming_deleted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    server_payload: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    incoming_payload: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    status: Mapped[str] = mapped_column(String(8), nullable=False, default="open")
    resolution: Mapped[str | None] = mapped_column(String(8), nullable=True)
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )


class Attachment(Base):
    """A server-stored file attached to a vehicle, fill-up, or service.

    Metadata lives in SQLite; bytes are content-addressed on disk by SHA-256
    (ADR 0025). The revision/tombstone columns let attachments join the sync
    change feed in the client-queue phase.
    """

    __tablename__ = "attachments"
    __table_args__ = (
        CheckConstraint("size_bytes >= 0", name="ck_attachments_size_non_negative"),
        CheckConstraint(
            "entity_type IN ('vehicle', 'fill_up', 'maintenance')",
            name="ck_attachments_entity_type",
        ),
        CheckConstraint(
            "kind IN ('receipt', 'invoice', 'document', 'photo')",
            name="ck_attachments_kind",
        ),
        Index("ix_attachments_owner_id", "owner_id"),
        Index("ix_attachments_vehicle_id", "vehicle_id"),
        Index("ix_attachments_entity", "entity_type", "entity_id"),
        Index("ix_attachments_sha256", "sha256"),
        Index("ix_attachments_revision", "revision"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    owner_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    vehicle_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("vehicles.id", ondelete="CASCADE"), nullable=False
    )
    entity_type: Mapped[str] = mapped_column(String(16), nullable=False)
    entity_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    mime_type: Mapped[str] = mapped_column(String(100), nullable=False)
    size_bytes: Mapped[int] = mapped_column(BigInteger, nullable=False)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    width: Mapped[int | None] = mapped_column(Integer, nullable=True)
    height: Mapped[int | None] = mapped_column(Integer, nullable=True)
    caption: Mapped[str | None] = mapped_column(String(200), nullable=True)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )

    @property
    def server_revision(self) -> int:
        """Revision under the name exposed by the API contract."""
        return self.revision


class AnalyticsInstall(Base):
    """One browser install sending coarse product analytics.

    The install id is generated by the client and is not tied to a person.
    Account installs also carry the local user id while signed in; local
    workspace installs stay anonymous (ADR 0033).
    """

    __tablename__ = "analytics_installs"
    __table_args__ = (
        CheckConstraint(
            "workspace IN ('local', 'account')",
            name="ck_analytics_installs_workspace",
        ),
        CheckConstraint(
            "vehicle_count >= 0",
            name="ck_analytics_installs_vehicle_count_non_negative",
        ),
        CheckConstraint(
            "odometer_km >= 0",
            name="ck_analytics_installs_odometer_non_negative",
        ),
        Index("ix_analytics_installs_workspace", "workspace"),
    )

    install_id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True)
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    workspace: Mapped[str] = mapped_column(String(16), nullable=False)
    # Latest local-workspace snapshot; account workspaces are counted from
    # server-side vehicles instead so multiple devices are not double-counted.
    vehicle_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    odometer_km: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    first_seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
    last_seen_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )


class AnalyticsDaily(Base):
    """Per-install daily usage rollup for product analytics."""

    __tablename__ = "analytics_daily"
    __table_args__ = (
        CheckConstraint(
            "workspace IN ('local', 'account')",
            name="ck_analytics_daily_workspace",
        ),
        CheckConstraint("opens >= 0", name="ck_analytics_daily_opens_non_negative"),
        CheckConstraint(
            "active_seconds >= 0",
            name="ck_analytics_daily_seconds_non_negative",
        ),
        Index("ix_analytics_daily_day", "day"),
    )

    install_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("analytics_installs.install_id", ondelete="CASCADE"),
        primary_key=True,
    )
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    workspace: Mapped[str] = mapped_column(String(16), nullable=False)
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    opens: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    active_seconds: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow, onupdate=utcnow
    )


class AnalyticsBatch(Base):
    """Processed analytics batch ids retained briefly for idempotent retries."""

    __tablename__ = "analytics_batches"
    __table_args__ = (Index("ix_analytics_batches_received_at", "received_at"),)

    batch_id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True)
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utcnow
    )
