# Changelog

All notable changes to OdoJournal are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). The repository-root
`VERSION` file is the source of truth; `scripts/version.py` synchronises it.

## [1.19.0] - 2026-12-18

### Added

- Local workspaces now show backup confidence in Settings (last full backup
  age, record count, and changes since) with a foreground backup nudge offering
  **Back up now** or a seven-day snooze. New fill-ups prefill station and price
  from the previous fill-up. The PWA manifest adds **Log fill-up**, **Log
  service**, and **Add vehicle** shortcuts.

### Fixed

- Local writes now broadcast across open tabs through `BroadcastChannel` (with
  a localStorage storage-event fallback), refreshing queries and in-app alerts
  in other tabs. Full-workspace exports record backup metadata for the backup
  summary.

## [1.18.1] - 2026-12-16

### Added

- Added a Playwright WebKit smoke suite for desktop Safari and an iPhone
  viewport, run in CI against the production build, covering local-workspace
  persistence, offline service-worker loading, blocked storage, form sizing,
  and CSV downloads (spec 0040).

### Fixed

- Blocked IndexedDB or quota failures now surface actionable storage messages
  and failed opens retry instead of staying cached; local workspace reloads
  refresh data from IndexedDB instead of serving a stale persisted query
  snapshot.
- Safari downloads delay object-URL revocation, iOS backup exports offer the
  native share sheet with a download fallback, and Web Push subscriptions
  refresh through `pushsubscriptionchange` with notification clicks focusing
  and navigating an existing window. iOS Safari tab users are told to install
  the Home Screen app before enabling push, and local device alerts wait for
  the service worker first.

## [1.18.0] - 2026-12-16

### Added

- Local workspaces now surface a prominent reminder alert when the app opens
  or resumes with overdue or due-soon service reminders, with a link to the
  Service page. Settings → Notifications can opt in to browser device alerts,
  which work offline and appear only while the app is open (spec 0039).

## [1.17.1] - 2026-12-16

### Fixed

- API requests now cap request bodies before parsing and authentication, read
  attachment uploads with a bounded size check, and enforce upper limits on
  maintenance line items and reminder intervals.
- Push subscriptions are limited per account and must use public HTTPS
  endpoints; delivery disables redirects, bounds response size and timeout,
  caps concurrent sends, and isolates failing accounts in the digest
  scheduler. Test notifications return 429 while delivery is busy.
- Analytics ingest rejects events older than 30 days, rate-limits batches and
  new installs, and blocks anonymous or other-account updates to a linked
  install. Failed vehicle, fill-up, maintenance, and reminder writes no longer
  consume sync revisions, and admin analytics aggregation avoids loading
  every daily row.

## [1.17.0] - 2026-12-16

### Added

- iOS users now get step-by-step guidance for adding OdoJournal to the Home
  Screen (Share → **Add to Home Screen** → **Add**) in the install notice,
  onboarding, Settings, and Sync storage views. iOS Safari tabs explain that
  installing is the durable storage fix instead of offering a **Fix** action
  that cannot persist the tab. The guide is shown only before installation
  and warns that the Home Screen app starts with its own empty storage, so
  users with records should export an archive before installing and import it
  afterwards.

### Fixed

- iOS form controls now render at 16px so focusing a field no longer zooms the
  page automatically; pinch zoom stays available.

## [1.16.2] - 2026-12-15

### Fixed

- The iOS local-only Safari warning is no longer stuck on screen. **Remind me
  later** explains the seven-day eviction risk and, after confirmation,
  snoozes the notice for seven days before it returns.

## [1.16.1] - 2026-12-15

### Fixed

- Product analytics now counts unique users consistently: each signed-in
  account once across devices, and each unsigned-in browser install once
  (including its local-workspace and sign-in-screen usage). Account installs
  link when signing in via an `identify` event and historical fallback.

## [1.16.0] - 2026-12-15

### Added

- Vehicles now has a **Reorder** mode with accessible move up/down controls.
  The saved device order drives the Vehicles list, pickers, and Home switcher,
  and the first vehicle becomes the Home default when no vehicle was
  explicitly selected. New vehicles append after an existing custom order
  instead of taking over Home (spec 0037).

### Fixed

- Fuelio CSV imports now normalize missing or unsupported vehicle fields
  (make/model/year, non-UUID guids) and skip invalid fill-up values before
  saving, so imported records can sync instead of failing server validation.
