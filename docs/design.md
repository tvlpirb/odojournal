# OdoJournal — design overview

- Status: Draft
- Last updated: 2026-12-16

This is the living overview of the app: product intent, core flows,
information architecture, UI system, and cross-cutting conventions. It is the
map, not the decision history.

- **Why we chose something:** [`docs/decisions/`](decisions/) (ADRs)
- **What a feature must do:** [`docs/specs/`](specs/) (feature briefs)
- **HTTP contract:** [`docs/openapi.yaml`](openapi.yaml)

Labels used below:

- **Known** — established in the repository or confirmed by the product owner.
- **Proposed** — a recommended default; confirm before implementation.
- **Open** — deliberately undecided; may need an ADR.

## 1. Product intent

**Known**

- OdoJournal is a multi-user car logger.
- It tracks fuel fill-ups and maintenance. Trips are planned but not
  implemented yet.
- It supports one or more vehicles per account.
- It runs as an installable PWA on mobile and desktop, backed by the API.

**Open**

- Whether trips are entered manually or derived from fill-ups and odometer
  readings (section 3).
- Which unit system is the default, and which currencies are required.

## 2. Users and contexts

**Known**

- Mobile and desktop are both first-class; neither is a second-class
  adaptation.
- Primary user: an owner maintaining one or more personal vehicles.
- Multiple users are supported: each signs in through a managed provider and
  sees only their own data, with optional per-vehicle sharing. See
  [ADR 0012](decisions/0012-authentication-and-data-isolation.md).

**Proposed**

- Mobile use is often one-handed and sometimes on poor connectivity.
- Desktop use is review, editing, and history at home.
- Design consequences: responsive layouts from the start, large touch targets
  on mobile, denser content on desktop, an offline app shell, explicit
  connection state, and no horizontal scrolling or forced zoom.

## 3. Core tasks and flows

**Proposed**

1. Add a vehicle (name, make/model, year, plate, starting odometer in account
   units).
2. Log a fill-up (vehicle, date, odometer, volume, price, station, partial
   fill).
3. Log maintenance (vehicle, date, odometer, type, cost, notes).
4. Log a trip (vehicle, date, distance, purpose, notes).
5. Review history and running costs per vehicle.
6. Archive a vehicle; permanently delete it from the archive when desired
   (which also deletes its logs).
7. Install the app and reopen it offline.

**Open**

- Are trips entered manually, or derived from fill-ups and odometer readings?

## 4. Information architecture and screen inventory

**Known**

| Screen | Purpose |
| --- | --- |
| Landing page | Separate static marketing site at `odojournal.com` with a Workshop-ledger hero, feature overview, how-it-works steps, FAQ, and primary actions linking to `https://app.odojournal.com`; no build step or app shell |
| Home | Fleet-wide Next up card limited to services due within 60 days or 1,500 km, recent activity, connection state, and a floating add chooser for refuel or service log |
| Vehicles | Vehicle list with a Reorder mode (device-local order; the first vehicle is the Home default), detail (fill-up log, maintenance with a primary Log service action, service map, statistics, and separate fuel-log and service-history PDF exports), add/edit, archive; archived vehicles are reachable here for restore or permanent deletion (which cascades their logs) |
| Service | Fleet maintenance workspace: due/overdue/upcoming reminders grouped by urgency, counts, a vehicle filter, the next due action, recent logged services, a **History** link to the fleet-wide `/service/history` view, a floating **Log service** quick action (vehicle chooser when several apply), and **Log service** / **Add reminder** for the selected vehicle; the old `/reminders` links redirect here |
| Insights | Fleet-wide statistics titled **Insights**, with the selected vehicle scope in the subtitle, a period picker (presets and a custom window), a vehicle scope filter, a monthly breakdown, and per-vehicle totals and charts; route `/stats` |
| Activity | Fill-ups, maintenance, and trips in one place, filtered by type and date |
| Sync | Sync status, manual retry, bulk and per-record open-conflict review, resolved history, quarantine review, and local-storage/backup state; not a bottom tab |
| Conflict review | Responsive field diff of the server and device versions, with a confirmed choice and deleted-side states; opened from Sync |
| Search | One query across every vehicle, fill-up, and maintenance record, including archived vehicles |
| Records | Every local attachment across vehicles, with filters, search, parent-record links, viewing, and delete; not a bottom tab |
| Settings | Account-wide theme, density, units, currency, notification digest preferences, per-device push, local foreground reminder alerts, and local backup confidence with one-tap export, an on-by-default anonymous usage analytics opt-out, full **OdoJournal archive** import/export, Fuelio-compatible CSV compatibility, attachments and storage, signed-in account details, workspace and storage status with a storage-protection **Fix** and iOS Home Screen install steps, tutorial replay, install help, version, sign out, and a confirmed **Danger zone** that clears all account and device data; grouped into **Workspace**, **Preferences**, **Data**, and **About** segments so the page is never one long scroll; reached from the cog-only item at the far right of the mobile tab bar and as the last desktop rail item; not one of the five content tabs |
| Admin | Administrator-only product analytics totals and daily charts (opens, active hours, active users, cars, total odometer), registration toggle and single-use invite codes, plus an account list with last sync, vehicle and attachment usage, and editable per-user attachment quotas; opened from Settings for allowlisted admins; not a tab |
| Welcome | First launch chooses an on-device workspace or an optional account; the choice is remembered |
| Onboarding | Short first-run guide that previews fill-ups and mileage, maintenance and reminders, stats and charts, and records, shows a clearly labelled static sample dashboard, offers storage protection, and hands off to the first-vehicle form; after that vehicle is saved, a six-step anchored walkthrough points at the real controls; both are replayable from Settings; not a tab |
| Sign-in | Optional account sign-in for sync and sharing; when registration is closed, a new identity must claim a single-use invite before an account or sync starts; a local workspace is available without an account |
| Link workspace | Signed-in merge preview for attaching a local workspace to an account; confirms what is added and what stays on the device |

