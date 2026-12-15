# 0036. Product analytics dashboard

- Status: Shipped
- Date: 2026-12-15
- Related ADRs: [0033 — Privacy-safe first-party product analytics](../decisions/0033-product-analytics.md)

## Problem

Administrators can see accounts, sync activity, vehicles, and attachment quotas
on `/admin`, but not whether people actually open and use OdoJournal, how much
active time accumulates, how many cars are being logged overall, or the total
odometer represented. These metrics need to cover both account and local
workspaces, be on by default with an easy opt-out, and avoid collecting record
content or personal details.

## Goals

- Give administrators an aggregate analytics section on `/admin` with app
  opens, tracked hours used, active users, total cars, total odometer, and
  daily charts.
- Collect only coarse first-party events from the PWA; never send vehicle
  names, notes, locations, or other record content.
- Keep analytics on by default and add a clear opt-out in Settings that stops
  collection and discards queued events.
- Include local workspaces via an anonymous vehicle/odometer snapshot without
  initializing Clerk or calling `/api/v1`.
- Keep ingestion idempotent, offline-tolerant, and validated against the
  contract.

## Non-goals

- Third-party analytics or advertising trackers.
- Per-user browsing histories, screen-level event funnels, session recording,
  or crash reporting.
- Retroactive deletion of aggregate rows after opting out.
- Showing product analytics outside `/admin` or to non-administrators.
- Syncing analytics preferences across devices.

## Acceptance criteria

- [x] Analytics is on by default (absent `odojournal.analytics` means enabled)
      and can be turned off in Settings → Preferences → Privacy.
- [x] Turning analytics off clears the local queue, stops the active tracker,
      and prevents further events from being queued or sent.
- [x] The client queues `open` and `active` events, flushes them in batches,
      tracks visible active time, and retries later after network failures.
- [x] Local workspace batches include an anonymous snapshot of live vehicle
      count and summed highest odometer, excluding deleted records and
      quarantined fill-ups; account batches omit snapshots.
- [x] `POST /analytics/events` is public, accepts an optional valid bearer
      token to link account installs to users, ignores invalid tokens, is
      idempotent by `batch_id`, and rejects invalid or extra fields.
- [x] `GET /api/v1/admin/analytics` is administrator-only and returns totals
      for opens, active seconds, unique active users (each signed-in account
      once, or each unsigned-in browser install once), cars, odometer, and a
      daily series (days 1–365).
- [x] Admin totals combine server-side account vehicles/odometer with the
      latest local workspace snapshots; account snapshots are ignored.
- [x] `/admin` displays the five metrics and three daily charts (opens, active
      hours, active users) using the existing chart component.
- [x] Caddy and the Vite dev proxy forward `/analytics/*` to the API.
- [x] Settings, admin, contract, API, and migration tests cover the feature.

## API contract delta

- `POST /analytics/events` — public batch ingest; body
  `AnalyticsBatchCreate` (batch/install UUIDs, workspace, 1–100 coarse events
  of type `open`, `active`, or `identify`, optional local snapshot); returns
  `204`; invalid bodies return `422`.
- `GET /api/v1/admin/analytics?days=30` — administrator-only; returns
  `AdminAnalytics` with `range_days`, `generated_at`, `totals`, and `daily`
  (`date`, `opens`, `active_seconds`, `active_users` for each UTC day).
- Documented in `docs/openapi.yaml` and covered by contract tests.

## Data and migration notes

Alembic revision `0016_product_analytics` adds three portable tables:

- `analytics_installs` — one row per client install id, workspace
  (`local`/`account`), optional `user_id` (`ON DELETE SET NULL`), latest local
  snapshot (`vehicle_count`, `odometer_km`), and first/last seen timestamps.
- `analytics_daily` — per-install, per-UTC-day `opens` and `active_seconds`
  rollups with workspace and optional user id.
- `analytics_batches` — processed batch ids retained for two days for
  idempotent retries.

No existing tables are altered.

## Verification

- Backend: ingest idempotency, validation, invalid-token tolerance, account
  linking, admin aggregation (including server inventory and local snapshots),
  non-admin denial, migration table creation, and OpenAPI contract tests.
- Frontend: opt-out default/queue clearing, batch payload and auth header,
  local snapshot calculation with quarantined/deleted exclusions, offline
  retention and 4xx dropping, session open/active tracking, Settings toggle,
  and Admin page totals/charts rendering.
- Full `./scripts/check.sh` plus `python3 scripts/check_docs.py`.

## Open questions

- Should previously received aggregate rows be purged after a retention window,
  or is indefinite anonymous aggregation acceptable?
- Should the admin dashboard gain a day-range picker (7/30/90 days) in a later
  pass? The endpoint already accepts `days`.
