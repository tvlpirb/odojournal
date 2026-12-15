"""Authenticate requests with a managed provider's JWT (ADR 0012).

Clerk issues the access token; this module verifies its signature against the
provider's JWKS and maps its subject to a local ``User``. The first account to
sign in claims any legacy rows that predate ownership (``owner_id IS NULL``).
"""

from __future__ import annotations

import logging
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Any

import jwt
from fastapi import APIRouter, Depends, Header, HTTPException, Response, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import PyJWKClient
from sqlalchemy import delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.access import bump_user_access_versions
from app.config import Settings, get_settings
from app.db import get_session
from app.models import (
    Attachment,
    DeletedAccount,
    SyncConflict,
    SyncOperation,
    User,
    Vehicle,
    VehicleMember,
)
from app.registration import (
    INVITE_HEADER,
    LEGACY_INVITE_HEADER,
    InviteCodeRejected,
    claim_invite,
    registration_enabled,
)
from app.schemas import CurrentUser

logger = logging.getLogger(__name__)

bearer_scheme = HTTPBearer(auto_error=False)

# Clerk session tokens live for 60 seconds. A few seconds of clock drift on the
# API host must not invalidate an otherwise fresh token.
JWT_CLOCK_LEEWAY_SECONDS = 30

SettingsDependency = Annotated[Settings, Depends(get_settings)]
SessionDependency = Annotated[Session, Depends(get_session)]

router = APIRouter(prefix="/api/v1", tags=["account"])


@lru_cache(maxsize=4)
def _jwks_client(url: str) -> PyJWKClient:
    return PyJWKClient(url)


def _unauthorized(detail: str = "Not authenticated") -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail=detail,
        headers={"WWW-Authenticate": "Bearer"},
    )


def _registration_forbidden(detail: str) -> HTTPException:
    return HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)


def verify_token(token: str, settings: Settings) -> dict[str, Any]:
    """Verify a bearer token against the provider and return its claims."""
    issuer = settings.resolved_issuer()
    if not issuer:
        logger.error("Rejecting request: set CLERK_ISSUER or VITE_CLERK_PUBLISHABLE_KEY")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Authentication is not configured.",
        )

    try:
        signing_key = _jwks_client(settings.resolved_jwks_url()).get_signing_key_from_jwt(token)
        claims: dict[str, Any] = jwt.decode(
            token,
            signing_key.key,
            algorithms=["RS256"],
            issuer=issuer,
            options={"verify_aud": False},
            leeway=JWT_CLOCK_LEEWAY_SECONDS,
        )
    except jwt.PyJWTError as error:
        # Warning level: the default log level hides INFO, and a rejected token
        # is the first thing to check when sign-in appears to loop.
        logger.warning("Rejected token (expected issuer %s): %s", issuer, error)
        raise _unauthorized("Invalid or expired token") from error
    except Exception as error:  # JWKS fetch/parse failures
        logger.warning("Could not verify token: %s", error)
        raise _unauthorized("Could not verify token") from error

    if not claims.get("sub"):
        raise _unauthorized("Token has no subject")
    return claims


def get_current_claims(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_scheme)],
    settings: SettingsDependency,
) -> dict[str, Any]:
    """Verify the bearer token and return its claims."""
    if credentials is None:
        raise _unauthorized()
    return verify_token(credentials.credentials, settings)


def _claimed_email(claims: dict[str, Any]) -> str | None:
    """Return a usable email claim; Clerk omits it unless configured."""
    value = claims.get("email")
    if value is None:
        return None
    email = str(value).strip()
    return email or None


def _sync_claimed_email(session: Session, user: User, claims: dict[str, Any]) -> None:
    """Replace a placeholder email with a verified token claim.

    Only placeholder rows are upgraded. Once an account has a real address,
    Clerk webhooks are the source of truth, so an older token cannot overwrite
    a newer profile change. A unique-email collision leaves the old value.
    """
    email = _claimed_email(claims)
    if email is None or email == user.email:
        return
    if not user.email.lower().endswith("@users.invalid"):
        return
    user.email = email
    try:
        session.commit()
    except IntegrityError:
        session.rollback()