Activity is one destination with type filters or tabs for fill-ups,
maintenance, and trips rather than three separate top-level screens.

Maintenance lives on both the Service destination and the vehicle screen: the
fleet view groups due/overdue reminders across vehicles, while the vehicle
screen keeps the per-vehicle service log, add/edit form, derived reminders, and
a per-service history opened from a record or the schedule. Home opens with a
fleet-wide **Next up** card that ranks overdue and due-soon services plus
upcoming work due within 60 days or 1,500 km across active vehicles, with direct
**Log service** actions; later and not-started work stays on Service and the
vehicle screen so Home does not repeat the full schedule. The floating add button offers **Refuel** or **Log service**,
and the vehicle header and service history use the same primary label. Starter
maintenance templates preselect oil change, oil filter, tires, and inspection.
The log is searchable by service, vendor, notes, item, or date. One record can
cover several services — an oil change may include the oil filter — and each
included service's history and reminder treats it as its last service, while
the job stays one entry in Activity and totals. See
[spec 0009](specs/0009-car-maintenance.md),
[spec 0012](specs/0012-maintenance-search.md),
[spec 0026](specs/0026-maintenance-quick-add-and-defaults.md), and
[ADR 0030](decisions/0030-service-first-navigation-and-settings-access.md).

Mobile screens are single-column. Desktop uses the same screens with a wider
content area and denser tables/lists.

**Open**

- Activity sub-navigation: segmented control/tabs versus filters.
- Whether archive management lives only under Vehicles or also in Settings.

## 5. Navigation and responsive behavior

**Known**

- Mobile: bottom tab bar with **Home**, **Vehicles**, **Service**, **Insights**,
  **Activity**, plus a **Settings** cog at the far right in a narrower cell.
  The cog scales with the tab label and sits on the same centerline; it adds no
  extra bar, and the desktop rail shows Settings as the last nav item. A
  contextual **Add** action lives on the relevant list screen rather than in a
  global floating button. The five destinations are unconditional; there is no
  fuel/maintenance focus preference. See
  [ADR 0030](decisions/0030-service-first-navigation-and-settings-access.md).
- Home's **Next up** card is explicitly fleet-wide and labelled **Fleet next
  up**; it only lists overdue/due-soon work and upcoming work within 60 days or
  1,500 km. The stat grid below follows the selected vehicle. This keeps the two
  scopes from reading as one filter and keeps far-future work off Home.
- First launch offers a local workspace or sign-in. The tab bar is available in
  local mode; signing out asks whether to keep or delete the local workspace.
  Accounts are optional and used for sync and sharing. See
  [spec 0019](specs/0019-local-first-optional-sync.md).
- After the workspace choice, a new device with no local data sees a short
  guide. It explains what OdoJournal does, shows where the data lives, offers
  persistent storage, and hands off to the add-vehicle form. Existing local
  data skips it, and Settings can replay it at any time. The guide's storage
  step and Settings share one **Fix** action for persistent storage. See
  [spec 0025](specs/0025-first-run-onboarding-and-permissions.md).
- After the first vehicle is saved, a six-step anchored walkthrough points at
  the real Home, add, Log service, reminders, Stats, and Records controls.
  Manual Next leaves the highlighted control usable; creates made during the
  tour are local-only drafts that are removed by default when it ends (with a
  Keep option). It is replayable from Settings and never auto-starts for
  existing workspaces. See
  [spec 0029](specs/0029-interactive-onboarding-walkthrough.md).
