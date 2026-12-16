# CLAUDE.md

Guidance for working in this repository.

## What this is

OdoJournal is a multi-user car logger (fuel fill-ups for one or more vehicles,
with statistics and Fuelio-compatible import/export). Accounts are handled by
Clerk for account workspaces; a local workspace needs no account. Every
`/api/v1` request is authenticated and data is scoped to the caller. The
repository has a FastAPI backend with a migrated SQLite database, incremental
sync endpoints, and a `GET /health` endpoint, and an installable React PWA with
Home, Vehicles, Stats, Activity, Settings, a `/sync` review screen, and a
first-launch workspace choice. Reads are local-first; account writes queue in a
coalescing outbox and sync with server revisions. Maintenance and reminders are
implemented; trips are not.

Two components live in one repository:

- `backend/` — API, persistence, Alembic migrations, pytest suite
- `frontend/` — React 19 + TypeScript + Vite PWA shell, Vitest suite

## Canonical commands

Run backend commands from `backend/`:

| Task | Command |
| --- | --- |
| Install | `uv sync` |
| Migrate | `mkdir -p var && uv run alembic upgrade head` |
| Run API | `uv run uvicorn app.main:app --reload --host 127.0.0.1 --port 8000` |
| Test | `uv run pytest` |
| Lint | `uv run ruff check .` |
| Format check | `uv run ruff format --check .` |

Run frontend commands from `frontend/`:

| Task | Command |
| --- | --- |
| Install | `npm install` |
| Run | `npm run dev` |
| Test | `npm test -- --run` |
| WebKit E2E | `npm run test:e2e` |
| Lint | `npm run lint` |
| Type-check | `npm run typecheck` |
| Build | `npm run build` |

Whole stack from the repository root:

```bash
cp .env.example .env
(cd backend && uv sync)
(cd frontend && npm install)
./scripts/dev.sh
```

```bash
./scripts/check.sh --fast   # linters + tests for a tight edit loop
./scripts/check.sh          # full: adds the build, OpenAPI, and docs checks
```

## Conventions

- **Contract-first.** `docs/openapi.yaml` (OpenAPI 3.1) is the hand-written
  source of truth for every endpoint. Change it alongside any API change, and
  keep `backend/tests/test_contract.py` validating live responses against it.
  Do not generate the contract from FastAPI.
- **Explicit migrations.** Apply schema changes with
  `uv run alembic upgrade head`. The API never migrates on startup. Add
  revisions under `backend/migrations/versions/`; keep them portable (no
  SQLite-only DDL) in case the project moves to PostgreSQL.
- **Semantic versioning.** The repository-root `VERSION` file is the source of
  truth (SemVer 2.0.0); `/api/v1` stays the API URL major. Bump and sync all
  manifests, the generated backend version, and the OpenAPI `info.version`
  with `python3 scripts/version.py set X.Y.Z`, then update `CHANGELOG.md` and
  tag the release `vX.Y.Z`. `./scripts/check.sh` verifies consistency (ADR
  0014).
- **Licensing.** OdoJournal is source-available and proprietary, not open source.
  The root `LICENSE` governs the repository, `CONTRIBUTING.md` sets the inbound
  contribution grant, and third-party components keep their own terms in
  `THIRD_PARTY_NOTICES.md` and the license files beside them (ADR 0023). Do
  not add per-file SPDX headers or strip existing notices.
- **Configuration through the root `.env`.** Every variable is documented in
  `.env.example`, including the Clerk issuer and publishable key. Backend
  settings live in `app/config.py` (pydantic settings); Vite reads the same
  file via `envDir: ".."`. Never commit `.env`.
- **Production deployment.** The target is one Arch Linux host running
  rootless Podman with user lingering and Nginx Proxy Manager terminating TLS
  for `mawter.skrollr.com`. `deploy/` owns the API/web Containerfiles, the
  Caddy web leaf, Quadlet templates, env examples, and the deploy/backup
  scripts. Until a registry exists, the host builds tagged images from a clean
  git ref (default `origin/master`, or a pinned tag/SHA); never deploy from a
  dirty checkout. SQLite and attachments live
  under `$HOME/containers/odojournal/data`, the API is unpublished, migrations run
  explicitly before restart, and only one API replica is valid (ADR 0029,
  spec 0024).
- **Path-filtered CI.** `backend-ci.yml` runs for `backend/**`,
  `docs/openapi.yaml`, and itself; `frontend-ci.yml` runs for `frontend/**`
  and itself. Do not mark them required until an always-run aggregator job
  exists.
- **Authentication and isolation.** Clerk tokens are verified in
  `app/auth.py`; every `/api/v1` route depends on `get_current_user`. Scope
  queries through `app/access.py` (`owner_id` or `vehicle_members`); never
  trust a client-supplied owner. Sharing roles are owner / editor / viewer
  (ADR 0012). `/health` stays public.
