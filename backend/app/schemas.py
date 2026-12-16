"""Pydantic request and response schemas for the API."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from datetime import date as date_type
from enum import StrEnum
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    field_serializer,
    field_validator,
    model_validator,
)

MIN_VEHICLE_YEAR = 1886
MAX_INTERVAL_DAYS = 36_500
MAX_INTERVAL_KM = 10_000_000.0
MAX_MAINTENANCE_ITEMS = 100
ANALYTICS_EVENT_MAX_AGE_DAYS = 30


def _future_date_limit() -> date_type:
    """Allow a day of slack so a client timezone ahead of UTC is not rejected."""
    return (datetime.now(UTC) + timedelta(days=1)).date()


def _future_datetime_limit() -> datetime:
    """Allow any client timezone offset (up to UTC+14)."""
    return datetime.now(UTC).replace(tzinfo=None) + timedelta(hours=14)


def _as_utc_naive(value: datetime) -> datetime:
    """Normalize an aware instant to naive UTC for storage and comparison."""
    if value.tzinfo is None:
        return value
    return value.astimezone(UTC).replace(tzinfo=None)


def max_vehicle_year() -> int:
    """Return the latest acceptable model year (current year plus one)."""
    return datetime.now(UTC).year + 1


class VehicleStatusFilter(StrEnum):
    """Archive-state filter for the vehicle list."""

    active = "active"
    archived = "archived"
    all = "all"


class VehicleBase(BaseModel):
    """Fields shared by vehicle requests and responses."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=80)
    make: str = Field(min_length=1, max_length=80)
    model: str = Field(min_length=1, max_length=80)
    year: int = Field(ge=MIN_VEHICLE_YEAR)
    license_plate: str | None = Field(default=None, max_length=32)
    starting_odometer_km: float | None = Field(default=None, ge=0)
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("year")
    @classmethod
    def _year_not_in_future(cls, value: int) -> int:
        maximum = max_vehicle_year()
        if value > maximum:
            raise ValueError(f"year must be between {MIN_VEHICLE_YEAR} and {maximum}")
        return value

    @field_validator("license_plate", "notes")
    @classmethod
    def _blank_strings_to_none(cls, value: str | None) -> str | None:
        return value or None


class VehicleCreate(VehicleBase):
    """Request body for creating a vehicle."""

    id: UUID | None = Field(default=None)


class VehicleUpdate(BaseModel):
    """Request body for a partial vehicle update."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: str | None = Field(default=None, min_length=1, max_length=80)
    make: str | None = Field(default=None, min_length=1, max_length=80)
    model: str | None = Field(default=None, min_length=1, max_length=80)
    year: int | None = Field(default=None, ge=MIN_VEHICLE_YEAR)
    license_plate: str | None = Field(default=None, max_length=32)
    starting_odometer_km: float | None = Field(default=None, ge=0)
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("year")
    @classmethod
    def _year_not_in_future(cls, value: int | None) -> int | None:
        if value is None:
            return None
        maximum = max_vehicle_year()
        if value > maximum:
            raise ValueError(f"year must be between {MIN_VEHICLE_YEAR} and {maximum}")
        return value

    @field_validator("license_plate", "notes")
    @classmethod
    def _blank_strings_to_none(cls, value: str | None) -> str | None:
        return value or None

    @model_validator(mode="after")
    def _required_fields_cannot_be_null(self) -> VehicleUpdate:
        for field in ("name", "make", "model", "year"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null")
        return self


class VehicleRead(VehicleBase):
    """Vehicle representation returned by the API."""

    model_config = ConfigDict(extra="forbid", from_attributes=True, str_strip_whitespace=True)

    id: UUID
    archived_at: datetime | None
    created_at: datetime
    updated_at: datetime
    server_revision: int

    @field_serializer("archived_at", "created_at", "updated_at")
    def _serialize_utc(self, value: datetime | None) -> str | None:
        """Serialize timestamps as RFC 3339 UTC strings, even from SQLite."""
        if value is None:
            return None
        if value.tzinfo is None:
            value = value.replace(tzinfo=UTC)
        return value.isoformat()


class VehicleList(BaseModel):
    """Envelope for a vehicle list response."""

    items: list[VehicleRead]


class FillUpBase(BaseModel):
    """Fields shared by fill-up requests and responses."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    filled_at: datetime
    odometer_km: float = Field(ge=0)
    volume_l: float = Field(gt=0)
    price_per_liter: float = Field(gt=0)
    is_partial: bool = False
    station: str | None = Field(default=None, max_length=80)
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("filled_at")
    @classmethod
    def _filled_at_not_in_future(cls, value: datetime) -> datetime:
        normalized = _as_utc_naive(value)
        if normalized > _future_datetime_limit():
            raise ValueError("filled_at cannot be in the future")
        return normalized

    @field_validator("station", "notes")
    @classmethod
    def _blank_strings_to_none(cls, value: str | None) -> str | None:
        return value or None