- Sync push now sends a vehicle create before its child records and keeps
  child operations pending while the vehicle is missing, failed, or in
  conflict instead of marking them failed with `access_revoked`. Retrying
  failed changes also repairs legacy imported vehicle fields first.

## [1.15.1] - 2026-12-15

### Fixed

- The maintenance schedule row actions menu is no longer clipped by its split
  card, so the three-dot menu items remain visible.

## [1.15.0] - 2026-12-15

### Changed

- Service reminder cards and the vehicle maintenance **Schedule** now share
  the same split ledger card: service and last done on the left, the due
  date/distance and countdown right-aligned in a prominent column, and the
  status badge with actions in a footer strip.

## [1.14.0] - 2026-12-15

### Changed

- Oil changes are now included in the service history PDF’s **Major services**
  summary and highlighted like other major work.
- Vehicle maintenance now opens on **Service history** with a separate
  **Schedule** switch, so records no longer sit below a long reminder list.
  Schedule rows emphasize the due date or odometer and countdown with a visible
  status badge, and drop the verbose notes, source, and odometer-reading lines.
- Service reminder cards now lead with the due countdown and exact date or
  odometer threshold, show last service as one muted line, remove the
  duplicated facts, meters, and source/reading clutter, and offer **Log
  service** and edit actions directly on the card.

### Fixed

- Back from a per-service history opened from a vehicle’s maintenance
  **Schedule** now restores the Schedule view instead of landing on **Service
  history**.

## [1.13.0] - 2026-12-15

### Added

- Added privacy-safe first-party product analytics to `/admin`: total app
  opens, tracked hours used, active users, logged cars, total odometer, and
  daily charts for opens, active hours, and active users. Analytics is on by
  default and can be disabled under **Settings → Preferences → Privacy**.
  Only coarse events plus an anonymous local-workspace vehicle/odometer
  snapshot are sent — no vehicle names, notes, locations, or personal details.
  Local workspaces participate through the top-level `/analytics/events`
  endpoint without initializing Clerk (ADR 0033, spec 0036).

### Changed

- Caddy and the Vite dev proxy route `/analytics/*` to the API, and the
  deploy script applies migration `0016_product_analytics` as part of its
  normal migration step.

### Fixed

- Home headers now accommodate the longer **OdoJournal** name: the app Home
  title scales on narrow phones so the header actions stay in place, and the
  landing page header no longer wraps its call-to-action on narrow screens.

## [1.12.0] - 2026-12-15

### Added

- Added the public landing page for `odojournal.com` under `landing/`, with a
  static Workshop-ledger layout, product overview, FAQ, and direct links to
  the app at `app.odojournal.com`.

### Changed

- Renamed the product from Mawter to **OdoJournal** across the UI, PWA
  metadata, notifications, PDFs, archives, docs, backend package and API
  titles, deploy scripts and environment names, and local data namespaces.
  Browser data migrates automatically from the former `mawter` and `driveiq`
  namespaces; existing archives and the legacy invite header remain accepted.
  The production domain migration to `odojournal.com` / `app.odojournal.com`
  is staged separately (ADR 0032).

## [1.11.0] - 2026-12-14

### Changed

- Settings now clearly separates the full-fidelity **Mawter archive** from the
  Fuelio-compatible CSV path. The archive exports as
  `mawter-archive-YYYY-MM-DD.zip`, validates and previews vehicle, fill-up,
  maintenance, reminder, and attachment counts before import, and merges by ID
  without deleting. Fuelio CSV is labelled as a compatibility format covering
  vehicles and fill-ups only.

## [1.10.0] - 2026-12-14

### Added

- Vehicle screens can export a buyer-ready **Fuel log** PDF and a separate
  **Service history** PDF with totals, line items, vendors, notes, and page
  numbers. Service history uses a **Major services** summary plus a
  newest-first, year-grouped timeline of service cards with service badges
  and emphasized major work. Reports use the active units and currency and
  embed a Latin/Arabic font for Arabic station, vendor, and vehicle text.
  Attachments are deferred to a later stage.
- Three appearance palettes in Settings: vibrant **Cobalt** (electric blue
  on cool paper) and **Jade** (saturated emerald on pale mint), plus
  **Graphite**, a vivid dark theme with green-black surfaces and an
  illuminated-cluster green accent. Workshop and Night shift remain
  unchanged.