- **Administration.** `ADMIN_USER_IDS` (verified Clerk subjects, recommended)
  and `ADMIN_EMAILS` (case-insensitive, requires an email claim in the token)
  gate `/api/v1/admin/*` and surface `is_admin` on `/api/v1/me`; no admin flag
  is stored. `/admin` also shows aggregate product analytics from
  `/api/v1/admin/analytics` (opens, active seconds, active users, cars, total
  odometer, daily series). Client tracking lives in `frontend/src/analytics/`,
  sends coarse anonymous batches to the top-level public `POST /analytics/events`,
  and is on by default with an opt-out in Settings; no record content is sent
  (ADR 0033, spec 0036). Token email claims only upgrade placeholder addresses; Clerk
  webhooks own later profile changes. `GET /api/v1/admin/users` lists every
  account with sync activity, vehicle and attachment counts, usage, and quota;
  `PATCH /api/v1/admin/users/{user_id}` edits `attachment_quota_bytes`
  (default 50 MiB). The `/admin` PWA screen is not a tab and is linked from
  Settings only for admins (ADR 0025).
- **Registration and invites.** `registration_settings` is a database
  singleton (a missing row means registration is enabled) and `invite_codes`
  stores single-use codes. Admins manage both from `/admin`. `get_current_user`
  provisions an unseen provider subject only when registration is open or the
  first request carries a valid `X-OdoJournal-Invite-Code`; existing accounts and
  the local workspace bypass the gate. The frontend account access gate must
  succeed before the sync engine starts (ADR 0026, spec 0022).
- **Account lifecycle webhooks.** `POST /webhooks/clerk` is top-level and
  public but requires Clerk's Svix signature (`CLERK_WEBHOOK_SECRET`, five
  minute tolerance). `user.updated` syncs verified email and display name;
  `user.deleted` writes a `deleted_accounts` tombstone and hard-deletes the
  user, relying on foreign-key cascades. `get_current_user` returns 401 for a
  tombstoned subject so an unexpired token cannot recreate the account. Never
  trust profile fields supplied by the browser (ADR 0028, spec 0023).
- **Maintenance entry points.** Home's floating add button opens a chooser for
  **Refuel** and **Log service**, and the **Next up** card ranks urgent
  services across active vehicles. Home does not duplicate the selected
  vehicle's schedule; that detail lives on the vehicle screen. Vehicle screens
  use a primary **Log service** action. Keep the label consistent rather than
  reverting to “Add maintenance”. Starter templates preselect oil change, oil
  filter, tires, and inspection; do not silently add an oil filter to every
  oil-change record (spec 0026, spec 0027).
- **Health semantics.** `GET /health` runs `SELECT 1` per request and returns
  200 `{"status":"ok","database":"connected"}` or 503
  `{"status":"unhealthy","database":"disconnected"}`.
- **Installable PWA shell.** `frontend/public/manifest.webmanifest` and
  `frontend/public/icons/` hold the install metadata; `vite-plugin-pwa`
  generates the Workbox service worker at build time and `src/main.tsx`
  registers it in production only. The 3D service map chooses a model by
  vehicle: `frontend/public/models/lc200-claveranass/scene.glb` (Land Cruiser
  200 by claveranass) or
  `frontend/public/models/civic-2000-5spokehubcap/scene.glb` (2000 Honda Civic
  by 5spokehubcap), both CC-BY-4.0 with `CREDITS.md` and `license.txt` beside
  them. Keep both attributions in the map caption and Settings if the models
  or their derivatives are used. The app shell is precached while API calls
  stay network-only, so offline use shows the shell with a *Disconnected*
  status. Icon PNGs are generated from the SVG sources beside them
  (`rsvg-convert -w <px> -h <px> icon.svg -o <name>.png`). Verify with
  `npm run build && npm run preview`.
- **Written proposals.** `docs/design.md` is the living whole-app and UI
  design overview. Architecture and process decisions live in
  `docs/decisions/` as numbered ADRs; new domain features start as a brief in
  `docs/specs/`. Maintain all three with the project skills under
  `.claude/skills/` (`/design`, `/spec`, `/adr`, `/docs-check`); Claude
  creates and updates these files and indexes rather than asking the user to
  hand-edit them. Keep them short and update `docs/openapi.yaml` alongside any
  API change.
- **First-run onboarding.** `odojournal.onboarding.v1` in localStorage marks the
  guided tour done. `OnboardingGate` sends a workspace with no local data to
  `/welcome`; existing local data auto-completes it. The guide previews core
  features and a static sample dashboard (never persisted), offers persistent
  storage, and hands off to `/vehicles/new?onboarding=1`. Settings can replay it. Browser permission
  requests go through `frontend/src/pwa/permissions.ts` and the shared
  `StoragePermission` component; only persistent storage is requested today
  (spec 0025).
- **Local-first workspace and sync.** First launch chooses a local workspace or
  an account and stores the choice under `odojournal.workspace`. Local mode must
  not initialise Clerk or call `/api/v1`; reads and writes go through
  `frontend/src/data/repository.ts`, backed by the `idb` stores in
  `frontend/src/local/`. Signed-in account mode uses the existing REST path
  only until the first complete pull sets `sync_ready`; afterwards reads and
  writes are local-first and the engine in
  `frontend/src/data/sync-engine.ts` pulls and pushes. Persist all four entity
  types plus the outbox, meta, conflicts, and quarantine stores. Local mode
  writes are marked non-syncable. Account linking from a local workspace lives
  in `frontend/src/data/workspace-link.ts`, reuses the existing idempotent
  creates, merges additively, keeps the local workspace as a recovery copy, and
  clears the account database's sync meta/conflicts/quarantine/outbox before
  its first pull (ADR 0019, ADR 0022). The only network exception while
  analytics is enabled is the coarse top-level `/analytics/events` batch
  (ADR 0033).