- Tablet and desktop: persistent left rail with the same destinations. Desktop
  gets a true wide layout with denser lists and tables, not a stretched mobile
  column.
- Content is capped at roughly 1040px on large screens.
- Breakpoints: mobile under 768px, tablet 768–1023px, desktop 1024px and up.
- Create/edit forms use full-screen pages on mobile and side panels on
  desktop. They remain URL-addressable for deep linking and browser back.
  They are transient: each visit starts at the top, and the fill-up form names
  its vehicle with a monogram, name, and make/model above the fields.
- Routes: `/`, `/vehicles`, `/vehicles/new`, `/vehicles/:vehicleId`,
  `/vehicles/:vehicleId/edit`, `/vehicles/:vehicleId/diagram`,
  `/vehicles/:vehicleId/maintenance/service/:serviceType`, `/service`,
  `/service/history` (`/reminders` redirects to `/service`), `/stats`,
  `/activity`, `/records`, `/search`,
  `/settings`, `/admin`, `/welcome`, `/sync`, and
  `/sync/conflicts/:conflictId`. Client-side routing uses React Router (see
  [ADR 0007](decisions/0007-client-side-routing.md)).
- Search is a top-level screen, opened from a control on every tab or with
  `/` (outside a field) or `Cmd/Ctrl+K`. It searches the locally cached data,
  so it keeps working offline. See [spec 0015](specs/0015-global-search.md).
- Back navigation uses the platform: Android system back, desktop browser
  back, and native iOS swipes where available. Consecutive history entries
  with an identical path, query, and hash are skipped automatically, so
  duplicate pushes cannot make Back appear to do nothing. The app does not
  add a custom swipe-back gesture; visible Back controls remain the fallback.
  Author View Transitions are skipped when the platform already animated the
  swipe. Back from any tab root returns Home, not the previously visited tab
  root; tab switches replace each other above Home so the history does not
  stack roots (see
  [ADR 0024](decisions/0024-home-anchored-back-navigation.md)). Back at Home
  with no in-app history exits the installed app. See
  [spec 0017](specs/0017-native-back-swipe.md).
- Installed/standalone mode respects safe-area insets.

Structural routing changes should be recorded in an ADR and reflected here.

## 6. Visual language

**Known**

- **Workshop ledger**: a printed-logbook direction built on warm paper
  (`#f4efe6`), soft surface (`#fffcf5`), ink (`#12100c`), body text
  (`#524b41`), a rust accent (`#a13a15`), and stronger hairline rules
  (`#a0937d`).
- **Night shift** is the warm dark counterpart, applied with
  `data-theme="carbon"` on `<html>`: deeper warm near-black surfaces
  (`#100e0b`), a raised surface (`#191611`), brighter body text (`#c9bfae`),
  and a brighter rust accent (`#f07a48`).
- **Cobalt** is an electric-blue daylight palette on cool paper. **Jade**
  pairs a saturated emerald accent with pale mint.
- **Graphite** is a vivid dark instrument palette: green-black surfaces and
  an illuminated-cluster green accent, distinct from Night shift's warm rust.
- All five themes use the higher-contrast token set: body text measures
  7.4–18.5:1 against its background and rules 2.7–3.4:1 against their
  surface.
- Typography pairs a serif display face for headings with the system sans
  for body copy and monospace tabular figures for odometers, money, and
  durations.
- Surfaces are flat: no gradients, blur, or ambient elevation. Dialogs and
  menus use a hard offset shadow; the rest is separated by hairlines.
  Controls are square (2px radius) with uppercase micro-labels.
- Lists read as ledger rules rather than nested cards. Statistics are
  label/value rows. Service icons are square and category-tinted; status
  colour is reserved for due state.
- A **Compact / Comfortable** density preference adjusts row and section
  rhythm; Compact is the default and tightens mobile spacing further.
- Motion is functional and brief: quick fades, short directional page
  transitions, sliding segmented-control, bottom-tab, and vehicle indicators,
  swipe snap, restrained press and dialog scale, and animated chart entry.
  There is no bounce or staggered choreography, and `prefers-reduced-motion`
  removes all of it.
- Design tokens are CSS custom properties on `:root`, overridden by the
  theme and density attributes; the active background also updates the PWA
  `theme-color`.
- Automotive cues stay restrained: plate-style tags, service icons, tabular
  readouts, and rule lines instead of decorative gauge motifs.

**Open**

- Whether to self-host a display face instead of relying on the system serif.
- Component-library decision (plain CSS and custom properties for now).

## 7. Components and states

**Proposed inventory**

