"""Server attachment upload/download, access, dedupe, and quota tests."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path
from uuid import UUID, uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select

from app.models import Attachment, User, VehicleMember


def _vehicle(client: TestClient) -> dict:
    response = client.post(
        "/api/v1/vehicles",
        json={"name": "Daily", "make": "Toyota", "model": "Corolla", "year": 2020},
    )
    assert response.status_code == 201, response.text
    return response.json()


def _pdf(marker: str = "one") -> bytes:
    return f"%PDF-1.4\n% {marker}\n".encode()


def _upload(
    client: TestClient,
    vehicle_id: str,
    data: bytes = _pdf(),
    *,
    filename: str = "receipt.pdf",
    mime: str = "application/pdf",
    **fields: object,
):
    form = {
        "entity_type": "vehicle",
        "entity_id": vehicle_id,
        "kind": "document",
        **{key: value for key, value in fields.items() if value is not None},
    }
    return client.post(
        f"/api/v1/vehicles/{vehicle_id}/attachments",
        files={"file": (filename, data, mime)},
        data=form,
    )


def test_upload_list_download_and_delete(
    app: FastAPI,
    client: TestClient,
    tmp_path: Path,
) -> None:
    app.state.settings.attachment_storage_dir = str(tmp_path / "attachments")
    vehicle = _vehicle(client)

    uploaded = _upload(client, vehicle["id"], caption="Garage receipt")
    assert uploaded.status_code == 201, uploaded.text
    body = uploaded.json()
    assert body["vehicle_id"] == vehicle["id"]
    assert body["entity_type"] == "vehicle"
    assert body["mime_type"] == "application/pdf"
    assert body["caption"] == "Garage receipt"
    assert body["size_bytes"] == len(_pdf())
    assert body["server_revision"] > 0

    listed = client.get(f"/api/v1/vehicles/{vehicle['id']}/attachments")
    assert listed.status_code == 200
    assert [entry["id"] for entry in listed.json()["items"]] == [body["id"]]

    content = client.get(f"/api/v1/attachments/{body['id']}/content")
    assert content.status_code == 200
    assert content.content == _pdf()
    assert content.headers["content-type"].startswith("application/pdf")

    deleted = client.delete(f"/api/v1/attachments/{body['id']}")
    assert deleted.status_code == 204
    assert client.get(f"/api/v1/attachments/{body['id']}/content").status_code == 404
    assert client.get(f"/api/v1/vehicles/{vehicle['id']}/attachments").json()["items"] == []


def test_upload_validates_entity_magic_hash_and_quota(
    app: FastAPI,
    client: TestClient,
    make_user: Callable[..., User],
    act_as: Callable[[User], None],
    tmp_path: Path,
) -> None:
    app.state.settings.attachment_storage_dir = str(tmp_path / "attachments")
    user = make_user(subject="attach-user", email="attach-user@example.com")
    act_as(user)
    vehicle = _vehicle(client)

    wrong_entity = _upload(client, vehicle["id"], entity_id=str(uuid4()))
    assert wrong_entity.status_code == 422

    invalid = _upload(client, vehicle["id"], b"not a file", filename="x.pdf")
    assert invalid.status_code == 422

    wrong_hash = _upload(client, vehicle["id"], sha256="0" * 64)
    assert wrong_hash.status_code == 422

    with app.state.session_factory() as session:
        stored = session.get(User, user.id)
        assert stored is not None
        stored.attachment_quota_bytes = 5
        session.commit()

    over_quota = _upload(client, vehicle["id"])
    assert over_quota.status_code == 413


def test_attachment_access_is_scoped_to_the_vehicle(
    app: FastAPI,
    client: TestClient,
    make_user: Callable[..., User],
    act_as: Callable[[User], None],
    tmp_path: Path,
) -> None:
    app.state.settings.attachment_storage_dir = str(tmp_path / "attachments")
    owner = make_user(subject="attach-owner", email="attach-owner@example.com")
    viewer = make_user(subject="attach-viewer", email="attach-viewer@example.com")
    outsider = make_user(subject="attach-outsider", email="attach-outsider@example.com")
    act_as(owner)
    vehicle = _vehicle(client)
    uploaded = _upload(client, vehicle["id"])
    assert uploaded.status_code == 201
    attachment_id = uploaded.json()["id"]
    with app.state.session_factory() as session:
        session.add(
            VehicleMember(
                vehicle_id=UUID(vehicle["id"]),
                user_id=viewer.id,
                role="viewer",
            )
        )
        session.commit()

    act_as(viewer)
    assert client.get(f"/api/v1/vehicles/{vehicle['id']}/attachments").status_code == 200
    assert client.get(f"/api/v1/attachments/{attachment_id}/content").status_code == 200
    assert _upload(client, vehicle["id"]).status_code == 403

    act_as(outsider)
    assert client.get(f"/api/v1/vehicles/{vehicle['id']}/attachments").status_code == 404
    assert client.get(f"/api/v1/attachments/{attachment_id}/content").status_code == 404


def test_identical_content_is_stored_once_and_reclaimed_last(
    app: FastAPI,
    client: TestClient,
    tmp_path: Path,
) -> None:
    storage = tmp_path / "attachments"
    app.state.settings.attachment_storage_dir = str(storage)
    vehicle = _vehicle(client)
    first = _upload(client, vehicle["id"], _pdf("same"))
    second = _upload(client, vehicle["id"], _pdf("same"), filename="second.pdf")
    assert first.status_code == 201 and second.status_code == 201
    sha = first.json()["sha256"]
    assert (storage / sha).is_file()

    assert client.delete(f"/api/v1/attachments/{first.json()['id']}").status_code == 204
    assert (storage / sha).is_file()
    assert client.delete(f"/api/v1/attachments/{second.json()['id']}").status_code == 204
    assert not (storage / sha).exists()
    with app.state.session_factory() as session:
        live = session.scalars(select(Attachment).where(Attachment.deleted_at.is_(None))).all()
        assert live == []


def test_upload_rejects_an_image_over_the_processed_cap(
    app: FastAPI,
    client: TestClient,
    tmp_path: Path,
) -> None:
    app.state.settings.attachment_storage_dir = str(tmp_path / "attachments")
    vehicle = _vehicle(client)
    oversized = b"\xff\xd8\xff" + b"a" * (5 * 1024 * 1024)
    response = _upload(
        client,
        vehicle["id"],
        oversized,
        filename="huge.jpg",
        mime="image/jpeg",
    )
    assert response.status_code == 413
