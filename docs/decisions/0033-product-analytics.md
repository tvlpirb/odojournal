# 0033. Privacy-safe first-party product analytics

- Status: Accepted
- Date: 2026-12-15
- Supersedes: —
- Superseded by: —

## Context

Administrators want to understand product usage on `/admin`: app opens, tracked
active time, active accounts/installs, how many cars are logged, and the total
odometer across logged cars, with charts over time. The product is local-first:
a local workspace normally initializes no Clerk client and makes no API calls.
That rule must stay true for data sync while still allowing aggregate usage
measurement, and the measurement must be lightweight and easy to opt out of.

Third-party analytics scripts add another data processor, can be blocked by
content blockers, and do not know about local IndexedDB workspaces. The API
already has a SQLite database, admin authentication, and an OpenAPI contract, so
a small first-party event endpoint keeps collection and reporting together.

## Decision

- **Opt-out by default.** Product analytics is enabled on first launch and can
  be turned off in Settings under **Preferences → Privacy**. The per-device
  preference is stored in localStorage as `odojournal.analytics` (`off` when
  disabled). Turning it off immediately stops collection, dismisses the active
  session, and discards queued events. Existing aggregate rows already received
  are not retroactively deleted; a random install id cannot authenticate a
  deletion request.
- **Coarse data only.** The client sends only event type (`open` or `active`),
  UTC timestamp, and active seconds (0–3600), plus a random install id and a
  random batch id. Vehicle names, makes, models, plates, notes, locations,
  stations, costs, attachment content, email addresses, and profile fields are
  never sent. Account installs attach the verified Clerk user id when a valid
  bearer token is present; local installs stay anonymous.
- **Local workspace snapshot.** Local workspaces have no server rows, so a
  local batch also carries a rough snapshot: live vehicle count and the sum of
  each live vehicle's highest recorded odometer (km), excluding deleted records
  and quarantined fill-ups. Account snapshots are ignored; server-side vehicles,
  fill-ups, and maintenance are authoritative for account cars and odometer.
- **Narrow local-mode exception.** Local mode still does not initialize Clerk
  and still never calls `/api/v1`. With analytics enabled it may send coarse
  batches to the top-level public endpoint `POST /analytics/events` without
  credentials. This is an explicit exception to the local-mode no-API rule and
  changes no workspace reads, writes, or sync behavior.
- **Resilient batching.** The client queues events in localStorage (bounded to
  200), flushes at most 100 per request every 60 seconds and on visibility
  changes, and uses `keepalive` on unload. Network failures keep the queue;
  permanently rejected 4xx batches are dropped so they cannot block later
  batches. Active time counts only while the document is visible and caps
  each accumulate step at five minutes to avoid sleep-time inflation.
- **Server model and retention.** Three portable tables store installs, daily
  UTC rollups, and processed batch ids for idempotency. Batch receipts older
  than two days are pruned on ingest. Deleting an account sets
  `user_id` to null via `ON DELETE SET NULL`, leaving only anonymous aggregate
  rows. `GET /api/v1/admin/analytics?days=1..365` is administrator-only and
  returns all-time opens and active seconds, unique active users in the
  window (distinct signed-in accounts, or one per unsigned-in browser
  install; an install's earlier sign-in-screen/local rows follow its linked
  account once it signs in), total cars, total odometer, and one daily series
  with zero-filled missing days. A signed-in client sends an `identify` event
  to link the install without adding usage.
- **Admin dashboard.** `/admin` shows five totals (opens, hours used, active
  users, cars, total odometer) and three daily charts (opens, active hours,
  active users). `/analytics/events` is routed to the API by Caddy and the Vite
  dev proxy beside `/api`, `/health`, and `/webhooks`.

## Consequences

- Administrators get useful usage trends without a third-party tracker.
- Local workspaces can participate without breaking the no-Clerk/no-sync rule,
  at the cost of one documented, opt-out public endpoint.
- Counts are approximate: local snapshots can outlive uninstalled devices until
  overwritten, and a lost response after a successful batch may double-count
  that batch.
- Privacy copy in Settings must stay honest about what is sent, and future
  product metrics must be added to the event schema deliberately rather than
  attaching arbitrary metadata.

## Alternatives considered

- **Third-party analytics SaaS** — rejected: adds a processor, requires a
  script in the local-first shell, and lacks local-workspace visibility.
- **Account workspaces only** — rejected: excludes local-first users and
  undercounts open/time metrics; the owner asked for product-wide metrics.
- **Server-derived totals only** — rejected: the server can count vehicles and
  odometer but cannot observe app opens, active hours, or active local users.
- **Opt-in-only collection** — rejected by the product owner; default-on with a
  clear Settings opt-out was explicitly requested.