class FillUpCreate(FillUpBase):
    """Request body for creating a fill-up."""

    id: UUID | None = Field(default=None)


class FillUpUpdate(BaseModel):
    """Request body for a partial fill-up update."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    filled_at: datetime | None = None
    odometer_km: float | None = Field(default=None, ge=0)
    volume_l: float | None = Field(default=None, gt=0)
    price_per_liter: float | None = Field(default=None, gt=0)
    is_partial: bool | None = None
    station: str | None = Field(default=None, max_length=80)
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("filled_at")
    @classmethod
    def _filled_at_not_in_future(cls, value: datetime | None) -> datetime | None:
        if value is None:
            return None
        normalized = _as_utc_naive(value)
        if normalized > _future_datetime_limit():
            raise ValueError("filled_at cannot be in the future")
        return normalized

    @field_validator("station", "notes")
    @classmethod
    def _blank_strings_to_none(cls, value: str | None) -> str | None:
        return value or None

    @model_validator(mode="after")
    def _required_fields_cannot_be_null(self) -> FillUpUpdate:
        for field in (
            "filled_at",
            "odometer_km",
            "volume_l",
            "price_per_liter",
            "is_partial",
        ):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null")
        return self


class FillUpRead(FillUpBase):
    """Fill-up representation returned by the API."""

    model_config = ConfigDict(extra="forbid", from_attributes=True, str_strip_whitespace=True)

    id: UUID
    vehicle_id: UUID
    created_at: datetime
    updated_at: datetime
    server_revision: int
    quarantined_at: datetime | None
    quarantine_reason: str | None

    @field_serializer("created_at", "updated_at", "quarantined_at")
    def _serialize_utc(self, value: datetime | None) -> str | None:
        """Serialize timestamps as RFC 3339 UTC strings, even from SQLite."""
        if value is None:
            return None
        if value.tzinfo is None:
            value = value.replace(tzinfo=UTC)
        return value.isoformat()


class FillUpList(BaseModel):
    """Envelope for a fill-up list response."""

    items: list[FillUpRead]


class WebhookAck(BaseModel):
    """Acknowledgement for a verified provider webhook."""

    status: str = "ok"


class CurrentUser(BaseModel):
    """The signed-in account returned by ``GET /api/v1/me``."""

    model_config = ConfigDict(extra="forbid", from_attributes=True)

    id: UUID
    email: str
    display_name: str | None
    is_admin: bool = False
    attachment_quota_bytes: int = 50 * 1024 * 1024
    last_sync_at: datetime | None = None


class InviteStatus(StrEnum):
    """Lifecycle state of a single-use registration invite."""

    active = "active"
    used = "used"
    revoked = "revoked"


class AdminInviteRead(BaseModel):
    """One registration invite as shown to administrators."""

    model_config = ConfigDict(extra="forbid")

    id: UUID
    code: str
    status: InviteStatus
    created_at: datetime
    created_by_email: str | None
    used_at: datetime | None
    used_by_email: str | None


class AdminRegistrationState(BaseModel):
    """The registration policy toggle."""

    registration_enabled: bool


class AdminRegistrationRead(AdminRegistrationState):
    """Registration policy plus every invite code."""

    invites: list[AdminInviteRead]


class AdminRegistrationUpdate(BaseModel):
    """Request body for changing the registration policy."""

    model_config = ConfigDict(extra="forbid")

    registration_enabled: bool


class AdminUserRead(BaseModel):
    """One account in the administrator's user list."""

    model_config = ConfigDict(extra="forbid")

    id: UUID
    email: str
    display_name: str | None
    created_at: datetime
    last_sync_at: datetime | None
    access_version: int
    vehicle_count: int
    attachment_count: int
    attachment_usage_bytes: int
    attachment_quota_bytes: int
    is_admin: bool