## [1.9.0] - 2026-12-13

### Added

- Service now shows recent logged services and links to a fleet-wide
  **Service history** screen at `/service/history`, with a vehicle filter and
  search. The header also exposes **History** directly, so viewing past work
  no longer requires opening a vehicle and scrolling its maintenance tab.

### Fixed

- Back navigation skips consecutive history entries with the same path,
  query, and hash, so a duplicate screen no longer makes Back appear to do
  nothing while the user unwinds several identical entries.

## [1.8.1] - 2026-12-12

### Fixed

- Account workspaces now open from the cached local database without waiting
  for Clerk or an account-check request. A completed pull or existing local
  data skips the blocking access check, and a cached account identity opens
  the shell while Clerk initializes in the background. Logging and local edits
  remain available offline; sync catches up when connectivity returns.

## [1.8.0] - 2026-12-12

### Added

- Durable attachment evidence for account workspaces: files upload to the
  server when online, download on other devices, retry pending work after
  reconnects, and show **Synced**, **On this device**, or **Not synced** in
  Records and attachment dialogs. Uploads enforce vehicle access, entity
  linkage, magic bytes, per-file limits, and the per-user quota; content is
  stored once by SHA-256 and reclaimed when the last live attachment is
  deleted. Local workspaces remain device-only.

### Fixed

- Downloaded remote images generate a local thumbnail, and linking a local
  workspace carries device-only attachments whose parent survives the merge
  into the account upload queue.

## [1.7.0] - 2026-12-12

### Added

- Account notifications: a daily digest of due/overdue service reminders at
  the account's chosen local hour, with a Monday weekly summary of upcoming
  work. Web Push subscriptions are per device; email is an optional
  account-wide opt-in and only sends when SMTP is configured. Settings gains
  notification controls and a test action, the service worker handles push and
  notification clicks, and migration 0015 adds subscription storage and digest
  preferences. Push requires VAPID keys in the environment.

## [1.6.1] - 2026-12-12

### Fixed

- Sync no longer loses an offline archive-then-delete: the archive is sent
  first, later operations for the same entity are rebased in a following
  batch, legacy deletes survive a missing local row, and API mirrors no longer
  overwrite pending edits or re-add queued deletes. A later pull also keeps a
  conflicted device row until the user resolves it.
- Archive/restore conflicts now apply the chosen archive state, not just the
  payload fields. Editors can no longer resurrect a vehicle the owner
  permanently deleted.
- Access-version bumps now reach members when an owner clears account data,
  deletes their Clerk account, or a REST create resurrects a tombstone.
- RFC 3339 fill-up timestamps with an offset no longer return 500; they are
  normalized to UTC. `is_partial: null` is rejected with 422.
- Maintenance `PATCH` updates validate a new cost against the stored items, and
  an inconsistent legacy row can no longer turn a sync conflict into a 500.
- Distance reminders default to the vehicle's starting odometer when no
  baseline is entered, and UTC instants use the local calendar date in
  reminder baselines, one-off completion, attachment dates, and conflict
  history.
- Per-vehicle statistics derive the first in-window distance and economy from
  the preceding fill-up, while the odometer card still shows the current
  reading. Fleet average fuel price uses fuel cost rather than total cost.
- Backdated fill-ups validate against their chronological predecessor instead
  of the newest entry, so a missed historical fill-up can be inserted.
- CSV backup/export includes quarantined fill-ups instead of silently omitting
  them.
- New accounts use the configured default attachment quota, and a duplicate
  email during provisioning returns 409 instead of 500.
- Sync push bodies over 1 MB are rejected before JSON parsing, including
  chunked requests that omit `Content-Length`.

## [1.6.0] - 2026-12-12

### Changed

- Both themes use a higher-contrast palette. Workshop body text rises from
  6.2:1 to 8.4:1 and rules from 1.4:1 to 2.9:1 against the surface; Night shift
  body text rises from 7.4:1 to 9.9:1. Theme swatches follow the new accents.
- Settings is split into **Workspace**, **Preferences**, **Data**, and
  **About** segments instead of one long page, and Service reminder rows use a
  44px pencil edit action instead of a small text link.