App shell, navigation, page header, card, list row, form field, select, date
input, number/unit input, button, empty state, error state, loading skeleton,
offline banner, toast, confirmation dialog, vehicle avatar, plate badge, and
odometer readout.

Vehicle avatars are monogram tiles generated locally from the vehicle name;
there is no image upload.

Maintenance service types carry a small line icon in a square, paper-backed
tile (`ServiceIcon`), mapped by type with a wrench fallback for custom
services. Icons are colour-coded by category — routine, engine, tires,
fluids, chassis, electrical, admin, other — through muted theme tokens, while
status colours remain reserved for due state. Service history is drawn as a timeline: icon markers
on a vertical rule with content cards beside them, filtered by a search field.
A record shows its primary service plus any additional services it covered.
On the vehicle maintenance tab, **Service history** opens immediately and a
**Schedule** switch shows the compact per-service due view; each schedule row
uses the same split ledger card as the Service page, with the service and last
done on the left, the due date/odometer and countdown right-aligned, and the
status badge plus done/menu actions in a footer strip. Clicking a service opens its
own history with a summary of count, spend, last service, and next due. Maintenance forms choose the service from a searchable
fuzzy preset picker, with free text becoming a custom service and a clear
control for the search. On phones the options stay in the page flow and the
field scrolls above the keyboard. The Also done picker stays open for several
additions and ends with Done; inline item rows move from name to cost on Enter
instead of submitting the form.

Vehicles, fill-ups, and maintenance records can carry locally stored photos,
receipts, invoices, and PDFs. The add flow validates magic bytes, re-encodes
images through a canvas to strip EXIF/GPS and apply orientation, converts HEIC
locally, and defaults to a 1600px long edge with a Full HD preview option.
Identical files are deduplicated by SHA-256. Images open in a zoomable viewer;
PDFs render through a lazy `pdf.js` canvas with scripting and external links
disabled. A `/records` library lists every attachment with filters and parent
links. Attachments are local-first. Account workspaces upload evidence when
online, download attachments created on other devices, and label each row
**Synced**, **On this device**, or **Not synced**; local workspaces stay
device-only. Server content is content-addressed by SHA-256, scoped through
vehicle access, and charged against a default 50 MiB per-user quota that an
admin can edit at `/admin`. Settings still shows storage warnings and offers
ZIP backup/restore. See
[spec 0020](specs/0020-local-attachments-and-records.md) and
[spec 0021](specs/0021-server-attachment-sync-and-admin-quotas.md).

Service has a status-first maintenance overview at `/service` with a vehicle
filter; vehicle schedules and Home show counts and links into it. Service
reminder cards split into a left service summary and a right-aligned due
ledger column for the exact date/odometer thresholds and countdowns; the
status badge and **Log service** plus 44px pencil edit action sit in a footer
strip. Last service stays one muted line, and more detailed source and
odometer freshness stay on the reminder form and service history. Service also lists the four most
recent logged services and links to the fleet-wide **Service history** screen,
which supports a vehicle filter and text search. The reminder form uses explicit
Date / Days / Distance / Both modes and previews the next due from the same
derivation logic. See [spec 0018](specs/0018-better-reminder-ui.md).

Statistics share one period picker: last 3, 6, or 12 months, this month, this
year, last year, all time, or a custom start/end window. The fleet view adds a
vehicle scope filter (all, some, or none), a monthly spend chart, and a monthly
breakdown table with fill-ups, fuel, maintenance, total spend, distance, and
economy. Months without activity stay in a bounded window so the timeline
reads continuously. See
[spec 0007](specs/0007-activity-and-fleet-insights.md).

