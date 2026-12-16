"""Notification settings, push subscriptions, and digest scheduling."""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.config import Settings
from app.models import MaintenanceReminder, PushSubscription, User, Vehicle
from app.notifications import (
    MAX_PUSH_SUBSCRIPTIONS,
    NOTIFICATION_SEND_SEMAPHORE,
    run_notification_cycle,
)


def _vehicle(client: TestClient) -> dict:
    response = client.post(
        "/api/v1/vehicles",
        json={"name": "Daily", "make": "Toyota", "model": "Corolla", "year": 2020},
    )
    assert response.status_code == 201, response.text
    return response.json()


def _overdue_reminder(client: TestClient, vehicle_id: str) -> None:
    response = client.post(
        f"/api/v1/vehicles/{vehicle_id}/maintenance-reminders",
        json={
            "service_type": "oil_change",
            "interval_days": 30,
            "interval_km": None,
            "baseline_at": (date.today() - timedelta(days=40)).isoformat(),
            "baseline_odometer_km": 1000,
        },
    )
    assert response.status_code == 201, response.text


def _enable_push(settings: Settings) -> None:
    settings.vapid_public_key = "public-key"
    settings.vapid_private_key = "private-key"


def test_notification_settings_defaults_and_update(client: TestClient) -> None:
    read = client.get("/api/v1/notifications/settings")
    assert read.status_code == 200
    body = read.json()
    assert body["digest_hour"] == 8
    assert body["timezone"] == "UTC"
    assert body["notify_due"] is True
    assert body["email_notifications"] is False

    updated = client.patch(
        "/api/v1/notifications/settings",
        json={
            "digest_hour": 18,
            "timezone": "Asia/Tokyo",
            "notify_weekly": False,
        },
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["digest_hour"] == 18
    assert updated.json()["timezone"] == "Asia/Tokyo"
    assert updated.json()["notify_weekly"] is False

    invalid = client.patch(
        "/api/v1/notifications/settings",
        json={"timezone": "Not/AZone"},
    )
    assert invalid.status_code == 422

    not_configured = client.patch(
        "/api/v1/notifications/settings",
        json={"email_notifications": True},
    )
    assert not_configured.status_code == 409


def test_email_opt_in_requires_smtp(
    app: FastAPI,
    client: TestClient,
) -> None:
    app.state.settings.smtp_host = "smtp.example.com"
    app.state.settings.smtp_from = "odojournal@example.com"
    response = client.patch(
        "/api/v1/notifications/settings",
        json={"email_notifications": True},
    )
    assert response.status_code == 200
    assert response.json()["email_notifications"] is True


def test_push_subscription_upsert_and_delete(
    app: FastAPI,
    client: TestClient,
    make_user: Callable[..., User],
    act_as: Callable[[User], None],
) -> None:
    _enable_push(app.state.settings)
    payload = {
        "endpoint": "https://push.example.com/sub/one",
        "keys": {"p256dh": "key-one", "auth": "auth-one"},
        "user_agent": "Test browser",
    }
    assert client.post("/api/v1/notifications/subscriptions", json=payload).status_code == 204

    with app.state.session_factory() as session:
        rows = session.scalars(select(PushSubscription)).all()
        assert len(rows) == 1
        assert rows[0].p256dh == "key-one"

    # The same browser may move to another account only with matching keys.
    other = make_user(subject="other-notify", email="other-notify@example.com")
    act_as(other)
    mismatched = client.post(
        "/api/v1/notifications/subscriptions",
        json={**payload, "keys": {"p256dh": "different", "auth": "different"}},
    )
    assert mismatched.status_code == 409

    moved = client.post("/api/v1/notifications/subscriptions", json=payload)
    assert moved.status_code == 204
    with app.state.session_factory() as session:
        row = session.scalar(select(PushSubscription))
        assert row is not None
        assert row.user_id == other.id

    assert (
        client.request(
            "DELETE",
            "/api/v1/notifications/subscriptions",
            json={"endpoint": payload["endpoint"]},
        ).status_code
        == 204
    )
    with app.state.session_factory() as session:
        assert session.scalar(select(PushSubscription)) is None


def test_test_notification_reports_channels(
    app: FastAPI,
    client: TestClient,
    monkeypatch,
) -> None:
    _enable_push(app.state.settings)
    assert (
        client.post(
            "/api/v1/notifications/subscriptions",
            json={
                "endpoint": "https://push.example.com/sub/test",
                "keys": {"p256dh": "key", "auth": "auth"},
            },
        ).status_code
        == 204
    )
    monkeypatch.setattr(
        "app.notifications._send_push",
        lambda _session, subscriptions, _payload, _settings: len(subscriptions),
    )
    monkeypatch.setattr(
        "app.notifications._send_email",
        lambda _user, _payload, _settings: False,
    )

    response = client.post("/api/v1/notifications/test")

    assert response.status_code == 200
    assert response.json() == {"push": 1, "email": False}


def test_daily_digest_sends_once_and_marks_the_local_date(
    app: FastAPI,
    client: TestClient,
    make_user: Callable[..., User],
    act_as: Callable[[User], None],
    monkeypatch,
) -> None:
    _enable_push(app.state.settings)
    user = make_user(subject="digest-user", email="digest@example.com")
    act_as(user)
    vehicle = _vehicle(client)
    _overdue_reminder(client, vehicle["id"])
    with app.state.session_factory() as session:
        session.add(
            PushSubscription(
                user_id=user.id,
                endpoint="https://push.example.com/sub/digest",
                p256dh="key",
                auth="auth",
            )
        )
        session.commit()

    sent: list[dict] = []

    def fake_push(_session, subscriptions, payload, _settings):
        sent.append(payload)
        return len(subscriptions)

    monkeypatch.setattr("app.notifications._send_push", fake_push)
    monkeypatch.setattr(
        "app.notifications._send_email",
        lambda _user, _payload, _settings: False,
    )
    now = datetime(2026, 12, 12, 12, 0, tzinfo=UTC)

    assert run_notification_cycle(app.state.session_factory, app.state.settings, now) == 1
    assert len(sent) == 1
    assert "Oil Change" in sent[0]["body"]
    with app.state.session_factory() as session:
        row = session.get(User, user.id)
        assert row is not None
        assert row.last_digest_on == now.date()

    assert run_notification_cycle(app.state.session_factory, app.state.settings, now) == 0
    assert len(sent) == 1


def test_monday_weekly_summary_sends_upcoming_work(
    app: FastAPI,
    client: TestClient,
    make_user: Callable[..., User],
    act_as: Callable[[User], None],
    monkeypatch,
) -> None:
    _enable_push(app.state.settings)
    user = make_user(subject="weekly-user", email="weekly@example.com")
    act_as(user)
    vehicle = _vehicle(client)
    response = client.post(
        f"/api/v1/vehicles/{vehicle['id']}/maintenance-reminders",
        json={
            "service_type": "tires",
            "interval_days": 30,
            "interval_km": None,
            "baseline_at": date.today().isoformat(),
            "baseline_odometer_km": 1000,
        },
    )
    assert response.status_code == 201, response.text
    with app.state.session_factory() as session:
        session.add(
            PushSubscription(
                user_id=user.id,
                endpoint="https://push.example.com/sub/weekly",
                p256dh="key",
                auth="auth",
            )
        )
        session.commit()

    sent: list[dict] = []
    monkeypatch.setattr(
        "app.notifications._send_push",
        lambda _session, subscriptions, payload, _settings: (
            sent.append(payload),
            len(subscriptions),
        )[1],
    )
    monkeypatch.setattr(
        "app.notifications._send_email",
        lambda _user, _payload, _settings: False,
    )

    delivered = run_notification_cycle(
        app.state.session_factory,
        app.state.settings,
        datetime(2026, 12, 14, 12, 0, tzinfo=UTC),
    )

    assert delivered == 1
    assert sent[0]["title"] == "OdoJournal weekly summary"
    assert "Upcoming" in sent[0]["body"]
    assert "Tires" in sent[0]["body"]


def test_reminder_intervals_are_capped(client: TestClient) -> None:
    vehicle = _vehicle(client)
    too_many_days = client.post(
        f"/api/v1/vehicles/{vehicle['id']}/maintenance-reminders",
        json={"service_type": "oil_change", "interval_days": 3_000_000},
    )
    too_many_km = client.post(
        f"/api/v1/vehicles/{vehicle['id']}/maintenance-reminders",
        json={"service_type": "oil_change", "interval_km": 10_000_001},
    )
    assert too_many_days.status_code == 422
    assert too_many_km.status_code == 422


def test_push_endpoint_validation_and_subscription_limit(
    app: FastAPI,
    client: TestClient,
) -> None:
    _enable_push(app.state.settings)
    for endpoint in (
        "http://push.example.com/sub/one",
        "https://127.0.0.1/sub/one",
        "https://localhost/sub/one",
        "https://user:pass@push.example.com/sub/one",
    ):
        response = client.post(
            "/api/v1/notifications/subscriptions",
            json={
                "endpoint": endpoint,
                "keys": {"p256dh": "key", "auth": "auth"},
            },
        )
        assert response.status_code == 422, endpoint

    for index in range(MAX_PUSH_SUBSCRIPTIONS):
        response = client.post(
            "/api/v1/notifications/subscriptions",
            json={
                "endpoint": f"https://push.example.com/sub/{index}",
                "keys": {"p256dh": "key", "auth": "auth"},
            },
        )
        assert response.status_code == 204
    overflow = client.post(
        "/api/v1/notifications/subscriptions",
        json={
            "endpoint": "https://push.example.com/sub/overflow",
            "keys": {"p256dh": "key", "auth": "auth"},
        },
    )
    assert overflow.status_code == 409


def test_push_endpoint_resolution_rejects_private_addresses(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import app.notifications as notifications

    monkeypatch.setattr(
        notifications.socket,
        "getaddrinfo",
        lambda host, port, type=None: [(2, 1, 6, "", ("10.0.0.5", port))],
    )
    with pytest.raises(ValueError):
        notifications._ensure_public_push_endpoint("https://push.example.com/sub")


def test_scheduler_isolates_one_bad_account(
    app: FastAPI,
    client: TestClient,
    make_user: Callable[..., User],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _enable_push(app.state.settings)
    first = make_user(subject="bad-scheduler", email="bad-scheduler@example.com")
    second = make_user(subject="good-scheduler", email="good-scheduler@example.com")
    with app.state.session_factory() as session:
        for index, (user, days, baseline) in enumerate(
            (
                (first, 3_000_000, date(2026, 11, 1)),
                (second, 30, date(2026, 11, 1)),
            )
        ):
            vehicle = Vehicle(
                owner_id=user.id,
                name="Daily",
                make="Toyota",
                model="Corolla",
                year=2020,
            )
            session.add(vehicle)
            session.flush()
            session.add(
                MaintenanceReminder(
                    vehicle_id=vehicle.id,
                    service_type="oil_change",
                    interval_days=days,
                    baseline_at=baseline,
                )
            )
            session.add(
                PushSubscription(
                    user_id=user.id,
                    endpoint=f"https://push.example.com/sub/isolate/{index}",
                    p256dh="key",
                    auth="auth",
                )
            )
        session.commit()

    sent: list[dict] = []
    monkeypatch.setattr(
        "app.notifications._send_push",
        lambda _session, subscriptions, payload, _settings: (
            sent.append(payload),
            len(subscriptions),
        )[1],
    )
    monkeypatch.setattr(
        "app.notifications._send_email",
        lambda _user, _payload, _settings: False,
    )

    delivered = run_notification_cycle(
        app.state.session_factory,
        app.state.settings,
        datetime(2026, 12, 14, 12, 0, tzinfo=UTC),
    )
    assert delivered == 1
    assert len(sent) == 1


def test_test_notification_is_rejected_when_delivery_is_busy(
    app: FastAPI,
    client: TestClient,
) -> None:
    assert NOTIFICATION_SEND_SEMAPHORE.acquire(blocking=False)
    assert NOTIFICATION_SEND_SEMAPHORE.acquire(blocking=False)
    try:
        response = client.post("/api/v1/notifications/test")
    finally:
        NOTIFICATION_SEND_SEMAPHORE.release()
        NOTIFICATION_SEND_SEMAPHORE.release()
    assert response.status_code == 429