- Home’s service card is labelled **Fleet next up** so its fleet-wide scope is
  clear beside the vehicle switcher, and it now shows only overdue/due-soon
  work plus upcoming work within 60 days or 1,500 km. Later and not-started
  work stays on Service. The Insights page is titled **Insights** with the
  selected vehicle scope in its subtitle, and the Service header now includes
  the same **Search** action as the other content tabs.

### Fixed

- Service’s **Next** card ranks overdue and due-soon reminders ahead of later
  work instead of showing the first fleet row. It now shares Home’s urgency
  ordering.
- Mobile bottom-bar links use a 44px minimum height and keep 0.61rem labels at
  320px; mobile-width and coarse-pointer segmented controls and compact row
  actions also meet the 44px hit-area baseline.
- The mobile Settings cog gets a narrower `0.8fr` utility cell (44.1px vs
  55.2px content cells at 320px) and is sized from the tab label font
  (`1.5em`) in the same flex-centered row, so it no longer looks oversized,
  wastes horizontal space, or sits off the centerline. The active underline
  matches the narrower cell, and every label stays inside its cell at 320px.

## [1.5.0] - 2026-12-12

### Added

- A **Service** tab: the fleet maintenance workspace with due, due-soon,
  upcoming, and not-started reminders, counts, a vehicle filter, the next due
  action, and selected-vehicle **Log service** / **Add reminder** actions.
- A floating **Log service** quick action on Service. It opens the form
  directly for the filtered or only vehicle, and shows a vehicle chooser when
  several are in scope.
- The legacy `/reminders` route redirects to `/service`, keeping the `vehicle`
  filter.

### Changed

- Navigation is now Home, Vehicles, Service, Insights, Activity, plus a
  gear-only Settings utility item at the far right of the same mobile bar.
  Settings is no longer one of the five content tabs; the desktop rail keeps
  it as the last item. The Stats tab is labelled Insights while `/stats` stays
  the URL.
- Settings uses one consistent gear placement instead of page-specific header
  gears; no extra app bar. The walkthrough's reminder step targets Service.
- Reminders remain unconditional; no Fuel/Maintenance/Both lens was added.

### Fixed

- The Home header action row wraps so the Settings entry cannot clip on narrow
  phones.
- The Service floating action is a proper pill; the later square `.fab` rule
  no longer overrides its width and height, so “Log service” is fully visible.

## [1.4.0] - 2026-12-11

### Added

- Settings **Danger zone** with a typed-`DELETE` confirmation to permanently
  clear all data. In account mode it hard-deletes the account's vehicles and
  cascaded records, owned attachments, memberships, sync receipts, and
  conflicts, then bumps the access version so other devices prune on their
  next pull. The browser wipe removes every Mawter workspace database, the
  query cache, Mawter service-worker caches and registrations, and app storage
  keys, while keeping the Clerk session and the account itself. Local mode
  clears the device only; account resets require a successful server call
  first. The app reloads into the fresh workspace/public welcome flow.
- Sync's **Failed changes** section now offers per-item **Dismiss** and a
  confirmed **Dismiss failed changes** bulk action, alongside **Retry failed
  changes**. Pending changes and conflicts are untouched.

### Fixed

- Prevent CDN and browser caching of the PWA shell. The origin sends
  Cloudflare/CDN `no-store` headers for `sw.js`, `version.json`, the index/root,
  and the manifest; the client registers the worker with
  `updateViaCache: 'none'`; and version checks are cache-busted. Cloudflare
  still needs a cache bypass for those paths (see the deploy README).
- Re-imported records no longer stay stuck failed with `access_revoked`.
  Resolving a vehicle conflict from the detail screen now requeues the child
  creates that were blocked while the vehicle was tombstoned, and any vehicle
  that syncs automatically requeues its failed child operations. Retrying
  failed changes also re-queues a missing parent vehicle create — for example
  after an Add Vehicle failure was dismissed — before retrying the children.
  The failed item copy explains that the vehicle must exist on the server
  first.

## [1.3.0] - 2026-12-11

### Added

- A six-step anchored onboarding walkthrough after the first vehicle: Home
  overview, the add chooser, **Log service**, reminders, Stats, and
  Records/sync. Manual Back/Next/Skip, step progress, focus management, a
  mobile sheet above the tab bar, a desktop anchored card, and reduced-motion
  handling. Replayable from Settings → Getting started.