Sync has a dedicated `/sync` screen for status, manual retry, conflicts,
quarantine, and storage/backup state, with entry points from the status control,
Settings, and inline review banners on Home and the vehicle screen. Same-record
conflicts open `/sync/conflicts/:conflictId`: a responsive field diff (two
columns on desktop, stacked rows on mobile) with changed fields highlighted,
deleted-side states, and a confirmed choice between the server and device
versions; resolving applies the kept record locally and resumes sync. `/sync`
also lists recently resolved conflicts inside the 30-day retention window, and
the losing version stays hidden. Open conflicts are grouped by vehicle and then
by category (entity and action), with per-row selection, select-all, and
vehicle- or category-level **Keep server** / **Keep device** actions; bulk
resolution confirms the count, reports stale/forbidden/missing/network results,
and requeues `access_revoked` operations after a vehicle is restored. An import
that creates conflicts links to this queue filtered to the imported records.
See [spec 0028](specs/0028-bulk-conflict-resolution.md). Quarantined fill-ups
are reviewed in place:
Correct opens the normal edit form from `/sync`, which explains the quarantine
and allows saving an unrelated correction while the server rechecks the whole
log, and Discard is a confirmed normal delete that queues offline after the
first sync. The entry stays out of totals and charts until the server accepts
it. While signed in, a small shell control reports syncing and review states;
the *Synced* confirmation clears after a few seconds or when the screen
changes, while pending, failed, conflicted, and offline states stay visible.
Administrators named in `ADMIN_USER_IDS` (verified Clerk user IDs) or
`ADMIN_EMAILS` get an Administration link in Settings
to `/admin`, which shows aggregate product analytics (opens, active hours,
unique signed-in active users, cars, total odometer, and daily charts), registration and invite
controls, and every account's last sync, vehicles, attachment usage, and
editable quota; non-admins get a clear forbidden state. Product analytics is
on by default and can be turned off in Settings; collection is coarse and
first-party (see [spec 0036](specs/0036-product-analytics.md) and
[ADR 0033](decisions/0033-product-analytics.md)). See also
[spec 0019](specs/0019-local-first-optional-sync.md) and
[spec 0021](specs/0021-server-attachment-sync-and-admin-quotas.md).

A prototype **service map** on the vehicle screen shows a licensed glTF
exterior with numbered service points, a translucent skeleton mode, and engine,
drivetrain, and interior geometry inside. The map defaults from the vehicle's
make/model — Land Cruiser 200 or Honda Civic (2000) — and can be overridden;
the choice is remembered per vehicle. Touch and mouse users can rotate and
zoom, reset the view, and switch between skeleton and solid shells; a flat map
with the same model silhouette is the fallback when WebGL is unavailable.
Points are tinted by urgency — red overdue, orange due soon or at least 75% of
an interval used, green on track or completed, muted untracked — with a legend
and counts beneath the map. Selecting a point or its list entry shows the same
status, history, and next due, with links to log the service or manage its
reminder. The model is a guide, not an OEM workshop diagram, and the caption
credits the model authors and tells owners to verify locations in their
manual. See [spec 0016](specs/0016-interactive-service-map.md).

Settings uses four equal segments — **Workspace**, **Preferences**, **Data**,
and **About** — and shows only the selected group's fieldsets. The split keeps
account, appearance, storage, and version/help work short without moving any
settings to a new route. **Preferences** also holds notification settings
(digest hour and time zone, due/weekly switches, email opt-in, and the
per-device push control) and the on-by-default opt-out for anonymous usage
analytics.

Every data screen should define: empty, loading, error, offline, saving, and
success states. Forms keep user input on failure, use the right mobile
keyboard types, and expose validation inline plus through an `aria-live`
region.

On touch devices, fill-up and maintenance rows also reveal Edit/Delete (and
History for maintenance) when swiped left. The gesture is additive: the same
actions remain in the row menu and links, and the revealed layer stays out of
keyboard and screen-reader order. See
[spec 0014](specs/0014-swipe-actions.md).

**Open**

- Component library versus plain CSS and design tokens. Decide with an ADR.
- Which date and number pickers are acceptable without heavy dependencies?
- One page-header contract: which editorial eyebrow pairs with each title, and
  whether header actions share one height. **Service** pairs with
  “Maintenance” and **Activity** with “Logbook”, which may be intentional
  editorial framing rather than a mismatch.
- A shared empty-state component with one heading level, optional action, and
  consistent wording; current empty states use h1, h2, and h3 and some have no
  next action.
- One section-heading scale. The vehicle screen renders “Documents” as a
  1rem h2 and “Fill-ups” as a 1.25rem h2.
- Whether the service and reminder forms should repeat the fill-up form’s
  vehicle identity banner, and whether desktop forms should use the empty
  left side for context or preview instead of right-aligning the panel.
- Whether the Home and Service floating actions stay floating or become docked
  header actions on mobile and desktop; they currently cover charts and rows
  mid-scroll.

## 8. Accessibility and input modes

**Known**

- Mobile bottom-bar links use a 44px minimum height, and the tab labels stay
  at 0.61rem down to 320px rather than shrinking on small phones.
- At mobile widths and on coarse pointers, segmented controls and compact row
  actions (Back, Edit, row menus, and file controls) use a 44px minimum hit
  area.
- On iOS, form controls compute to at least 16px so Safari does not zoom the
  page when a field is focused. Pinch zoom stays enabled.

**Proposed baseline**

- WCAG 2.2 AA; semantic landmarks and headings.
- Visible focus, full keyboard access, and logical focus order.
- Touch targets at least 44×44 CSS pixels.
- Labels for every input; errors announced, not just colored.
- Respect `prefers-reduced-motion`.
- Works at 200% zoom without horizontal scrolling.