class AdminUserList(BaseModel):
    """Envelope for the admin user list."""

    items: list[AdminUserRead]


class AdminUserUpdate(BaseModel):
    """Fields an administrator may change on an account."""

    model_config = ConfigDict(extra="forbid")

    attachment_quota_bytes: int = Field(ge=0)


class AnalyticsWorkspace(StrEnum):
    """Which workspace produced an analytics batch."""

    local = "local"
    account = "account"


class AnalyticsEventType(StrEnum):
    """Coarse product analytics event names."""

    open = "open"
    active = "active"
    identify = "identify"


class AnalyticsEvent(BaseModel):
    """One coarse usage event. No record content or personal data is sent."""

    model_config = ConfigDict(extra="forbid")

    type: AnalyticsEventType
    occurred_at: datetime
    seconds: int = Field(default=0, ge=0, le=3600)

    @field_validator("occurred_at")
    @classmethod
    def _normalize_occurred_at(cls, value: datetime) -> datetime:
        if value.tzinfo is None:
            value = value.replace(tzinfo=UTC)
        value = value.astimezone(UTC)
        now = datetime.now(UTC)
        if value > now + timedelta(hours=14):
            raise ValueError("occurred_at cannot be in the future")
        if value < now - timedelta(days=ANALYTICS_EVENT_MAX_AGE_DAYS):
            raise ValueError(
                f"occurred_at cannot be more than {ANALYTICS_EVENT_MAX_AGE_DAYS} days old"
            )
        return value

    @model_validator(mode="after")
    def _seconds_match_type(self) -> AnalyticsEvent:
        if self.type is not AnalyticsEventType.active and self.seconds != 0:
            raise ValueError("only active events can include active seconds")
        return self


class AnalyticsSnapshot(BaseModel):
    """Rough local-workspace totals sent by a device."""

    model_config = ConfigDict(extra="forbid")

    vehicle_count: int = Field(ge=0, le=1_000_000)
    odometer_km: float = Field(ge=0, le=10_000_000_000)


class AnalyticsBatchCreate(BaseModel):
    """A client analytics batch with idempotency and install identifiers."""

    model_config = ConfigDict(extra="forbid")

    batch_id: UUID
    install_id: UUID
    workspace: AnalyticsWorkspace
    events: list[AnalyticsEvent] = Field(min_length=1, max_length=100)
    snapshot: AnalyticsSnapshot | None = None


class AdminAnalyticsTotals(BaseModel):
    """All-time usage and current inventory totals for the admin view."""

    model_config = ConfigDict(extra="forbid")

    opens: int
    active_seconds: int
    active_users: int
    cars: int
    odometer_km: float


class AdminAnalyticsDay(BaseModel):
    """One UTC day in the admin analytics chart series."""

    model_config = ConfigDict(extra="forbid")

    date: date_type
    opens: int
    active_seconds: int
    active_users: int


