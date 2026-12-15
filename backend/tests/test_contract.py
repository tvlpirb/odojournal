"""Contract conformance: live payloads must match the OpenAPI document."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
import uuid
from pathlib import Path

import jsonschema
import yaml
from fastapi.testclient import TestClient

from app.config import Settings
from app.db import build_engine
from app.main import create_app

CONTRACT_PATH = Path(__file__).resolve().parents[2] / "docs" / "openapi.yaml"


def _load_contract() -> dict:
    with CONTRACT_PATH.open(encoding="utf-8") as handle:
        return yaml.safe_load(handle)


def _resolve(schema: dict, root: dict) -> dict:
    """Inline a single ``$ref`` to ``#/components/...`` for jsonschema."""
    ref = schema.get("$ref")
    if ref is None:
        return schema
    node = root
    for part in ref.removeprefix("#/").split("/"):
        node = node[part]
    return node


def _dereference(schema: object, root: dict) -> object:
    """Recursively inline ``$ref``s so jsonschema can validate a sub-schema."""
    if isinstance(schema, dict):
        if "$ref" in schema:
            return _dereference(_resolve(schema, root), root)
        return {key: _dereference(value, root) for key, value in schema.items()}
    if isinstance(schema, list):
        return [_dereference(item, root) for item in schema]
    return schema


def _schema_for(contract: dict, path: str, method: str, status_code: str) -> dict:
    response = contract["paths"][path][method]["responses"][status_code]
    return _dereference(response["content"]["application/json"]["schema"], contract)


def _response_schema(contract: dict, status_code: str) -> dict:
    return _schema_for(contract, "/health", "get", status_code)


def test_contract_describes_health() -> None:
    contract = _load_contract()

    health = contract["paths"]["/health"]
    assert "get" in health
    assert {"200", "503"} <= set(health["get"]["responses"])


def test_healthy_payload_matches_contract(tmp_path) -> None:
    contract = _load_contract()
    app = create_app(Settings(database_url=f"sqlite:///{tmp_path / 'contract.db'}"))
    client = TestClient(app)

    response = client.get("/health")

    assert response.status_code == 200
    jsonschema.validate(response.json(), _response_schema(contract, "200"))
    app.state.engine.dispose()


def test_unhealthy_payload_matches_contract(tmp_path) -> None:
    contract = _load_contract()
    app = create_app(Settings(database_url=f"sqlite:///{tmp_path / 'contract.db'}"))
    app.state.engine.dispose()
    app.state.engine = build_engine("sqlite:////nonexistent-dir-for-tests/down.db")
    client = TestClient(app)

    response = client.get("/health")

    assert response.status_code == 503
    jsonschema.validate(response.json(), _response_schema(contract, "503"))
    app.state.engine.dispose()


def test_vehicle_payloads_match_contract(client: TestClient) -> None:
    contract = _load_contract()

    created = client.post(
        "/api/v1/vehicles",
        json={
            "name": "Contract car",
            "make": "Honda",
            "model": "Civic",
            "year": 2021,
        },
    )
    assert created.status_code == 201
    vehicle = created.json()
    jsonschema.validate(vehicle, _schema_for(contract, "/api/v1/vehicles", "post", "201"))

    listed = client.get("/api/v1/vehicles")
    assert listed.status_code == 200
    jsonschema.validate(listed.json(), _schema_for(contract, "/api/v1/vehicles", "get", "200"))

    fetched = client.get(f"/api/v1/vehicles/{vehicle['id']}")
    assert fetched.status_code == 200
    jsonschema.validate(
        fetched.json(),
        _schema_for(contract, "/api/v1/vehicles/{vehicle_id}", "get", "200"),
    )

    patched = client.patch(f"/api/v1/vehicles/{vehicle['id']}", json={"notes": "Updated"})
    assert patched.status_code == 200
    jsonschema.validate(
        patched.json(),
        _schema_for(contract, "/api/v1/vehicles/{vehicle_id}", "patch", "200"),
    )

    archived = client.post(f"/api/v1/vehicles/{vehicle['id']}/archive")
    assert archived.status_code == 200
    jsonschema.validate(
        archived.json(),
        _schema_for(contract, "/api/v1/vehicles/{vehicle_id}/archive", "post", "200"),
    )

    deleted = client.delete(f"/api/v1/vehicles/{vehicle['id']}")
    assert deleted.status_code == 204