**Open**

- Confirm the target level and whether screen-reader testing is required per
  release.

## 9. PWA and offline behavior

**Known**

- The app is installable and opens in a standalone window.
- The app shell is precached; API requests stay network-only.
- The manifest exposes **Log fill-up**, **Log service**, and **Add vehicle**
  quick-action shortcuts; `/?add=fill-up` and `/?add=service` open the default
  vehicle's form (or the add-vehicle form when none exists). New fill-ups
  prefill station and price from the previous fill-up. Local writes broadcast
  to other open tabs through `BroadcastChannel` (with a localStorage
  storage-event fallback) so their queries refresh.
- Appearance is chosen in Settings (Workshop, Cobalt, Jade, Night shift, or
  Graphite, plus Compact or Comfortable density) and applies immediately;
  the theme also updates the PWA `theme-color`.
- The connectivity indicator reports **Disconnected** when the API is
  unreachable. It is also a button: tapping it replays queued writes,
  refreshes cached data, and re-checks health, showing *Syncing…* then
  *Synced*.
- First launch offers **Use on this device** or **Sign in to sync**, and the
  choice is remembered. A local workspace opens without Clerk and never calls
  `/api/v1`; with analytics enabled it may send coarse anonymous batches to
  the top-level `/analytics/events` endpoint ([ADR 0033](decisions/0033-product-analytics.md)).
  Settings can sign in to preview and link it to an account. Linking is
  additive: existing account records are kept, same-UUID server records win for
  now, and the on-device copy stays as a backup.
- New-account registration is open by default. An admin can close it, after
  which a verified identity with no OdoJournal account sees an invite screen and
  must enter a valid single-use code before the app or sync engine starts.
  Existing accounts always sign in, and the local workspace never needs an
  account. See [ADR 0026](decisions/0026-admin-controlled-registration-and-invites.md)
  and [spec 0022](specs/0022-registration-controls-and-invites.md).
- Clerk profile changes are applied through signed webhooks: a verified
  primary email and the display name update the local account, so the admin
  list stays current. Deleting the Clerk account deletes the OdoJournal account
  and its data; a tombstone stops an unexpired token from recreating it. The
  browser's IndexedDB copy on that person's devices is not reached remotely.
  See [ADR 0028](decisions/0028-clerk-webhooks-account-lifecycle.md) and
  [spec 0023](specs/0023-account-lifecycle-webhooks.md).
- Data is local-first: an IndexedDB entity store is the working source of truth
  in local mode, with an outbox and sync metadata. TanStack Query remains the
  UI read layer and its persisted cache covers every entity type. Signed-in
  account mode keeps the existing REST reads/writes only until the first
  complete pull sets `sync_ready`, then reads and writes the account IndexedDB
  and syncs in the background. See
  [ADR 0015](decisions/0015-local-first-multi-device-sync.md),
  [ADR 0017](decisions/0017-indexeddb-local-store-ios-persistence.md), and
  [ADR 0022](decisions/0022-local-first-account-mode-sync-ready-bootstrap.md).
- Linking reads both sides, shows a merge preview, and uploads the addable
  subset through the existing idempotent create endpoints. Records that cannot
  be uploaded (for example an out-of-order fill-up or an account reminder for
  the same service) stay in the local recovery copy and require an
  acknowledgement before the app switches to the account workspace. See
  [ADR 0019](decisions/0019-account-linking-local-workspace.md).
- Settings shows the workspace type (or the signed-in account's name and
  email), persistent-storage status, sign-in availability, and a local-only
  iOS install warning. The native **OdoJournal archive** path exports all vehicles,
  fill-ups, maintenance, reminders, and attachments; importing an archive
  validates it, previews its counts, and merges by ID without deleting.
  **Fuelio compatibility** is a separate CSV path covering only vehicles and
  fill-ups. See [spec 0034](specs/0034-odojournal-archive-import-export.md).
- The vehicle screen generates a **Fuel log** PDF and a separate **Service
  history** PDF from the local store, using the active units, currency, and
  economy preferences and an embedded Latin/Arabic font. The service report
  opens with a **Major services** summary and continues as a newest-first,
  year-grouped timeline of service cards with prose-like hierarchy: date,
  odometer, vendor, cost, service badges, line items, and notes. Major
  services use filled accent badges and a stronger card rail. Attachments and
  receipt footnotes are deferred. Fuelio CSV remains the compatibility export.
  See [spec 0033](specs/0033-vehicle-history-pdf.md).
