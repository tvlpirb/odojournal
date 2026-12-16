"""Product analytics ingestion and admin aggregation tests (ADR 0033)."""

from __future__ import annotations

import time
import uuid
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.models import AnalyticsDaily, AnalyticsInstall, User

ISSUER = "https://clerk.test"


def _batch(
    *,
    batch_id: str | None = None,
    install_id: str | None = None,
    workspace: str = "local",
    events: list[dict] | None = None,
    snapshot: dict | None = None,
) -> dict:
    payload: dict = {
        "batch_id": batch_id or str(uuid.uuid4()),
        "install_id": install_id or str(uuid.uuid4()),
        "workspace": workspace,
        "events": (
            events
            if events is not None
            else [
                {
                    "type": "open",
                    "occurred_at": datetime.now(UTC).isoformat(),
                    "seconds": 0,
                }
            ]
        ),
    }
    if snapshot is not None:
        payload["snapshot"] = snapshot
    return payload


def _token_headers(
    app: FastAPI,
    monkeypatch: pytest.MonkeyPatch,
    subject: str,
) -> dict[str, str]:
    app.state.settings.clerk_issuer = ISSUER
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)

    class SigningKey:
        key = private_key.public_key()

    class Jwks:
        def get_signing_key_from_jwt(self, _token: str) -> SigningKey:
            return SigningKey()

    monkeypatch.setattr(
        "app.auth._jwks_client",
        lambda _url: Jwks(),
        raising=True,
    )
    now = int(time.time())
    token = jwt.encode(
        {
            "sub": subject,
            "iss": ISSUER,
            "iat": now,
            "nbf": now,
            "exp": now + 60,
        },
        private_key,
        algorithm="RS256",
        headers={"kid": "test-key"},
    )
    return {"Authorization": f"Bearer {token}"}


def test_public_ingest_aggregates_and_is_idempotent(
    app: FastAPI,
    client: TestClient,
) -> None:
    install_id = str(uuid.uuid4())
    batch_id = str(uuid.uuid4())
    today = datetime.now(UTC)
    yesterday = today - timedelta(days=1)
    payload = _batch(
        batch_id=batch_id,
        install_id=install_id,
        events=[
            {"type": "open", "occurred_at": today.isoformat(), "seconds": 0},
            {"type": "active", "occurred_at": today.isoformat(), "seconds": 120},
            {"type": "open", "occurred_at": yesterday.isoformat(), "seconds": 0},
        ],
        snapshot={"vehicle_count": 2, "odometer_km": 15000},
    )

    response = client.post("/analytics/events", json=payload)
    assert response.status_code == 204
    # Replaying the same batch id must not double-count.
    assert client.post("/analytics/events", json=payload).status_code == 204

    with app.state.session_factory() as session:
        install = session.get(AnalyticsInstall, uuid.UUID(install_id))
        assert install is not None
        assert install.workspace == "local"
        assert install.user_id is None
        assert install.vehicle_count == 2
        assert install.odometer_km == 15000

        rows = list(
            session.scalars(
                select(AnalyticsDaily).where(AnalyticsDaily.install_id == uuid.UUID(install_id))
            )
        )
        assert len(rows) == 2
        by_day = {row.day: row for row in rows}
        assert by_day[today.date()].opens == 1
        assert by_day[today.date()].active_seconds == 120
        assert by_day[yesterday.date()].opens == 1

    second = _batch(
        install_id=install_id,
        events=[
            {
                "type": "active",
                "occurred_at": datetime.now(UTC).isoformat(),
                "seconds": 60,
            }
        ],
    )
    assert client.post("/analytics/events", json=second).status_code == 204
    with app.state.session_factory() as session:
        row = session.get(
            AnalyticsDaily,
            (uuid.UUID(install_id), datetime.now(UTC).date()),
        )
        assert row is not None
        assert row.active_seconds == 180


def test_ingest_validates_coarse_event_shape(client: TestClient) -> None:
    invalid_open = _batch(
        events=[
            {
                "type": "open",
                "occurred_at": datetime.now(UTC).isoformat(),
                "seconds": 30,
            }
        ]
    )
    assert client.post("/analytics/events", json=invalid_open).status_code == 422

    invalid_identify = _batch(
        events=[
            {
                "type": "identify",
                "occurred_at": datetime.now(UTC).isoformat(),
                "seconds": 30,
            }
        ]
    )
    assert client.post("/analytics/events", json=invalid_identify).status_code == 422

    empty = _batch(events=[])
    assert client.post("/analytics/events", json=empty).status_code == 422

    extra = _batch()
    extra["vehicle_name"] = "Should not be accepted"
    assert client.post("/analytics/events", json=extra).status_code == 422

    future = _batch(
        events=[
            {
                "type": "open",
                "occurred_at": (datetime.now(UTC) + timedelta(days=2)).isoformat(),
                "seconds": 0,
            }
        ]
    )
    assert client.post("/analytics/events", json=future).status_code == 422