def test_fill_up_payloads_match_contract(client: TestClient) -> None:
    contract = _load_contract()

    vehicle = client.post(
        "/api/v1/vehicles",
        json={"name": "Contract car", "make": "Honda", "model": "Civic", "year": 2021},
    ).json()

    created = client.post(
        f"/api/v1/vehicles/{vehicle['id']}/fill-ups",
        json={
            "filled_at": "2026-12-01T10:00:00",
            "odometer_km": 1000,
            "volume_l": 40,
            "price_per_liter": 1.5,
        },
    )
    assert created.status_code == 201
    fill_up = created.json()
    jsonschema.validate(
        fill_up,
        _schema_for(contract, "/api/v1/vehicles/{vehicle_id}/fill-ups", "post", "201"),
    )

    listed = client.get(f"/api/v1/vehicles/{vehicle['id']}/fill-ups")
    assert listed.status_code == 200
    jsonschema.validate(
        listed.json(),
        _schema_for(contract, "/api/v1/vehicles/{vehicle_id}/fill-ups", "get", "200"),
    )

    patched = client.patch(
        f"/api/v1/vehicles/{vehicle['id']}/fill-ups/{fill_up['id']}",
        json={"notes": "Updated"},
    )
    assert patched.status_code == 200
    jsonschema.validate(
        patched.json(),
        _schema_for(
            contract, "/api/v1/vehicles/{vehicle_id}/fill-ups/{fill_up_id}", "patch", "200"
        ),
    )

    deleted = client.delete(f"/api/v1/vehicles/{vehicle['id']}/fill-ups/{fill_up['id']}")
    assert deleted.status_code == 204


def test_maintenance_payloads_match_contract(client: TestClient) -> None:
    contract = _load_contract()

    vehicle = client.post(
        "/api/v1/vehicles",
        json={"name": "Contract car", "make": "Honda", "model": "Civic", "year": 2021},
    ).json()

    created = client.post(
        f"/api/v1/vehicles/{vehicle['id']}/maintenance",
        json={
            "service_type": "oil_change",
            "performed_at": "2026-12-01",
            "odometer_km": 1000,
            "cost": 120,
            "vendor": "Garage",
            "notes": "Synthetic",
            "items": [
                {"name": "Oil", "cost": 80},
                {"name": "Filter", "cost": 40},
            ],
        },
    )
    assert created.status_code == 201
    record = created.json()
    jsonschema.validate(
        record,
        _schema_for(contract, "/api/v1/vehicles/{vehicle_id}/maintenance", "post", "201"),
    )

    listed = client.get(f"/api/v1/vehicles/{vehicle['id']}/maintenance")
    assert listed.status_code == 200
    jsonschema.validate(
        listed.json(),
        _schema_for(contract, "/api/v1/vehicles/{vehicle_id}/maintenance", "get", "200"),
    )

    patched = client.patch(
        f"/api/v1/vehicles/{vehicle['id']}/maintenance/{record['id']}",
        json={"cost": 120},
    )
    assert patched.status_code == 200
    jsonschema.validate(
        patched.json(),
        _schema_for(
            contract,
            "/api/v1/vehicles/{vehicle_id}/maintenance/{record_id}",
            "patch",
            "200",
        ),
    )

    deleted = client.delete(f"/api/v1/vehicles/{vehicle['id']}/maintenance/{record['id']}")
    assert deleted.status_code == 204