class AdminAnalyticsRead(BaseModel):
    """Product analytics response for the administrator dashboard."""

    model_config = ConfigDict(extra="forbid")

    range_days: int
    generated_at: datetime
    totals: AdminAnalyticsTotals
    daily: list[AdminAnalyticsDay]

    @field_serializer("generated_at")
    def _serialize_generated_at(self, value: datetime) -> str:
        if value.tzinfo is None:
            value = value.replace(tzinfo=UTC)
        return value.isoformat()


def _clean_service_types(values: list[str]) -> list[str]:
    """Trim and deduplicate service types, rejecting blanks and long values."""
    cleaned: list[str] = []
    for value in values:
        text = value.strip()
        if not text:
            raise ValueError("service_types cannot contain blank values")
        if len(text) > 80:
            raise ValueError("service_types entries must be 80 characters or fewer")
        if text not in cleaned:
            cleaned.append(text)
    return cleaned


class MaintenanceRecordBase(BaseModel):
    """Fields shared by maintenance record requests and responses."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    service_type: str = Field(min_length=1, max_length=80)
    performed_at: date_type
    odometer_km: float = Field(ge=0)
    cost: float | None = Field(default=None, ge=0)
    vendor: str | None = Field(default=None, max_length=80)
    notes: str | None = Field(default=None, max_length=2000)

    @field_validator("performed_at")
    @classmethod
    def _performed_at_not_in_future(cls, value: date_type) -> date_type:
        if value > _future_date_limit():
            raise ValueError("performed_at cannot be in the future")
        return value

    @field_validator("vendor", "notes")
    @classmethod
    def _blank_strings_to_none(cls, value: str | None) -> str | None:
        return value or None


class MaintenanceItemInput(BaseModel):
    """A line item in a maintenance record."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=120)
    cost: float = Field(ge=0)


class MaintenanceItemRead(MaintenanceItemInput):
    """A line item returned by the API."""

    model_config = ConfigDict(extra="forbid", from_attributes=True)

    id: UUID


class MaintenanceRecordCreate(MaintenanceRecordBase):
    """Request body for creating a maintenance record."""

    id: UUID | None = Field(default=None)
    items: list[MaintenanceItemInput] = Field(
        default_factory=list, max_length=MAX_MAINTENANCE_ITEMS
    )
    service_types: list[str] = Field(default_factory=list, max_length=20)

    @field_validator("service_types")
    @classmethod
    def _clean_types(cls, value: list[str]) -> list[str]:
        return _clean_service_types(value)

    @model_validator(mode="after")
    def _include_primary_service(self) -> MaintenanceRecordCreate:
        self.service_types = [
            self.service_type,
            *(value for value in self.service_types if value != self.service_type),
        ]
        return self