def test_invalid_bearer_token_does_not_block_local_analytics(
    app: FastAPI,
    client: TestClient,
) -> None:
    install_id = str(uuid.uuid4())
    app.state.settings.clerk_issuer = "https://example.clerk.accounts.dev"
    response = client.post(
        "/analytics/events",
        json=_batch(install_id=install_id),
        headers={"Authorization": "Bearer not-a-real-token"},
    )
    assert response.status_code == 204
    with app.state.session_factory() as session:
        install = session.get(AnalyticsInstall, uuid.UUID(install_id))
        assert install is not None
        assert install.user_id is None


def test_admin_analytics_aggregates_usage_and_inventory(
    app: FastAPI,
    client: TestClient,
    make_user: Callable[..., User],
    act_as: Callable[[User], None],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    admin = make_user(subject="admin-analytics", email="admin@example.com")
    app.state.settings.admin_emails = ["admin@example.com"]
    act_as(admin)

    vehicle_one = client.post(
        "/api/v1/vehicles",
        json={
            "name": "Daily",
            "make": "Toyota",
            "model": "Corolla",
            "year": 2020,
            "starting_odometer_km": 1000,
        },
    )
    assert vehicle_one.status_code == 201, vehicle_one.text
    vehicle_one_id = vehicle_one.json()["id"]
    assert (
        client.post(
            f"/api/v1/vehicles/{vehicle_one_id}/fill-ups",
            json={
                "filled_at": "2026-12-01T10:00:00",
                "odometer_km": 5000,
                "volume_l": 40,
                "price_per_liter": 1.5,
            },
        ).status_code
        == 201
    )
    assert (
        client.post(
            f"/api/v1/vehicles/{vehicle_one_id}/maintenance",
            json={
                "service_type": "oil_change",
                "performed_at": "2026-12-02",
                "odometer_km": 6000,
            },
        ).status_code
        == 201
    )
    vehicle_two = client.post(
        "/api/v1/vehicles",
        json={
            "name": "Weekend",
            "make": "Honda",
            "model": "Civic",
            "year": 2021,
            "starting_odometer_km": 2000,
        },
    )
    assert vehicle_two.status_code == 201

    local_install = str(uuid.uuid4())
    local_batch = _batch(
        install_id=local_install,
        events=[
            {"type": "open", "occurred_at": datetime.now(UTC).isoformat(), "seconds": 0},
            {"type": "active", "occurred_at": datetime.now(UTC).isoformat(), "seconds": 120},
        ],
        snapshot={"vehicle_count": 1, "odometer_km": 12000},
    )
    assert client.post("/analytics/events", json=local_batch).status_code == 204

    account_headers = _token_headers(app, monkeypatch, admin.provider_subject)
    account_install = str(uuid.uuid4())
    account_batch = _batch(
        install_id=account_install,
        workspace="account",
        events=[
            {"type": "open", "occurred_at": datetime.now(UTC).isoformat(), "seconds": 0},
            {
                "type": "active",
                "occurred_at": datetime.now(UTC).isoformat(),
                "seconds": 3600,
            },
        ],
        # Account snapshots are ignored; server vehicles are authoritative.
        snapshot={"vehicle_count": 999, "odometer_km": 999999},
    )
    assert (
        client.post(
            "/analytics/events",
            json=account_batch,
            headers=account_headers,
        ).status_code
        == 204
    )

    # The same account on a second install is still one unique user.
    second_account_install = str(uuid.uuid4())
    second_account_batch = _batch(
        install_id=second_account_install,
        workspace="account",
        events=[
            {"type": "open", "occurred_at": datetime.now(UTC).isoformat(), "seconds": 0},
            {
                "type": "active",
                "occurred_at": datetime.now(UTC).isoformat(),
                "seconds": 60,
            },
        ],
    )
    assert (
        client.post(
            "/analytics/events",
            json=second_account_batch,
            headers=account_headers,
        ).status_code
        == 204
    )

    response = client.get("/api/v1/admin/analytics")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["range_days"] == 30
    assert len(body["daily"]) == 30
    assert body["totals"] == {
        "opens": 3,
        "active_seconds": 3780,
        # One signed-in account across two installs, plus one anonymous local
        # browser install.
        "active_users": 2,
        "cars": 3,
        "odometer_km": 20000.0,
    }
    today = body["daily"][-1]
    assert today["date"] == datetime.now(UTC).date().isoformat()
    assert today["opens"] == 3
    assert today["active_seconds"] == 3780
    assert today["active_users"] == 2

    scoped = client.get("/api/v1/admin/analytics?days=7")
    assert scoped.status_code == 200
    assert scoped.json()["range_days"] == 7
    assert len(scoped.json()["daily"]) == 7
    assert client.get("/api/v1/admin/analytics?days=0").status_code == 422
    assert client.get("/api/v1/admin/analytics?days=999").status_code == 422

    # The account install is linked to the signed-in user; local stays anonymous.
    with app.state.session_factory() as session:
        local = session.get(AnalyticsInstall, uuid.UUID(local_install))
        account = session.get(AnalyticsInstall, uuid.UUID(account_install))
        second_account = session.get(AnalyticsInstall, uuid.UUID(second_account_install))
        assert local is not None and local.user_id is None
        assert account is not None and account.user_id == admin.id
        assert account.vehicle_count == 0
        assert account.odometer_km == 0
        assert second_account is not None and second_account.user_id == admin.id


def test_identify_links_install_history_to_a_unique_user(
    app: FastAPI,
    client: TestClient,
    make_user: Callable[..., User],
    act_as: Callable[[User], None],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    admin = make_user(subject="admin-identify", email="identify@example.com")
    app.state.settings.admin_emails = ["identify@example.com"]
    act_as(admin)
    install_id = str(uuid.uuid4())
    yesterday = datetime.now(UTC) - timedelta(days=1)

    # An anonymous sign-in-screen open is recorded before the user signs in.
    assert (
        client.post(
            "/analytics/events",
            json=_batch(
                install_id=install_id,
                workspace="account",
                events=[
                    {
                        "type": "open",
                        "occurred_at": yesterday.isoformat(),
                        "seconds": 0,
                    }
                ],
            ),
        ).status_code
        == 204
    )
    # Once signed in, the identify event links the whole install to the user.
    assert (
        client.post(
            "/analytics/events",
            json=_batch(
                install_id=install_id,
                workspace="account",
                events=[
                    {
                        "type": "identify",
                        "occurred_at": datetime.now(UTC).isoformat(),
                        "seconds": 0,
                    }
                ],
            ),
            headers=_token_headers(app, monkeypatch, admin.provider_subject),
        ).status_code
        == 204
    )

    body = client.get("/api/v1/admin/analytics?days=7").json()
    assert body["totals"]["active_users"] == 1
    assert body["daily"][-2]["active_users"] == 1
    assert body["daily"][-2]["opens"] == 1


def test_admin_analytics_rejects_non_admins(
    client: TestClient,
) -> None:
    assert client.get("/api/v1/admin/analytics").status_code == 403


def test_events_more_than_thirty_days_old_are_rejected(client: TestClient) -> None:
    old = _batch(
        events=[
            {
                "type": "open",
                "occurred_at": (datetime.now(UTC) - timedelta(days=31)).isoformat(),
                "seconds": 0,
            }
        ]
    )
    assert client.post("/analytics/events", json=old).status_code == 422


def test_linked_install_cannot_be_modified_anonymously(
    app: FastAPI,
    client: TestClient,
    make_user: Callable[..., User],
) -> None:
    user = make_user(subject="linked-install", email="linked-install@example.com")
    install_id = str(uuid.uuid4())
    first = _batch(
        install_id=install_id,
        snapshot={"vehicle_count": 1, "odometer_km": 100},
    )
    assert client.post("/analytics/events", json=first).status_code == 204
    with app.state.session_factory() as session:
        install = session.get(AnalyticsInstall, uuid.UUID(install_id))
        assert install is not None
        install.user_id = user.id
        session.commit()

    tampered = _batch(
        install_id=install_id,
        snapshot={"vehicle_count": 999, "odometer_km": 999999},
    )
    assert client.post("/analytics/events", json=tampered).status_code == 409
    with app.state.session_factory() as session:
        install = session.get(AnalyticsInstall, uuid.UUID(install_id))
        assert install is not None
        assert install.user_id == user.id
        assert install.vehicle_count == 1
        assert install.odometer_km == 100


def test_analytics_ingest_rate_limits(app: FastAPI, client: TestClient) -> None:
    app.state.analytics_rate_limiters.requests.tokens = 0
    assert client.post("/analytics/events", json=_batch()).status_code == 429
    app.state.analytics_rate_limiters.requests.tokens = 120
    app.state.analytics_rate_limiters.new_installs.tokens = 0
    assert client.post("/analytics/events", json=_batch()).status_code == 429