- Tutorial drafts: records created during the walkthrough are written locally
  but never enter the outbox or reach the API. Finishing or skipping offers
  **Remove entries** (default) or **Keep entries**; abandoned drafts are
  cleaned on the next start and sign-out removes them. Edits to existing
  records remain real.

### Changed

- Finishing the welcome arms the walkthrough; skipping the welcome opts out.
  Existing workspaces with data never auto-start it.
- The walkthrough state is stored under `mawter.walkthrough.v1`, separate from
  the first-run onboarding flag.

## [1.2.1] - 2026-12-11

### Added

- A no-cache `version.json` build manifest (`version` and commit `build`),
  checked on launch, focus, resume, and reconnect. When the served build
  differs, an in-app **A new version is available** prompt offers a reload.
- Settings → About **Check for updates** reports the running and served
  version/build, and **Force refresh** unregisters the service worker and
  clears only its caches, leaving IndexedDB records and attachments untouched.

### Fixed

- Installed PWAs could keep serving an older build after deployment when the
  previous worker waited for every client to close. The worker now activates
  immediately and the client offers a reload. A client still stuck on 1.1.0
  may need one manual service-worker unregister before this build takes over.
- A running `dev` build now treats a real deployed commit SHA as an update, so
  the first deploy made from the older script is detected even without a
  version change.

## [1.2.0] - 2026-12-11

### Added

- Bulk conflict review on `/sync`: conflicts group by vehicle and then by
  entity/action, with per-row selection, select-all, and vehicle- or
  category-level **Keep server** / **Keep device** actions. Confirmation shows
  the count, resolution reports resolved, stale, forbidden, missing, and
  network-failed results, and one sync runs after the batch.
- Re-import reconciliation: after a deleted vehicle's device version is kept,
  operations blocked with `access_revoked` are requeued and synced so the
  remaining record conflicts can be reviewed in a second bulk step.
- A Fuelio import that creates conflicts syncs once and links to the conflict
  queue filtered to the imported records.
- Settings → About shows the deployed commit (`Mawter <version> · build <sha>`).
- The reminder form uses the same fuzzy-searchable service picker as the
  maintenance form, including custom service text.

### Changed

- `./deploy/mawter-deploy` defaults to the head of the remote's default branch
  (`origin/HEAD`, normally `origin/master`), prints the resolved commit, and
  treats version tags as opt-in. The web build receives `VITE_BUILD_SHA`.
- The PWA service worker uses `skipWaiting` and `clientsClaim`; the client
  re-checks for updates on focus, resume, and reconnect, so a new build
  activates instead of waiting for every tab to close.

### Fixed

- Sync conflict creation could snapshot and resolve against another account's
  record when a create reused a known id, exposing or overwriting its fields.
  Conflict snapshots are now access-checked and resolution authorizes against
  the record's real vehicle.
- Clerk access tokens are verified with 30 seconds of clock leeway, and
  rejected tokens are logged at WARNING with the exact PyJWT reason instead of
  an invisible INFO line.
- The reminder form's four-way trigger control no longer overflows and clips
  the form column on narrow phones.

## [1.1.0] - 2026-12-11

### Added

- Settings shows the signed-in account's name and email address.
- Service-map pins and hotspots are tinted by urgency — red overdue, orange due
  soon or 75% of an interval used, green on track — with a status legend,
  counts, and the status in each accessible name.
- Maintenance service selection is a searchable, fuzzy picker that offers the
  typed text as a custom service.
- Local attachments for vehicles, fill-ups, and maintenance records: photos,
  receipts, invoices, and PDFs, with EXIF/GPS stripping, orientation, HEIC
  conversion, a 1600px default with a Full HD opt-in, captions, and SHA-256
  deduplication.
- A `/records` library listing every attachment across vehicles, with vehicle,
  kind, and record filters, search, parent links, and delete.
- ZIP backup and restore from Settings: the CSV, a records snapshot, an
  attachment manifest, and files and thumbnails, with per-vehicle fallback and
  browser save-permission handling.
- Attachment storage warnings in Settings: file count and size, browser usage
  and quota, persistent-storage status, and soft/hard caps.
- Multiple services can be added in one pass from the maintenance form's
  Also done picker, which stays open until Done.
- An administrator account list at `/admin`, limited to emails in
  `ADMIN_EMAILS`, with each account's last sync, vehicle and attachment usage,
  and an editable attachment quota (50 MiB by default). Settings links to it
  only for admins.