def test_maintenance_reminder_payloads_match_contract(client: TestClient) -> None:
    contract = _load_contract()

    vehicle = client.post(
        "/api/v1/vehicles",
        json={"name": "Contract car", "make": "Honda", "model": "Civic", "year": 2021},
    ).json()

    created = client.post(
        f"/api/v1/vehicles/{vehicle['id']}/maintenance-reminders",
        json={
            "service_type": "oil_change",
            "interval_days": 180,
            "interval_km": 10000,
        },
    )
    assert created.status_code == 201
    reminder = created.json()
    jsonschema.validate(
        reminder,
        _schema_for(
            contract,
            "/api/v1/vehicles/{vehicle_id}/maintenance-reminders",
            "post",
            "201",
        ),
    )

    listed = client.get(f"/api/v1/vehicles/{vehicle['id']}/maintenance-reminders")
    assert listed.status_code == 200
    jsonschema.validate(
        listed.json(),
        _schema_for(
            contract,
            "/api/v1/vehicles/{vehicle_id}/maintenance-reminders",
            "get",
            "200",
        ),
    )

    patched = client.patch(
        f"/api/v1/vehicles/{vehicle['id']}/maintenance-reminders/{reminder['id']}",
        json={"interval_days": 365},
    )
    assert patched.status_code == 200
    jsonschema.validate(
        patched.json(),
        _schema_for(
            contract,
            "/api/v1/vehicles/{vehicle_id}/maintenance-reminders/{reminder_id}",
            "patch",
            "200",
        ),
    )

    deleted = client.delete(
        f"/api/v1/vehicles/{vehicle['id']}/maintenance-reminders/{reminder['id']}"
    )
    assert deleted.status_code == 204


def test_sync_payloads_match_contract(client: TestClient) -> None:
    contract = _load_contract()
    vehicle_id = str(uuid.uuid4())
    operation = {
        "operation_id": str(uuid.uuid4()),
        "entity": "vehicle",
        "action": "create",
        "entity_id": vehicle_id,
        "vehicle_id": None,
        "base_revision": None,
        "payload": {
            "name": "Contract sync car",
            "make": "Honda",
            "model": "Civic",
            "year": 2021,
            "license_plate": None,
            "starting_odometer_km": None,
            "notes": None,
        },
    }

    pushed = client.post("/api/v1/sync/push", json={"operations": [operation]})
    assert pushed.status_code == 200, pushed.text
    body = pushed.json()
    jsonschema.validate(body, _schema_for(contract, "/api/v1/sync/push", "post", "200"))
    revision = body["results"][0]["revision"]

    pulled = client.get("/api/v1/sync/pull")
    assert pulled.status_code == 200
    jsonschema.validate(pulled.json(), _schema_for(contract, "/api/v1/sync/pull", "get", "200"))

    stale = client.post(
        "/api/v1/sync/push",
        json={
            "operations": [
                {
                    **operation,
                    "operation_id": str(uuid.uuid4()),
                    "action": "update",
                    "base_revision": 0,
                    "payload": {**operation["payload"], "name": "Changed"},
                }
            ]
        },
    )
    assert stale.status_code == 200
    jsonschema.validate(stale.json(), _schema_for(contract, "/api/v1/sync/push", "post", "200"))
    conflict = stale.json()["results"][0]["conflict"]
    assert conflict is not None
    assert revision is not None

    pulled_with_conflict = client.get("/api/v1/sync/pull")
    jsonschema.validate(
        pulled_with_conflict.json(),
        _schema_for(contract, "/api/v1/sync/pull", "get", "200"),
    )

    resolved = client.post(
        f"/api/v1/sync/conflicts/{conflict['id']}/resolve",
        json={"choice": "server"},
    )
    assert resolved.status_code == 200, resolved.text
    jsonschema.validate(
        resolved.json(),
        _schema_for(
            contract,
            "/api/v1/sync/conflicts/{conflict_id}/resolve",
            "post",
            "200",
        ),
    )


def test_webhook_payload_matches_contract(app, client: TestClient) -> None:
    contract = _load_contract()
    secret = "whsec_" + base64.b64encode(b"contract-webhook-key").decode()
    app.state.settings.clerk_webhook_secret = secret
    body = json.dumps({"type": "user.updated", "data": {"id": "unknown-contract-user"}}).encode()
    timestamp = str(int(time.time()))
    signature = base64.b64encode(
        hmac.new(
            base64.b64decode(secret.removeprefix("whsec_")),
            f"msg_contract.{timestamp}.".encode() + body,
            hashlib.sha256,
        ).digest()
    ).decode()

    response = client.post(
        "/webhooks/clerk",
        content=body,
        headers={
            "content-type": "application/json",
            "svix-id": "msg_contract",
            "svix-timestamp": timestamp,
            "svix-signature": f"v1,{signature}",
        },
    )

    assert response.status_code == 200, response.text
    jsonschema.validate(
        response.json(),
        _schema_for(contract, "/webhooks/clerk", "post", "200"),
    )
    assert contract["paths"]["/webhooks/clerk"]["post"]["security"] == []


