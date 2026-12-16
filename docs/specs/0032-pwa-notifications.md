# 0032. PWA notifications

- Status: In progress
- Date: 2026-12-12
- Related ADRs: [0031 — In-process notification scheduler with web push and optional email](../decisions/0031-notification-scheduler-and-delivery.md),
  [0013 — Maintenance reminders are derived](../decisions/0013-derived-maintenance-reminders.md),
  [0029 — Single-host Podman deployment](../decisions/0029-single-host-podman-deployment.md)

## Problem

Reminders and their due state are only visible when someone opens OdoJournal. A due
or overdue service is easy to miss on a phone, and a weekly summary of the
garage requires remembering to check the app. OdoJournal has no browser push,
service-worker notification handlers, or email delivery.

## Goals

- Send a **daily digest** of due-soon, due, and overdue service reminders to
  account workspaces at an account-chosen local hour.
- Add an optional **weekly summary** on Mondays in the same digest, covering
  due/overdue counts and the next upcoming services.
- Deliver through **web push per device** and optionally **email per account**.
- Keep email off by default and only send when the server has SMTP configured
  and the account has opted in.
- Let each device enable/disable push independently, and let the account set
  its digest hour, timezone, due reminders, weekly summary, and email opt-in.
- Provide a **Send test notification** action so setup can be verified.
- Add service-worker `push` and `notificationclick` handlers that open the
  relevant Service or vehicle screen.
- Generate VAPID keys through environment configuration; leave push disabled
  when they are absent.

## Non-goals

- Server push or email for a local-only workspace. Web push needs the account
  sync service; local mode uses foreground in-app/device alerts instead
  ([spec 0039](0039-local-reminder-alerts.md)).
- Per-reminder thresholds, quiet hours per reminder, or multiple reminders for
  one service type.
- SMS, native mobile push, or a third-party notification service.
- Background sync while the PWA is closed beyond what Web Push provides.
- Full email templates, marketing email, or email for sync conflicts.
- Per-device email settings; email is one account-wide opt-in.

## Acceptance criteria

- [x] Settings has a **Notifications** area showing browser permission,
      per-device push state, digest hour, timezone, due-reminder and weekly
      toggles, email availability/opt-in, and a test action.
- [ ] Enabling push asks for notification permission only from a user gesture,
      subscribes with the server VAPID key, and stores the subscription.
- [ ] Disabling push unsubscribes the browser and removes that device's
      subscription; other devices are unaffected.
- [x] Push and email default off until the user opts in. Email is disabled in
      the UI when SMTP is not configured.
- [x] The daily digest sends at most once per account per local date, at the
      chosen hour, and only contains due-soon, due, or overdue reminders.
- [x] The Monday weekly summary includes due/overdue counts and the nearest
      upcoming services, and is sent at most once per local date.
- [ ] A digest with nothing due and no weekly summary is not sent.
- [ ] Push payloads open `/service` or the relevant vehicle screen when a
      notification is clicked; the service worker focuses an existing window
      when possible.
- [ ] Expired or gone push subscriptions are removed after a 404/410 from the
      push service.
- [x] `POST /api/v1/notifications/test` sends to the caller's active channels
      and reports how many push subscriptions and emails were attempted.
- [x] Local workspaces make no push or email calls and explain that push and
      email need an account; foreground reminder alerts are covered by
      [spec 0039](0039-local-reminder-alerts.md).
- [x] Existing API clients and sync are unaffected.

## API contract delta

- `GET /api/v1/notifications/settings` — account digest settings, channel
  availability, VAPID public key, and whether SMTP is configured.
- `PATCH /api/v1/notifications/settings` — `digest_hour` (0–23), `timezone`
  (IANA name), `notify_due`, `notify_weekly`, `email_notifications`.
- `POST /api/v1/notifications/subscriptions` — `{endpoint, keys: {p256dh,
  auth}, user_agent?}`; upserts the caller's device subscription.
- `DELETE /api/v1/notifications/subscriptions` — `{endpoint}`; removes that
  device subscription for the caller.
- `POST /api/v1/notifications/test` — sends a test push/email and returns
  `{push: n, email: bool}`.

All endpoints require authentication. `docs/openapi.yaml` is updated in the
implementation change.

## Data and migration notes

- Add `push_subscriptions`: `id`, `user_id` (cascade), `endpoint` (unique),
  `p256dh`, `auth`, `user_agent`, `created_at`, `updated_at`,
  `last_success_at`, `failure_count`.
- Add user columns: `notification_timezone` (default `UTC`),
  `notification_hour` (default `8`, 0–23), `notify_due` (default true),
  `notify_weekly` (default true), `email_notifications` (default false),
  `last_digest_on`, `last_weekly_on`.
- One Alembic revision, portable across SQLite and PostgreSQL.
- New settings: `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, and
  optional `SMTP_*` values. Empty VAPID keys disable push; empty SMTP host
  disables email.

## Verification

- Backend unit tests for due-state derivation, digest content, local-hour
  gating, weekly Monday behavior, deduplication, and subscription cleanup.
- API contract tests for settings, subscriptions, test notification, and
  authentication/ownership.
- SMTP tests use a mocked sender; no live mail in CI.
- Frontend tests for permission/denial, subscribe/unsubscribe payloads,
  Settings states, and local-mode explanation.
- Service-worker handlers verified with `npm run build && npm run preview` and
  a real push (or DevTools push simulation).
- Full `./scripts/check.sh`.

## Open questions

- Should the weekly summary later include spend or only service work? This
  version includes due/overdue counts and upcoming services.
- Should digest delivery be skipped on days with no due work when the weekly
  summary is enabled? Yes; a weekly summary is still sent when there are
  vehicles but no due work.