- **Sync protocol.** Every syncable backend row has a globally unique
  `revision` and a nullable tombstone; `GET /api/v1/sync/pull`,
  `POST /api/v1/sync/push`, and `POST /api/v1/sync/conflicts/{id}/resolve`
  live in `backend/app/sync.py`. Revisions are allocated with
  `app/revisions.py` before domain validation and never reused. Deletes are
  soft; reads and ordering filter tombstones, fill-up reads exclude quarantined
  rows by default, and access changes bump `users.access_version` through
  `app/access.py` (ADR 0018, ADR 0020, ADR 0021). The review screen at
  `/sync/conflicts/:conflictId` reads the local conflict mirror; resolving is
  server truth applied locally with no outbox operation, and it clears the
  kept record's conflict state so editing resumes.
- **Quarantine review.** Quarantine is server-owned through
  `fill_up.quarantined_at`/`quarantine_reason`; there is no quarantine entity
  or route. Default reads exclude quarantined rows, while `/sync` and the edit
  form use `include_quarantined`. `/sync` Correct opens the normal edit route
  with `?from=sync`; a still-quarantined row is editable and the server
  revalidates the whole log, so the form skips only its client-side
  odometer-order comparison. The local row keeps the flag until the push
  result; never clear it optimistically. Discard is a confirmed normal delete
  (local delete plus queued delete after `sync_ready`, so it works offline)
  and is refused for a record whose local sync state is `conflict`; review the
  conflict first.
- **Local attachments.** Stage 1 attachments (photos, receipts, invoices, and
  vehicle documents) are device-only: metadata and bytes live in the
  `attachments`/`attachment_files` IndexedDB stores and never enter the sync
  outbox. Images are re-encoded to strip EXIF/GPS and apply orientation, HEIC
  is converted locally, optimization defaults to a 1600px long edge with a
  Full HD opt-in, and identical processed files are deduplicated by SHA-256.
  The UI lives in `frontend/src/attachments/`; `/records` is the cross-vehicle
  library (not a tab). Settings owns ZIP backup/restore and storage warnings.
  Keep PDF viewing on the lazy `pdf.js` canvas path and never render an
  attachment as HTML/SVG (spec 0020).
- **Domain scope.** Vehicles are implemented end to end: `/api/v1/vehicles`
  on the backend and the frontend Vehicles screen (list, create, edit,
  archive, restore, permanent delete, and the app-wide units setting). Do not
  add fill-ups, maintenance, trips, auth, or deployment infrastructure without
  a feature brief in `docs/specs/` (and an ADR when the choice is hard to
  reverse). `/health` stays top-level.
- **Frontend shell.** `react-router-dom` routes `/`, `/vehicles`,
  `/vehicles/new`, `/vehicles/:vehicleId`, `/vehicles/:vehicleId/edit`,
  `/vehicles/:vehicleId/diagram`, `/activity`, `/records`, `/reminders`,
  `/search`, `/settings`, `/admin`, `/welcome`, `/sync`, and
  `/sync/conflicts/:conflictId`. The shell is a bottom tab bar on mobile and a
  left rail on desktop. `/sync`, `/admin`, and `/welcome` are not tabs. Keep API calls under
  `src/api/` and format measurements through `src/units.ts`.

## Design, spec, and ADR workflow

Use the project skills proactively — do not wait to be asked:

- **`/design`** — for overall product and UI design: flows, screen inventory,
  navigation, design tokens, component conventions, accessibility, and content
  tone. It updates `docs/design.md` in place and marks statements
  Known/Proposed/Open.
- **`/spec`** — when the user wants to plan, scope, or start a feature, create
  or update `docs/specs/NNNN-*.md`, fill the template, update the index, and
  run the checker. When the user says "let's add X", spec it first.
- **`/adr`** — when a hard-to-reverse or architecture-level decision is made,
  record it in `docs/decisions/` and handle superseding.
- **`/docs-check`** — run `python3 scripts/check_docs.py` after any edit under
  `docs/design.md`, `docs/decisions/`, or `docs/specs/`; fix failures.

The user supplies intent and approval. Claude owns the bookkeeping: numbering,
template filling, indexes, statuses, and link checks. Keep the design doc at
the whole-app level and route per-feature behavior to a brief, point decisions
to an ADR, and endpoint shapes to `docs/openapi.yaml`.

## Verification expectations

Before finishing a change, run `./scripts/check.sh` (both test suites, both
linters, the frontend type-check and production build, the OpenAPI validator,
and the docs checker). Use `./scripts/check.sh --fast` during the edit loop;
it skips only the build, OpenAPI, and docs steps.
