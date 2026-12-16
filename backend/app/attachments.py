"""Server-side attachment metadata, content, and quota enforcement."""

from __future__ import annotations

import hashlib
import os
from pathlib import Path, PurePath
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    Response,
    UploadFile,
    status,
)
from fastapi.responses import FileResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.access import get_vehicle_access, require_write
from app.auth import get_current_user
from app.config import Settings, get_settings
from app.db import get_session
from app.models import (
    Attachment,
    FillUp,
    MaintenanceRecord,
    User,
    utcnow,
)
from app.revisions import next_revision
from app.schemas import (
    AttachmentEntityType,
    AttachmentKind,
    AttachmentList,
    AttachmentRead,
)

router = APIRouter(prefix="/api/v1", tags=["attachments"])

SessionDependency = Annotated[Session, Depends(get_session)]
SettingsDependency = Annotated[Settings, Depends(get_settings)]
UserDependency = Annotated[User, Depends(get_current_user)]

MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024
MAX_PROCESSED_IMAGE_BYTES = 5 * 1024 * 1024
MAX_FILENAME_LENGTH = 255
MAX_CAPTION_LENGTH = 200
# Multipart framing and metadata fields need some slack over the file cap.
MAX_ATTACHMENT_REQUEST_BYTES = MAX_ATTACHMENT_BYTES + 1024 * 1024
SNIFF_BYTES = 16


def _sniff(data: bytes) -> tuple[str, str] | None:
    """Return ``(mime_type, extension)`` from magic bytes, never the filename."""
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg", "jpg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png", "png"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp", "webp"
    if data.startswith(b"%PDF-"):
        return "application/pdf", "pdf"
    return None


def _filename(value: str | None) -> str:
    name = PurePath(value or "attachment").name.strip()
    return (name or "attachment")[:MAX_FILENAME_LENGTH]


def _storage_path(settings: Settings, sha256: str) -> Path:
    root = Path(settings.attachment_storage_dir)
    root.mkdir(parents=True, exist_ok=True)
    return root / sha256


def _vehicle_for_entity(
    session: Session,
    vehicle_id: UUID,
    entity_type: AttachmentEntityType,
    entity_id: UUID,
) -> None:
    """Reject an entity that is not a live child of the path vehicle."""
    if entity_type is AttachmentEntityType.vehicle:
        if entity_id != vehicle_id:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="The vehicle attachment must target this vehicle.",
            )
        return
    model = FillUp if entity_type is AttachmentEntityType.fill_up else MaintenanceRecord
    record = session.get(model, entity_id)
    if record is None or record.vehicle_id != vehicle_id or record.deleted_at is not None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="The attachment target is not available on this vehicle.",
        )


def _quota_usage(session: Session, user_id: UUID) -> int:
    return int(
        session.scalar(
            select(func.coalesce(func.sum(Attachment.size_bytes), 0)).where(
                Attachment.owner_id == user_id,
                Attachment.deleted_at.is_(None),
            )
        )
        or 0
    )


@router.get(
    "/vehicles/{vehicle_id}/attachments",
    response_model=AttachmentList,
)
def list_attachments(
    vehicle_id: UUID,
    user: UserDependency,
    session: SessionDependency,
) -> AttachmentList:
    """List live attachment metadata for a vehicle the user can read."""
    get_vehicle_access(session, user, vehicle_id)
    entries = session.scalars(
        select(Attachment)
        .where(
            Attachment.vehicle_id == vehicle_id,
            Attachment.deleted_at.is_(None),
        )
        .order_by(Attachment.created_at.desc(), Attachment.id)
    )
    return AttachmentList(items=list(entries))


async def _read_bounded_upload(file: UploadFile) -> tuple[bytes, str]:
    """Sniff and read an upload without loading more than its size cap."""
    head = await file.read(SNIFF_BYTES)
    if not head:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="The attachment is empty.",
        )
    sniffed = _sniff(head)
    if sniffed is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Only JPEG, PNG, WebP, or PDF files are accepted.",
        )
    mime_type, _extension = sniffed
    cap = MAX_PROCESSED_IMAGE_BYTES if mime_type.startswith("image/") else MAX_ATTACHMENT_BYTES
    if len(head) > cap:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="The attachment exceeds its size limit.",
        )
    chunks = [head]
    total = len(head)
    while total <= cap:
        chunk = await file.read(min(64 * 1024, cap + 1 - total))
        if not chunk:
            break
        chunks.append(chunk)
        total += len(chunk)
    if total > cap:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="The attachment exceeds its size limit.",
        )
    return b"".join(chunks), mime_type