class MaintenanceRecordUpdate(BaseModel):
    """Request body for a partial maintenance update."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    service_type: str | None = Field(default=None, min_length=1, max_length=80)
    performed_at: date_type | None = None
    odometer_km: float | None = Field(default=None, ge=0)
    cost: float | None = Field(default=None, ge=0)
    vendor: str | None = Field(default=None, max_length=80)
    notes: str | None = Field(default=None, max_length=2000)
    items: list[MaintenanceItemInput] | None = Field(default=None, max_length=MAX_MAINTENANCE_ITEMS)
    service_types: list[str] | None = Field(default=None, max_length=20)

    @field_validator("service_types")
    @classmethod
    def _clean_types(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        return _clean_service_types(value)

    @field_validator("performed_at")
    @classmethod
    def _performed_at_not_in_future(cls, value: date_type | None) -> date_type | None:
        if value is None:
            return None
        if value > _future_date_limit():
            raise ValueError("performed_at cannot be in the future")
        return value

    @field_validator("vendor", "notes")
    @classmethod
    def _blank_strings_to_none(cls, value: str | None) -> str | None:
        return value or None

    @model_validator(mode="after")
    def _required_fields_cannot_be_null(self) -> MaintenanceRecordUpdate:
        for field in ("service_type", "performed_at", "odometer_km", "service_types"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null")
        if "service_types" in self.model_fields_set and not self.service_types:
            raise ValueError("service_types cannot be empty")
        return self


class MaintenanceRecordRead(MaintenanceRecordBase):
    """Maintenance record representation returned by the API."""

    model_config = ConfigDict(extra="forbid", from_attributes=True, str_strip_whitespace=True)

    id: UUID
    vehicle_id: UUID
    items: list[MaintenanceItemRead]
    service_types: list[str]
    created_at: datetime
    updated_at: datetime
    server_revision: int

    @field_serializer("created_at", "updated_at")
    def _serialize_utc(self, value: datetime) -> str:
        """Serialize timestamps as RFC 3339 UTC strings, even from SQLite."""
        if value.tzinfo is None:
            value = value.replace(tzinfo=UTC)
        return value.isoformat()


class MaintenanceRecordList(BaseModel):
    """Envelope for a maintenance list response."""

    items: list[MaintenanceRecordRead]


class MaintenanceReminderBase(BaseModel):
    """Fields shared by maintenance reminder requests and responses."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    service_type: str = Field(min_length=1, max_length=80)
    interval_days: int | None = Field(default=None, gt=0, le=MAX_INTERVAL_DAYS)
    interval_km: float | None = Field(default=None, gt=0, le=MAX_INTERVAL_KM)
    due_on: date_type | None = None
    baseline_at: date_type | None = None
    baseline_odometer_km: float | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def _needs_a_trigger(self) -> MaintenanceReminderBase:
        if self.interval_days is None and self.interval_km is None and self.due_on is None:
            raise ValueError("Set a due date, an interval, or both")
        return self


class MaintenanceReminderCreate(MaintenanceReminderBase):
    """Request body for creating a maintenance reminder."""

    id: UUID | None = Field(default=None)


class MaintenanceReminderUpdate(BaseModel):
    """Request body for a partial maintenance reminder update."""

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    service_type: str | None = Field(default=None, min_length=1, max_length=80)
    interval_days: int | None = Field(default=None, gt=0, le=MAX_INTERVAL_DAYS)
    interval_km: float | None = Field(default=None, gt=0, le=MAX_INTERVAL_KM)
    due_on: date_type | None = None
    baseline_at: date_type | None = None
    baseline_odometer_km: float | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def _required_fields_cannot_be_null(self) -> MaintenanceReminderUpdate:
        for field in ("service_type", "baseline_at"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} cannot be null")
        return self


class MaintenanceReminderRead(BaseModel):
    """Maintenance reminder representation returned by the API."""

    model_config = ConfigDict(extra="forbid", from_attributes=True)

    id: UUID
    vehicle_id: UUID
    service_type: str
    interval_days: int | None
    interval_km: float | None
    due_on: date_type | None
    baseline_at: date_type
    baseline_odometer_km: float | None
    created_at: datetime
    updated_at: datetime
    server_revision: int

    @field_serializer("created_at", "updated_at")
    def _serialize_utc(self, value: datetime) -> str:
        if value.tzinfo is None:
            value = value.replace(tzinfo=UTC)
        return value.isoformat()


class MaintenanceReminderList(BaseModel):
    """Envelope for a maintenance reminder list response."""

    items: list[MaintenanceReminderRead]


# ---------------------------------------------------------------------------
# Sync protocol (ADR 0018)
# ---------------------------------------------------------------------------


class SyncEntity(StrEnum):
    """Entity families carried by pull and push."""

    vehicle = "vehicle"
    fill_up = "fill_up"
    maintenance = "maintenance"
    reminder = "reminder"


class SyncAction(StrEnum):
    """The kind of write a push operation requests."""

    create = "create"
    update = "update"
    delete = "delete"
    archive = "archive"
    restore = "restore"


class SyncResultStatus(StrEnum):
    """Per-operation push outcome."""

    applied = "applied"
    duplicate = "duplicate"
    conflict = "conflict"
    quarantined = "quarantined"
    rejected = "rejected"