def get_current_user(
    claims: Annotated[dict[str, Any], Depends(get_current_claims)],
    session: SessionDependency,
    settings: SettingsDependency,
    invite_code: Annotated[str | None, Header(alias=INVITE_HEADER)] = None,
    legacy_invite_code: Annotated[str | None, Header(alias=LEGACY_INVITE_HEADER)] = None,
) -> User:
    """Return the local user for the token, creating it on first sign-in.

    Existing accounts always pass. A new account is provisioned while
    registration is open, or with a valid single-use invite when it is closed
    (ADR 0026). The invite header is ignored for existing accounts.
    """
    subject = str(claims["sub"])
    user = session.scalar(select(User).where(User.provider_subject == subject))
    if user is not None:
        _sync_claimed_email(session, user, claims)
        return user

    # A token can outlive the Clerk account. Never recreate a deleted subject.
    if session.get(DeletedAccount, subject) is not None:
        raise _unauthorized("This account has been deleted.")

    invite = None
    if not registration_enabled(session):
        supplied_code = invite_code or legacy_invite_code
        if not supplied_code:
            raise _registration_forbidden("Registration is closed. An invite code is required.")
        try:
            invite = claim_invite(session, supplied_code)
        except InviteCodeRejected as error:
            raise _registration_forbidden(
                "That invite code is invalid, used, or revoked."
            ) from error

    user = User(
        provider_subject=subject,
        email=_claimed_email(claims) or f"{subject}@users.invalid",
        display_name=claims.get("name"),
        attachment_quota_bytes=settings.default_attachment_quota_bytes,
    )
    session.add(user)
    try:
        session.flush()
    except IntegrityError as error:
        session.rollback()
        logger.warning("Could not provision %s: %s", subject, error)
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this identity or email already exists.",
        ) from error
    if invite is not None:
        invite.used_by_id = user.id

    # The very first account adopts any pre-ownership data. Its access scope
    # changed, so a device that already synced under this account resyncs.
    user_count = session.scalar(select(func.count()).select_from(User))
    if user_count == 1:
        session.execute(update(Vehicle).where(Vehicle.owner_id.is_(None)).values(owner_id=user.id))
        user.access_version = (user.access_version or 0) + 1

    session.commit()
    session.refresh(user)
    return user


CurrentUserDependency = Annotated[User, Depends(get_current_user)]


@router.get("/me", response_model=CurrentUser)
def read_current_user(user: CurrentUserDependency, settings: SettingsDependency) -> CurrentUser:
    """Return the signed-in account and its quota/admin status."""
    return CurrentUser(
        id=user.id,
        email=user.email,
        display_name=user.display_name,
        is_admin=settings.is_admin_identity(user.email, user.provider_subject),
        attachment_quota_bytes=user.attachment_quota_bytes,
        last_sync_at=user.last_sync_at,
    )


@router.delete(
    "/account/data",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
)
def clear_account_data(
    user: CurrentUserDependency,
    session: SessionDependency,
    settings: SettingsDependency,
) -> Response:
    """Hard-delete the signed-in account's data and reset other devices.

    The account, profile, invites, registration policy, and admin settings are
    kept. The access-version bump makes every other device prune its local
    scope on the next pull.
    """
    hashes = set(session.scalars(select(Attachment.sha256).where(Attachment.owner_id == user.id)))
    member_ids = set(
        session.scalars(
            select(VehicleMember.user_id)
            .join(Vehicle, Vehicle.id == VehicleMember.vehicle_id)
            .where(Vehicle.owner_id == user.id)
        )
    )
    bump_user_access_versions(session, member_ids - {user.id})
    session.execute(delete(Vehicle).where(Vehicle.owner_id == user.id))
    session.execute(delete(VehicleMember).where(VehicleMember.user_id == user.id))
    session.execute(delete(Attachment).where(Attachment.owner_id == user.id))
    session.execute(delete(SyncOperation).where(SyncOperation.user_id == user.id))
    session.execute(delete(SyncConflict).where(SyncConflict.user_id == user.id))
    session.execute(
        update(User)
        .where(User.id == user.id)
        .values(
            access_version=User.access_version + 1,
            last_sync_at=None,
        )
    )
    session.commit()
    for sha256 in hashes:
        live = session.scalar(
            select(func.count())
            .select_from(Attachment)
            .where(
                Attachment.sha256 == sha256,
                Attachment.deleted_at.is_(None),
            )
        )
        if not live:
            Path(settings.attachment_storage_dir, sha256).unlink(missing_ok=True)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