def test_account_and_admin_payloads_match_contract(app, client: TestClient) -> None:
    contract = _load_contract()

    me = client.get("/api/v1/me")
    assert me.status_code == 200
    jsonschema.validate(
        me.json(),
        _schema_for(contract, "/api/v1/me", "get", "200"),
    )

    app.state.settings.admin_emails = [me.json()["email"]]

    registration = client.get("/api/v1/admin/registration")
    assert registration.status_code == 200
    jsonschema.validate(
        registration.json(),
        _schema_for(contract, "/api/v1/admin/registration", "get", "200"),
    )

    toggled = client.patch(
        "/api/v1/admin/registration",
        json={"registration_enabled": True},
    )
    assert toggled.status_code == 200
    jsonschema.validate(
        toggled.json(),
        _schema_for(contract, "/api/v1/admin/registration", "patch", "200"),
    )

    invite = client.post("/api/v1/admin/invites")
    assert invite.status_code == 201
    jsonschema.validate(
        invite.json(),
        _schema_for(contract, "/api/v1/admin/invites", "post", "201"),
    )
    assert client.delete(f"/api/v1/admin/invites/{invite.json()['id']}").status_code == 204

    users = client.get("/api/v1/admin/users")
    assert users.status_code == 200
    jsonschema.validate(
        users.json(),
        _schema_for(contract, "/api/v1/admin/users", "get", "200"),
    )

    analytics_event = client.post(
        "/analytics/events",
        json={
            "batch_id": str(uuid.uuid4()),
            "install_id": str(uuid.uuid4()),
            "workspace": "local",
            "events": [
                {
                    "type": "open",
                    "occurred_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
                    "seconds": 0,
                }
            ],
            "snapshot": {"vehicle_count": 1, "odometer_km": 1200},
        },
    )
    assert analytics_event.status_code == 204
    assert "/analytics/events" in contract["paths"]

    analytics = client.get("/api/v1/admin/analytics?days=7")
    assert analytics.status_code == 200
    jsonschema.validate(
        analytics.json(),
        _schema_for(contract, "/api/v1/admin/analytics", "get", "200"),
    )

    patched = client.patch(
        f"/api/v1/admin/users/{me.json()['id']}",
        json={"attachment_quota_bytes": 1024},
    )
    assert patched.status_code == 200
    jsonschema.validate(
        patched.json(),
        _schema_for(
            contract,
            "/api/v1/admin/users/{user_id}",
            "patch",
            "200",
        ),
    )


def test_notification_settings_payload_matches_contract(client: TestClient) -> None:
    contract = _load_contract()

    response = client.get("/api/v1/notifications/settings")

    assert response.status_code == 200
    jsonschema.validate(
        response.json(),
        _schema_for(
            contract,
            "/api/v1/notifications/settings",
            "get",
            "200",
        ),
    )


def test_attachment_payload_matches_contract(
    app,
    client: TestClient,
    tmp_path,
) -> None:
    contract = _load_contract()
    app.state.settings.attachment_storage_dir = str(tmp_path / "attachments")
    vehicle = client.post(
        "/api/v1/vehicles",
        json={"name": "Contract car", "make": "Honda", "model": "Civic", "year": 2021},
    ).json()

    uploaded = client.post(
        f"/api/v1/vehicles/{vehicle['id']}/attachments",
        files={"file": ("receipt.pdf", b"%PDF-1.7\nreceipt", "application/pdf")},
        data={
            "entity_type": "vehicle",
            "entity_id": vehicle["id"],
            "kind": "document",
        },
    )
    assert uploaded.status_code == 201, uploaded.text
    jsonschema.validate(
        uploaded.json(),
        _schema_for(
            contract,
            "/api/v1/vehicles/{vehicle_id}/attachments",
            "post",
            "201",
        ),
    )