- Settings has a **Danger zone** that permanently clears every record on the
  signed-in account and this browser (or the device only in local mode) after
  typing `DELETE`. The account, Clerk session, invites, and admin settings
  remain; other devices prune their local scope on the next pull. See
  [spec 0030](specs/0030-clear-account-and-device-data.md).
- The backend is an optional sync service: server revisions, a cursor, batched
  push/pull, and tombstones. See
  [ADR 0018](decisions/0018-server-issued-change-feed.md).
- Account workspaces can receive a daily notification digest of due and
  overdue service reminders at the account's chosen local hour; Mondays append
  a weekly summary. Push is per device and email is one account-wide opt-in,
  enabled only when the server has VAPID keys or SMTP configured. The
  scheduler runs in the single API process. See
  [ADR 0031](decisions/0031-notification-scheduler-and-delivery.md) and
  [spec 0032](specs/0032-pwa-notifications.md).
- Local workspaces get foreground reminder alerts instead of server digests:
  opening or resuming the app with overdue or due-soon work shows a dismissible
  in-app alert linking to Service, and Settings can opt in to browser/device
  notifications for the same open/resume checks. Alerts stay on-device, work
  offline, deduplicate per day and reminder state, and never run while the app
  is closed. See [spec 0039](specs/0039-local-reminder-alerts.md).
- Local Settings shows backup confidence from the last full archive export:
  last backup age, total records, and records changed since. A local
  foreground alert nudges when there is no backup with at least three records
  or the backup is stale by age or changed records, with one-tap backup and a
  seven-day snooze; the summary is also recorded in workspace metadata and
  refreshed after local writes. See [spec 0041](specs/0041-backup-confidence-and-faster-logging.md).
- Same-record edits and delete-versus-edit surface a manual conflict review;
  out-of-order fill-ups are quarantined and excluded from totals until
  resolved. Both queues are server-owned so every device sees the same review
  state. Resolved losing versions are retained for 30 days, then purged. See
  [ADR 0016](decisions/0016-manual-sync-conflict-resolution.md) and
  [ADR 0021](decisions/0021-conflict-quarantine-retention-and-history.md).
- Sharing or membership changes increment an access version. The client resets
  its cursor, performs a full scoped resync, and prunes records outside the
  returned vehicle scope; queued writes for vehicles it can no longer reach are
  marked failed with `access_revoked`. See
  [ADR 0020](decisions/0020-access-version-scoped-resync.md).
- On iOS, the installed home-screen app is the durable local mode. In a Safari
  tab, onboarding, the local install notice, Settings, and Sync storage views
  explain that installing is the durable fix with three steps — Share, **Add
  to Home Screen**, **Add**. The guide appears only when not installed and
  warns that the Home Screen app starts with its own empty storage, so records
  in the tab need an archive export before installing and an import after.
  The app requests persistent storage where available; export and sync remain
  the recovery paths. The local-only Safari warning can be snoozed for seven
  days after a confirmation that explains the eviction risk, and returns when
  the snooze expires. See
  [spec 0038](specs/0038-ios-install-and-input-zoom.md).
- Safari hardening is covered by a Playwright WebKit smoke suite in desktop
  and iPhone viewports run in CI against the production build: local-workspace
  vehicle persistence, offline service-worker shell, blocked-storage error,
  form sizing, and CSV download. IndexedDB open failures retry and map blocked
  or quota errors to actionable messages; downloads defer object-URL revocation
  and iOS backup exports prefer Web Share; the push service worker refreshes
  subscriptions via `pushsubscriptionchange` and focuses/navigates an existing
  same-origin window on notification click. See
  [spec 0040](specs/0040-safari-support-hardening.md).
- With accounts, local data is namespaced per user. Sign-out asks whether to
  keep the local workspace or delete it; sync pauses when the token cannot be
  refreshed. See
  [ADR 0012](decisions/0012-authentication-and-data-isolation.md).

**Open**

- Background/service-worker sync while the app is closed.

## 10. Content and tone

**Known**

- Units are account-wide: one metric/imperial setting applies to every
  vehicle.
- Numbers carry units in the UI.

**Proposed**

- Concise, action-first copy in sentence case.
- Errors state what happened and what to do next.
- Avoid automotive jargon unless it is the term owners actually use.

**Open**

- Confirm language support (English only for v1?) and the default unit system.
- Currency is a display symbol chosen in Settings (see
  [ADR 0008](decisions/0008-currency-display-symbol.md)); amounts are stored
  as plain canonical numbers.

## 11. Existing decisions and conventions

- Contract-first: `docs/openapi.yaml` is hand-written and validated in CI.
- Explicit Alembic migrations; the API never migrates on startup.
- One root `.env`, read by the backend and by Vite via `envDir: ".."`.
- Path-filtered CI; do not mark workflows required until an always-run
  aggregator exists.