- `GET /api/v1/me` reports `is_admin`, `attachment_quota_bytes`, and
  `last_sync_at`; successful pulls and pushes record the sync time.
- Server-side attachment metadata, quota, and timestamp columns behind
  migration 0012, ready for the content-transfer phase.
- Admin-controlled registration: a toggle for open or invite-only sign-ups
  and single-use invite codes that can be generated, copied, and revoked from
  `/admin`.
- A signed-in identity with no account sees an invite screen when registration
  is closed; a valid code claims the account and starts sync. Existing accounts
  and the local workspace are unaffected.
- Registration settings and invite codes behind migration 0013; `GET
  /api/v1/me` accepts `X-Mawter-Invite-Code` for first-account provisioning.
- Verified Clerk lifecycle webhooks at `/webhooks/clerk`: profile changes sync
  the display name and verified primary email, and deleting a Clerk account
  removes the Mawter account and its data. A tombstone prevents an unexpired
  token from recreating the deleted subject.
- A first-run onboarding guide that previews fill-ups and mileage,
  maintenance and reminders, stats and charts, and records, plus a static
  sample dashboard (never saved) before storage protection and the
  first-vehicle form. Existing workspaces with data skip it, and Settings can
  replay the tour.
- A **Fix** action in Settings and onboarding that requests persistent storage
  — the only browser permission Mawter currently needs — and reports whether
  the browser granted it.
- Production deployment scaffolding for a single Arch Linux host: API and PWA
  Containerfiles, a Caddy web leaf with same-origin API proxying, rootless
  Podman Quadlet templates, a host build/deploy script with migrations,
  health checks and database backups, plus backup timer units and Nginx Proxy
  Manager/Clerk setup documentation. Runtime data defaults under the deploy
  user's home, so no `/srv` or root-owned directory is required. The deploy
  command defaults to the latest `origin/master` and accepts a pinned tag or
  commit.

### Changed

- Home opens with a fleet-wide **Next up** card that ranks overdue, due-soon,
  upcoming, and not-started services across vehicles, with direct Log service
  actions and a starter-reminder prompt when the garage has none.
- The Home floating add button now asks whether you are adding a refuel or a
  service log, with keyboard focus, Escape, and backdrop dismissal.
- Maintenance is more prominent: vehicle screens use a primary Log service
  action, and the starter templates preselect the oil filter alongside the oil
  change. Home's selected-vehicle service schedule was removed so the
  fleet-wide Next up card is the single maintenance overview.
- The deployment script now serializes runs with an exclusive lock, keeps the
  old web leaf serving while images build, and prints service and container
  logs if a restart fails. Re-running after a finished or failed deploy
  replaces both services.
- The shell's “Synced” confirmation now clears after a few seconds or when the
  screen changes instead of staying visible on every screen.
- Back from any tab root returns Home instead of walking through previously
  visited tabs; tab switches replace each other above Home.
- The all-vehicles statistics screen has finer periods, a custom date window,
  a vehicle scope filter, and a monthly breakdown table and spend chart.
- The maintenance service picker keeps its options in view above the mobile
  keyboard and has a clear (×) search button.
- The local database is at schema version 2 with attachment metadata and
  content-addressed file stores.
- `pdf.js`, the HEIC decoder, and the ZIP library are lazy-loaded and excluded
  from the install precache; the viewer chunks are cached on first use.

### Fixed

- Admin access can be configured with `ADMIN_USER_IDS` using the verified Clerk
  user ID, because Clerk session tokens omit an email claim by default.
  Verified email claims now update existing accounts when available.
- Create/edit forms keep their full panel border and top padding instead of
  inheriting the borderless panel treatment used below page headers.
- The fill-up form always opens at the top after an earlier scrolled visit and
  names the vehicle it belongs to above the fields.
- Enter in an inline maintenance item moves from the name to the cost and
  dismisses the keyboard from the cost instead of saving the record.

## [1.0.0] - 2026-12-10

### Added

- A source-available proprietary license: reading and personal, non-commercial
  use are permitted, local modifications must stay private, and redistribution
  and commercial use are reserved to the copyright holder.
- An optional local workspace: first launch offers **Use on this device** or
  **Sign in to sync**, and the choice is remembered.
- An IndexedDB entity store for vehicles, fill-ups, maintenance, and reminders,
  with an outbox and sync metadata, so local mode survives reloads and upgrades
  without any API calls.
