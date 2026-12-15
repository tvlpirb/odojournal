"""Add product analytics installs, daily rollups, and batch receipts.

Revision ID: 0016_product_analytics
Revises: 0015_notifications
Create Date: 2026-12-15

Portable: three new tables, no dialect-specific DDL (ADR 0033).
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0016_product_analytics"
down_revision: str | None = "0015_notifications"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Create analytics tables and indexes."""
    op.create_table(
        "analytics_installs",
        sa.Column("install_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=True),
        sa.Column("workspace", sa.String(length=16), nullable=False),
        sa.Column("vehicle_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("odometer_km", sa.Float(), nullable=False, server_default="0"),
        sa.Column("first_seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "workspace IN ('local', 'account')",
            name="ck_analytics_installs_workspace",
        ),
        sa.CheckConstraint(
            "vehicle_count >= 0",
            name="ck_analytics_installs_vehicle_count_non_negative",
        ),
        sa.CheckConstraint(
            "odometer_km >= 0",
            name="ck_analytics_installs_odometer_non_negative",
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("install_id"),
    )
    op.create_index(
        "ix_analytics_installs_workspace",
        "analytics_installs",
        ["workspace"],
    )
    op.create_table(
        "analytics_daily",
        sa.Column("install_id", sa.Uuid(), nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("workspace", sa.String(length=16), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=True),
        sa.Column("opens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("active_seconds", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "workspace IN ('local', 'account')",
            name="ck_analytics_daily_workspace",
        ),
        sa.CheckConstraint("opens >= 0", name="ck_analytics_daily_opens_non_negative"),
        sa.CheckConstraint(
            "active_seconds >= 0",
            name="ck_analytics_daily_seconds_non_negative",
        ),
        sa.ForeignKeyConstraint(
            ["install_id"],
            ["analytics_installs.install_id"],
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("install_id", "day"),
    )
    op.create_index("ix_analytics_daily_day", "analytics_daily", ["day"])
    op.create_table(
        "analytics_batches",
        sa.Column("batch_id", sa.Uuid(), nullable=False),
        sa.Column("received_at", sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint("batch_id"),
    )
    op.create_index(
        "ix_analytics_batches_received_at",
        "analytics_batches",
        ["received_at"],
    )


def downgrade() -> None:
    """Drop analytics tables."""
    op.drop_index("ix_analytics_batches_received_at", table_name="analytics_batches")
    op.drop_table("analytics_batches")
    op.drop_index("ix_analytics_daily_day", table_name="analytics_daily")
    op.drop_table("analytics_daily")
    op.drop_index("ix_analytics_installs_workspace", table_name="analytics_installs")
    op.drop_table("analytics_installs")