class ConflictChoice(StrEnum):
    """Which side of a conflict the user chose to keep."""

    server = "server"
    local = "local"


class SyncVehiclePayload(VehicleBase):
    """Full canonical vehicle snapshot pushed by a device."""


class SyncFillUpPayload(FillUpBase):
    """Full canonical fill-up snapshot pushed by a device."""


class SyncMaintenancePayload(MaintenanceRecordBase):
    """Full canonical maintenance snapshot, including items and services."""

    items: list[MaintenanceItemInput] = Field(
        default_factory=list, max_length=MAX_MAINTENANCE_ITEMS
    )
    service_types: list[str] = Field(default_factory=list, max_length=20)

    @field_validator("service_types")
    @classmethod
    def _clean_types(cls, value: list[str]) -> list[str]:
        return _clean_service_types(value)

    @model_validator(mode="after")
    def _include_primary_service(self) -> SyncMaintenancePayload:
        self.service_types = [
            self.service_type,
            *(value for value in self.service_types if value != self.service_type),
        ]
        return self


class SyncReminderPayload(MaintenanceReminderBase):
    """Full canonical reminder snapshot pushed by a device."""


class SyncOperation(BaseModel):
    """One idempotent outbox operation in a push batch."""

    model_config = ConfigDict(extra="forbid")

    operation_id: UUID
    entity: SyncEntity
    action: SyncAction
    entity_id: UUID
    vehicle_id: UUID | None = None
    base_revision: int | None = Field(default=None, ge=0)
    payload: dict[str, Any] | None = None


class SyncPushRequest(BaseModel):
    """A capped batch of outbox operations."""

    model_config = ConfigDict(extra="forbid")

    operations: list[SyncOperation] = Field(max_length=50)


class SyncConflictRead(BaseModel):
    """A server-owned conflict, mirrored by every device."""

    model_config = ConfigDict(extra="forbid", from_attributes=True)

    id: UUID
    entity: SyncEntity
    entity_id: UUID
    vehicle_id: UUID | None
    action: str
    base_revision: int | None
    server_revision: int | None
    server_deleted: bool
    incoming_deleted: bool
    server_payload: dict[str, Any] | None
    incoming_payload: dict[str, Any] | None
    status: str
    resolution: str | None
    resolved_at: datetime | None
    created_at: datetime

    @field_serializer("resolved_at", "created_at")
    def _serialize_utc(self, value: datetime | None) -> str | None:
        if value is None:
            return None
        if value.tzinfo is None:
            value = value.replace(tzinfo=UTC)
        return value.isoformat()


class SyncOperationResult(BaseModel):
    """Outcome of one pushed operation."""

    operation_id: UUID
    entity: SyncEntity
    entity_id: UUID
    status: SyncResultStatus
    code: str | None = None
    message: str | None = None
    record: dict[str, Any] | None = None
    revision: int | None = None
    conflict: SyncConflictRead | None = None


class SyncPushResponse(BaseModel):
    """Per-operation results; conflicts still return 200."""

    results: list[SyncOperationResult]


class SyncChange(BaseModel):
    """One changed record in a pull page."""

    entity: SyncEntity
    id: UUID
    vehicle_id: UUID | None
    revision: int
    deleted: bool
    payload: dict[str, Any] | None


class SyncResolvedSummary(BaseModel):
    """A resolved conflict summary, retained for the review history."""

    id: UUID
    entity: SyncEntity
    entity_id: UUID
    action: str
    choice: ConflictChoice
    resolved_at: datetime

    @field_serializer("resolved_at")
    def _serialize_utc(self, value: datetime) -> str:
        if value.tzinfo is None:
            value = value.replace(tzinfo=UTC)
        return value.isoformat()