- `/health` stays top-level and runs `SELECT 1` per request.
- Installable PWA shell (see [ADR 0002](decisions/0002-installable-pwa-shell.md)).
- Semantic versioning with a shared `VERSION` file and release tags (see
  [ADR 0014](decisions/0014-semantic-versioning.md)).
- Source-available proprietary licensing: the root `LICENSE` governs the
  repository, third-party components keep their own terms, and external
  contributions require the inbound grant in `CONTRIBUTING.md` (see
  [ADR 0023](decisions/0023-source-available-proprietary-license.md)).

## 12. Decision map

| ADR | Status | Decision |
| --- | --- | --- |
| [0001](decisions/0001-adopt-decision-records.md) | Accepted | Adopt ADRs and feature briefs |
| [0002](decisions/0002-installable-pwa-shell.md) | Accepted | Installable PWA shell |
| [0003](decisions/0003-online-only-data.md) | Accepted | Online-only data in v1 |
| [0004](decisions/0004-cascade-vehicle-deletion.md) | Accepted | Cascade permanent vehicle deletion |
| [0005](decisions/0005-uuid-identifiers.md) | Accepted | UUID identifiers for domain resources |
| [0006](decisions/0006-canonical-metric-storage.md) | Accepted | Canonical metric measurement storage |
| [0007](decisions/0007-client-side-routing.md) | Accepted | Client-side routing with React Router |
| [0008](decisions/0008-currency-display-symbol.md) | Accepted | Currency as a display symbol |
| [0009](decisions/0009-persistent-tab-navigation.md) | Superseded | Persistent tab navigation |
| [0010](decisions/0010-server-state-caching.md) | Accepted | Server-state caching with TanStack Query |
| [0011](decisions/0011-local-first-offline-sync.md) | Superseded | Local-first offline sync |
| [0012](decisions/0012-authentication-and-data-isolation.md) | Accepted | Authentication, accounts, and data isolation |
| [0013](decisions/0013-derived-maintenance-reminders.md) | Accepted | Maintenance reminders are derived |
| [0014](decisions/0014-semantic-versioning.md) | Accepted | Semantic versioning and releases |
| [0015](decisions/0015-local-first-multi-device-sync.md) | Accepted | Local-first multi-device sync with optional accounts |
| [0016](decisions/0016-manual-sync-conflict-resolution.md) | Accepted | Manual resolution for sync conflicts |
| [0017](decisions/0017-indexeddb-local-store-ios-persistence.md) | Accepted | IndexedDB local store with iOS install persistence |
| [0018](decisions/0018-server-issued-change-feed.md) | Accepted | Server-issued change feed for sync |
| [0019](decisions/0019-account-linking-local-workspace.md) | Accepted | Account linking from a local workspace |
| [0020](decisions/0020-access-version-scoped-resync.md) | Accepted | Access-version scoped resync |
| [0021](decisions/0021-conflict-quarantine-retention-and-history.md) | Accepted | Conflict and quarantine retention with resolved history |
| [0022](decisions/0022-local-first-account-mode-sync-ready-bootstrap.md) | Accepted | Local-first account mode with a sync-ready bootstrap |
| [0023](decisions/0023-source-available-proprietary-license.md) | Accepted | Source-available proprietary licensing |
| [0024](decisions/0024-home-anchored-back-navigation.md) | Accepted | Home-anchored back navigation |
| [0025](decisions/0025-server-attachment-storage-and-admin-quotas.md) | Accepted | Server attachment storage and admin quotas |
| [0026](decisions/0026-admin-controlled-registration-and-invites.md) | Accepted | Admin-controlled registration and invite codes |
| [0027](decisions/0027-admin-allowlist-verified-user-ids.md) | Accepted | Admin allowlist uses verified user IDs |
| [0028](decisions/0028-clerk-webhooks-account-lifecycle.md) | Accepted | Clerk webhooks for account lifecycle |
| [0029](decisions/0029-single-host-podman-deployment.md) | Accepted | Single-host Podman deployment behind Nginx Proxy Manager |
| [0030](decisions/0030-service-first-navigation-and-settings-access.md) | Accepted | Service-first navigation with a Settings cog utility item |
| [0031](decisions/0031-notification-scheduler-and-delivery.md) | Accepted | In-process notification scheduler with web push and optional email |

Pending ADR candidates:

- Trips domain model and derivation.

## 13. Open questions

1. Which unit system is the default, and which currencies are required?
2. Which date and number pickers are acceptable without heavy dependencies?
3. Should trips be entered manually, or derived from fill-ups and odometer
   readings?
4. Should the Workshop look adopt a self-hosted display face?
