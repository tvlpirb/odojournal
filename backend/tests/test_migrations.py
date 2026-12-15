"""Migration smoke tests.

The normal API fixtures create the schema with ``Base.metadata.create_all``;
these tests exercise the real Alembic path, including upgrading a database
that already has pre-sync rows.
"""

from __future__ import annotations

import uuid
from pathlib import Path
from unittest.mock import patch

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from sqlalchemy import inspect, text
from sqlalchemy.exc import IntegrityError

from app.config import Settings

BACKEND_ROOT = Path(__file__).resolve().parents[1]


def _config(database_url: str) -> Config:
    config = Config(str(BACKEND_ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(BACKEND_ROOT / "migrations"))
    return config


def _upgrade(database_url: str, revision: str = "head") -> None:
    with patch(
        "app.config.get_settings",
        return_value=Settings(database_url=database_url),
    ):
        command.upgrade(_config(database_url), revision)


def _engine(database_url: str) -> sa.Engine:
    return sa.create_engine(database_url)


def _insert_legacy_rows(engine: sa.Engine) -> tuple[str, str, str]:
    """Insert rows as they looked at revision 0010 (no sync columns)."""
    now = "2026-12-01 10:00:00.000000"
    vehicle_one = uuid.uuid4().hex
    vehicle_two = uuid.uuid4().hex
    fill_up = uuid.uuid4().hex
    reminder = uuid.uuid4().hex
    with engine.begin() as connection:
        connection.execute(
            text(
                "INSERT INTO vehicles "
                "(id, owner_id, name, make, model, year, license_plate, "
                "starting_odometer_km, notes, archived_at, created_at, updated_at) "
                "VALUES (:id, NULL, 'Legacy one', 'Toyota', 'Corolla', 2020, NULL, "
                "NULL, NULL, NULL, :now, :now)"
            ),
            {"id": vehicle_one, "now": now},
        )
        connection.execute(
            text(
                "INSERT INTO vehicles "
                "(id, owner_id, name, make, model, year, license_plate, "
                "starting_odometer_km, notes, archived_at, created_at, updated_at) "
                "VALUES (:id, NULL, 'Legacy two', 'Honda', 'Civic', 2021, NULL, "
                "NULL, NULL, NULL, :now, :now)"
            ),
            {"id": vehicle_two, "now": now},
        )
        connection.execute(
            text(
                "INSERT INTO fill_ups "
                "(id, vehicle_id, filled_at, odometer_km, volume_l, "
                "price_per_liter, is_partial, station, notes, created_at, updated_at) "
                "VALUES (:id, :vehicle, :now, 1000, 40, 1.5, 0, NULL, NULL, :now, :now)"
            ),
            {"id": fill_up, "vehicle": vehicle_one, "now": now},
        )
        connection.execute(
            text(
                "INSERT INTO maintenance_reminders "
                "(id, vehicle_id, service_type, interval_days, interval_km, due_on, "
                "baseline_at, baseline_odometer_km, created_at, updated_at) "
                "VALUES (:id, :vehicle, 'oil_change', 365, NULL, NULL, "
                "'2026-12-01', NULL, :now, :now)"
            ),
            {"id": reminder, "vehicle": vehicle_one, "now": now},
        )
    return vehicle_one, vehicle_two, reminder


def test_upgrade_head_creates_the_sync_schema(tmp_path: Path) -> None:
    database_url = f"sqlite:///{tmp_path / 'fresh.db'}"
    _upgrade(database_url)
    engine = _engine(database_url)
    try:
        inspector = inspect(engine)
        for table in (
            "vehicles",
            "fill_ups",
            "maintenance_records",
            "maintenance_reminders",
        ):
            columns = {column["name"] for column in inspector.get_columns(table)}
            assert {"revision", "deleted_at"} <= columns
        fill_up_columns = {column["name"] for column in inspector.get_columns("fill_ups")}
        assert {"quarantined_at", "quarantine_reason"} <= fill_up_columns
        user_columns = {column["name"] for column in inspector.get_columns("users")}
        assert "access_version" in user_columns

        tables = set(inspector.get_table_names())
        assert {"sync_counter", "sync_operations", "sync_conflicts"} <= tables
        assert {
            "registration_settings",
            "invite_codes",
            "attachments",
            "deleted_accounts",
            "analytics_installs",
            "analytics_daily",
            "analytics_batches",
        } <= tables

        index_names = {index["name"] for index in inspector.get_indexes("maintenance_reminders")}
        assert "uq_maintenance_reminder_service_active" in index_names
        assert "uq_maintenance_reminder_service" not in index_names

        with engine.connect() as connection:
            assert connection.scalar(text("SELECT value FROM sync_counter WHERE id = 1")) == 0
    finally:
        engine.dispose()


def test_upgrade_from_0010_backfills_legacy_rows(tmp_path: Path) -> None:
    database_url = f"sqlite:///{tmp_path / 'legacy.db'}"
    _upgrade(database_url, "0010_multi_service")
    engine = _engine(database_url)
    try:
        vehicle_one, vehicle_two, _ = _insert_legacy_rows(engine)
        _upgrade(database_url)

        with engine.connect() as connection:
            vehicle_revisions = [
                connection.scalar(
                    text("SELECT revision FROM vehicles WHERE id = :id"),
                    {"id": vehicle_id},
                )
                for vehicle_id in (vehicle_one, vehicle_two)
            ]
            fill_up_revision = connection.scalar(text("SELECT revision FROM fill_ups"))
            reminder_revision = connection.scalar(
                text("SELECT revision FROM maintenance_reminders")
            )
            deleted = connection.scalar(text("SELECT deleted_at FROM vehicles LIMIT 1"))
            counter = connection.scalar(text("SELECT value FROM sync_counter WHERE id = 1"))

        revisions = [
            *vehicle_revisions,
            fill_up_revision,
            reminder_revision,
        ]
        assert all(revision is not None and revision > 0 for revision in revisions)
        assert len(set(revisions)) == 4
        assert counter == 4
        assert deleted is None
    finally:
        engine.dispose()


def test_partial_unique_index_allows_a_tombstoned_duplicate(tmp_path: Path) -> None:
    database_url = f"sqlite:///{tmp_path / 'index.db'}"
    _upgrade(database_url)
    engine = _engine(database_url)
    try:
        vehicle_id = uuid.uuid4().hex
        now = "2026-12-01 10:00:00.000000"
        with engine.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO vehicles "
                    "(id, owner_id, name, make, model, year, created_at, updated_at, revision) "
                    "VALUES (:id, NULL, 'Car', 'Toyota', 'Corolla', 2020, :now, :now, 1)"
                ),
                {"id": vehicle_id, "now": now},
            )
            insert = text(
                "INSERT INTO maintenance_reminders "
                "(id, vehicle_id, service_type, interval_days, interval_km, due_on, "
                "baseline_at, baseline_odometer_km, created_at, updated_at, revision, deleted_at) "
                "VALUES (:id, :vehicle, 'oil_change', 365, NULL, NULL, '2026-12-01', "
                "NULL, :now, :now, :revision, :deleted)"
            )
            # One live reminder, then a tombstoned duplicate of the same
            # vehicle/service, which the partial index allows.
            connection.execute(
                insert,
                {
                    "id": uuid.uuid4().hex,
                    "vehicle": vehicle_id,
                    "now": now,
                    "revision": 2,
                    "deleted": None,
                },
            )
            connection.execute(
                insert,
                {
                    "id": uuid.uuid4().hex,
                    "vehicle": vehicle_id,
                    "now": now,
                    "revision": 3,
                    "deleted": now,
                },
            )

        # A second live reminder for the same service is still rejected.
        with pytest.raises(IntegrityError):
            with engine.begin() as connection:
                connection.execute(
                    text(
                        "INSERT INTO maintenance_reminders "
                        "(id, vehicle_id, service_type, interval_days, interval_km, due_on, "
                        "baseline_at, baseline_odometer_km, created_at, updated_at, revision) "
                        "VALUES (:id, :vehicle, 'oil_change', 365, NULL, NULL, "
                        "'2026-12-01', NULL, :now, :now, 4)"
                    ),
                    {"id": uuid.uuid4().hex, "vehicle": vehicle_id, "now": now},
                )
    finally:
        engine.dispose()