@router.post(
    "/vehicles/{vehicle_id}/attachments",
    response_model=AttachmentRead,
    status_code=status.HTTP_201_CREATED,
    max_body_size=MAX_ATTACHMENT_REQUEST_BYTES,
    form_limits={"max_fields": 16, "max_files": 1, "max_part_size": 64 * 1024},
)
async def upload_attachment(
    vehicle_id: UUID,
    user: UserDependency,
    session: SessionDependency,
    settings: SettingsDependency,
    file: Annotated[UploadFile, File()],
    entity_type: Annotated[AttachmentEntityType, Form()],
    entity_id: Annotated[UUID, Form()],
    kind: Annotated[AttachmentKind, Form()],
    attachment_id: Annotated[UUID | None, Form(alias="id")] = None,
    caption: Annotated[str | None, Form()] = None,
    sha256: Annotated[str | None, Form()] = None,
    width: Annotated[int | None, Form()] = None,
    height: Annotated[int | None, Form()] = None,
) -> Attachment:
    """Store attachment metadata and content after validating scope and quota."""
    require_write(get_vehicle_access(session, user, vehicle_id))
    _vehicle_for_entity(session, vehicle_id, entity_type, entity_id)

    if attachment_id is not None:
        existing = session.get(Attachment, attachment_id)
        if existing is not None:
            if existing.owner_id != user.id or existing.vehicle_id != vehicle_id:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Attachment not found",
                )
            if existing.deleted_at is not None:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="This attachment was deleted.",
                )
            return existing

    data, mime_type = await _read_bounded_upload(file)

    digest = hashlib.sha256(data).hexdigest()
    if sha256 is not None and sha256.strip().lower() != digest:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="The attachment hash does not match its content.",
        )

    stored_user = session.get(User, user.id)
    if stored_user is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")
    if _quota_usage(session, stored_user.id) + len(data) > stored_user.attachment_quota_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="The attachment quota is full.",
        )

    path = _storage_path(settings, digest)
    if not path.exists():
        temp = path.with_name(f"{digest}.{uuid4().hex}.tmp")
        temp.write_bytes(data)
        os.replace(temp, path)

    clean_caption = caption.strip()[:MAX_CAPTION_LENGTH] if caption else None
    attachment = Attachment(
        id=attachment_id,
        owner_id=stored_user.id,
        vehicle_id=vehicle_id,
        entity_type=entity_type.value,
        entity_id=entity_id,
        kind=kind.value,
        filename=_filename(file.filename),
        mime_type=mime_type,
        size_bytes=len(data),
        sha256=digest,
        width=width if width is not None and width >= 0 else None,
        height=height if height is not None and height >= 0 else None,
        caption=clean_caption or None,
        revision=next_revision(session),
    )
    session.add(attachment)
    session.commit()
    session.refresh(attachment)
    return attachment


@router.get("/attachments/{attachment_id}/content")
def download_attachment(
    attachment_id: UUID,
    user: UserDependency,
    session: SessionDependency,
    settings: SettingsDependency,
) -> FileResponse:
    """Stream attachment content after checking the vehicle access scope."""
    attachment = session.get(Attachment, attachment_id)
    if attachment is None or attachment.deleted_at is not None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attachment not found")
    get_vehicle_access(session, user, attachment.vehicle_id)
    path = _storage_path(settings, attachment.sha256)
    if not path.is_file():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Attachment content is missing.",
        )
    return FileResponse(
        path,
        media_type=attachment.mime_type,
        filename=attachment.filename,
        content_disposition_type="inline",
    )


@router.delete(
    "/attachments/{attachment_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
)
def delete_attachment(
    attachment_id: UUID,
    user: UserDependency,
    session: SessionDependency,
    settings: SettingsDependency,
) -> Response:
    """Tombstone an attachment and reclaim content when it is the last live ref."""
    attachment = session.get(Attachment, attachment_id)
    if attachment is None or attachment.deleted_at is not None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attachment not found")
    require_write(get_vehicle_access(session, user, attachment.vehicle_id))
    sha256 = attachment.sha256
    attachment.deleted_at = utcnow()
    attachment.updated_at = utcnow()
    attachment.revision = next_revision(session)
    session.flush()
    remaining = session.scalar(
        select(func.count())
        .select_from(Attachment)
        .where(
            Attachment.sha256 == sha256,
            Attachment.deleted_at.is_(None),
        )
    )
    session.commit()
    if not remaining:
        path = _storage_path(settings, sha256)
        if path.is_file():
            path.unlink(missing_ok=True)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