class SyncPullResponse(BaseModel):
    """An incremental page plus the review queue snapshot."""

    changes: list[SyncChange]
    next_cursor: int
    has_more: bool
    access_version: int
    scope: list[UUID]
    reset_required: bool
    conflicts: list[SyncConflictRead]
    resolved_conflicts: list[SyncResolvedSummary]
    retention_cutoff: datetime

    @field_serializer("retention_cutoff")
    def _serialize_utc(self, value: datetime) -> str:
        if value.tzinfo is None:
            value = value.replace(tzinfo=UTC)
        return value.isoformat()


class ConflictResolveRequest(BaseModel):
    """The user's chosen side of a conflict."""

    model_config = ConfigDict(extra="forbid")

    choice: ConflictChoice


class ConflictResolution(BaseModel):
    """Result of resolving a conflict."""

    conflict: SyncConflictRead
    record: dict[str, Any] | None
    deleted: bool
    revision: int | None


class NotificationSettingsRead(BaseModel):
    """Account digest preferences and available delivery channels."""

    push_enabled: bool
    email_enabled: bool
    vapid_public_key: str
    digest_hour: int
    timezone: str
    notify_due: bool
    notify_weekly: bool
    email_notifications: bool
    push_devices: int


class NotificationSettingsUpdate(BaseModel):
    """Partial update for notification preferences."""

    model_config = ConfigDict(extra="forbid")

    digest_hour: int | None = Field(default=None, ge=0, le=23)
    timezone: str | None = Field(default=None, min_length=1, max_length=64)
    notify_due: bool | None = None
    notify_weekly: bool | None = None
    email_notifications: bool | None = None

    @field_validator("timezone")
    @classmethod
    def _valid_timezone(cls, value: str | None) -> str | None:
        if value is None:
            return None
        try:
            ZoneInfo(value)
        except ZoneInfoNotFoundError as error:
            raise ValueError("timezone must be a valid IANA time zone") from error
        return value


class PushSubscriptionKeys(BaseModel):
    """Encryption keys for a browser push subscription."""

    model_config = ConfigDict(extra="forbid")

    p256dh: str = Field(min_length=1, max_length=2048)
    auth: str = Field(min_length=1, max_length=2048)


class PushSubscriptionCreate(BaseModel):
    """A browser subscription to store for the current account."""

    model_config = ConfigDict(extra="forbid")

    endpoint: str = Field(min_length=1, max_length=4096)
    keys: PushSubscriptionKeys
    user_agent: str | None = Field(default=None, max_length=255)


class PushSubscriptionDelete(BaseModel):
    """Remove one browser subscription by its endpoint."""

    model_config = ConfigDict(extra="forbid")

    endpoint: str = Field(min_length=1, max_length=4096)


class NotificationTestResult(BaseModel):
    """What the test action attempted."""

    push: int
    email: bool


class AttachmentEntityType(StrEnum):
    """A record type that can own an attachment."""

    vehicle = "vehicle"
    fill_up = "fill_up"
    maintenance = "maintenance"


class AttachmentKind(StrEnum):
    """The user-facing attachment category."""

    receipt = "receipt"
    invoice = "invoice"
    document = "document"
    photo = "photo"


class AttachmentRead(BaseModel):
    """Live attachment metadata returned by the API."""

    model_config = ConfigDict(extra="forbid", from_attributes=True)

    id: UUID
    vehicle_id: UUID
    entity_type: AttachmentEntityType
    entity_id: UUID
    kind: AttachmentKind
    filename: str
    mime_type: str
    size_bytes: int
    sha256: str
    width: int | None
    height: int | None
    caption: str | None
    server_revision: int
    created_at: datetime
    updated_at: datetime

    @field_serializer("created_at", "updated_at")
    def _serialize_utc(self, value: datetime) -> str:
        if value.tzinfo is None:
            value = value.replace(tzinfo=UTC)
        return value.isoformat()


class AttachmentList(BaseModel):
    """Envelope for a vehicle's live attachment metadata."""

    items: list[AttachmentRead]