- Persistent-storage status, a storage request after engagement, and a
  local-only iOS install warning in Settings.
- A sign-out prompt that keeps or deletes the account’s local workspace.
- Account linking from a local workspace: sign in, review a merge preview, and
  upload the addable records through the existing idempotent endpoints.
  Existing account records are kept, and the on-device workspace stays as a
  recovery copy.
- Server-side sync foundations: globally unique revisions, soft-delete
  tombstones, per-user access versions, conflict and operation receipts,
  fill-up quarantine fields, and `GET /api/v1/sync/pull`,
  `POST /api/v1/sync/push`, and `POST /api/v1/sync/conflicts/{id}/resolve`
  behind migration 0011.
- Local-first signed-in mode after the first complete pull: a single-flight
  sync engine pulls pages atomically, pushes a coalescing outbox of full
  record snapshots, applies per-operation outcomes, rebases in-flight edits,
  and resyncs its scope when access changes.
- A unified sync status control and a `/sync` review screen with status,
  pending and failed operations (discard/retry), conflict counts, quarantine
  counts, and storage/backup state.
- A conflict review screen at `/sync/conflicts/:conflictId` with a responsive
  field diff, changed-field highlighting, deleted-side states, and a confirmed
  server or device choice. Resolving applies the kept record locally, clears
  the edit block, invalidates queries, and resumes sync.
- A read-only “Recently resolved” list on `/sync`, filtered by the server’s
  30-day retention cutoff, and inline review banners on Home and the vehicle
  screen.
- Quarantined fill-ups can be corrected in the normal edit form or discarded
  with confirmation from `/sync`.
- Access-revoked queued changes are labelled with a clear recovery action.

### Changed

- Renamed the app from driveIQ to Mawter throughout the UI, PWA metadata, API
  title, packages, and documentation. Existing on-device storage under the
  former name is copied forward on first launch.
- TanStack Query now reads through a mode-aware repository, and its persisted
  cache covers maintenance and reminders as well as vehicles and fill-ups.
- CSV export and import work against the local store when no account is used.
- Settings’ “Sign in to sync” now opens the link preview instead of switching
  to a separate empty account workspace.
- Signed-in reads and writes use IndexedDB after the first complete pull; the
  REST path remains the bootstrap and legacy/test seam. Deletes become
  tombstones, and quarantined fill-ups are excluded from default reads, totals,
  charts, logs, and CSV.

## [0.2.0] - 2026-12-10

### Added

- Per-vehicle 3D service maps with a Land Cruiser 200 and 2000 Honda Civic model, inferred from the vehicle and remembered per vehicle.
- The Civic's detailed engine bay and interior are revealed in skeleton mode.
- A fleet Reminders screen grouped by urgency, with a vehicle filter and richer rows showing countdowns, progress, source, and odometer freshness.
- Explicit reminder trigger modes (date, days, distance, both), presets, and a live next-due preview.
- Reminder summaries and links on Home and the vehicle screen.

### Changed

- Repainted the interface as a flat workshop ledger: warm paper and ink, serif headings, monospace figures, square controls, and hairline rules.
- Added a Compact / Comfortable density preference and restored the native-feeling page, dialog, swipe, and chart motion, including sliding segmented-control, bottom-tab, and vehicle indicators.
- Removed the shape and design-language experiments in favour of two themes, Workshop and Night shift.
- Home’s recent-log link now opens the mileage entries directly instead of the top of the vehicle page.
- Replaced the hand-built exterior with licensed CC-BY-4.0 glTF models, optimised for delivery; vehicle models are cached on first use rather than all precached at install.
- Replaced the generic flat car with side-view drawings and hotspot layouts for each supported model.

## [0.1.0] - 2026-12-09

### Added

- Installable React PWA shell with responsive tabs and desktop rail.
- Clerk authentication, per-user data isolation, and owner/editor/viewer vehicle sharing.
- Vehicles, fill-up logging with economy, statistics, Activity, and CSV import/export.
- Offline-first query caching, queued writes, and manual sync.
- Maintenance records, itemised services, derived reminders, templates, search, and per-service history.
- Interactive 3D LC200 service map with a flat fallback.
- Native back/swipe compatibility and swipe actions on log rows.
- Semantic versioning with a shared version across the PWA, API, contract, and Settings.
