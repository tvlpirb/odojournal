# OdoJournal

Track fuel fill-ups, maintenance, and trips for one or more vehicles.

The repository contains a FastAPI backend with a migrated SQLite database and
incremental sync, and an installable React PWA with Home, Vehicles, Stats,
Activity, Reminders, Settings, and a `/sync` review screen. It supports
vehicles, fill-ups, maintenance records, reminders, statistics, and
Fuelio-compatible import/export. A local workspace needs no account; signing in
adds multi-device sync. Trips are not implemented yet.

## Repository layout

```
backend/            API, persistence, migrations, tests
  app/              FastAPI app, settings, database, models, schemas, routes
  migrations/       Alembic environment and revisions
  tests/            pytest health, database, settings, and contract tests
  alembic.ini
  pyproject.toml
frontend/           React + TypeScript PWA shell (Vite + vite-plugin-pwa)
  public/           Web app manifest and install icons
  src/              App shell, vehicle screens, API client, unit preference
  tests/            Vitest component, client, PWA, vehicle, and unit tests
  index.html
  package.json
  vite.config.ts
landing/            Static marketing page for odojournal.com (no build step)
scripts/
  dev.sh            One-command local stack
deploy/             Rootless Podman production deployment (Containerfiles, Quadlets, NPM docs)
docs/
  design.md         Living whole-app and UI design overview
  openapi.yaml      Hand-written OpenAPI 3.1 contract (source of truth)
  decisions/        Architecture decision records (ADRs)
  specs/            Feature briefs
.github/workflows/  Path-filtered backend and frontend CI
.env.example        Every supported environment variable
CLAUDE.md           Agent-facing repo guide
LICENSE             Source-available proprietary license
CONTRIBUTING.md     Contribution terms and inbound rights grant
THIRD_PARTY_NOTICES.md  Third-party asset and dependency licenses
.gitignore          Ignored build, env, and local database files
```

## Prerequisites

- Python 3.14 with [uv](https://docs.astral.sh/uv/)
- Node.js 22 with npm
- No root access or system services are required

## Quick start

```bash
cp .env.example .env
(cd backend && uv sync)
(cd frontend && npm install)
./scripts/dev.sh
```

`scripts/dev.sh` applies migrations, starts the API and Vite with prefixed
logs, and stops both on Ctrl-C. Open http://localhost:5173 — the shell should
show **Connected**. Stop the stack with Ctrl-C.

## Backend

All backend commands run from `backend/`.

```bash
cd backend

# Install application and development dependencies (creates .venv and uv.lock)
uv sync

# Create the local SQLite directory, then apply migrations
mkdir -p var
uv run alembic upgrade head

# Run the API alone
uv run uvicorn app.main:app --reload --host 127.0.0.1 --port 8000

# Tests (health, database, settings, CORS, contract conformance)
uv run pytest

# Lint and format check
uv run ruff check .
uv run ruff format --check .
```

The API connects to `DATABASE_URL` (default `sqlite:///var/dev.db`, i.e.
`backend/var/dev.db`). Override it in the root `.env` or the environment.
Migrations are explicit — the API never migrates itself.

## Frontend

All frontend commands run from `frontend/`.

```bash
cd frontend

# Install dependencies (creates package-lock.json)
npm install

# Start the Vite dev server (http://localhost:5173 by default)
npm run dev

# Unit and component tests (Vitest + React Testing Library)
npm test -- --run

# Lint and type-check
npm run lint
npm run typecheck
```

The app requests `GET {VITE_API_BASE_URL}/health` on the Home screen and shows
**Checking**, **Connected**, or **Disconnected**. It reads
`VITE_API_BASE_URL` from the repository-root `.env`
(`vite.config.ts` sets `envDir: ".."`), falling back to
`http://localhost:8000` when unset. To build for production, run
`npm run build`.

The Vehicles screen lists vehicles and supports add/edit, archive/restore, and
permanent deletion. Forms are full-page on mobile and a side panel on desktop.
Settings stores an app-wide metric/imperial preference; the API stores
measurements canonically in kilometers and the client converts for display.

### Install as an app (PWA)

The frontend is installable on desktop and mobile. Browsers require HTTPS (or
`localhost`) for service workers, and this project only registers the worker
from a production build, so use the preview server:

```bash
npm run build
npm run preview
```

Open the preview URL and use the browser's install action — Chrome/Edge: the
install icon in the address bar or menu → **Install OdoJournal**; Safari/iOS:
**Share → Add to Home Screen**. Once installed it opens in its own window and
the app shell works offline. API calls stay network-only, so the health
indicator shows **Disconnected** while the backend is unreachable.

Install metadata lives in `public/manifest.webmanifest` and
`public/icons/`. `vite-plugin-pwa` generates `dist/sw.js` at build time, and
`src/main.tsx` registers it only in production. Icons are generated from the
SVG sources beside them with `rsvg-convert`.

## Local stack

From a clean checkout with dependencies installed:

```bash
cp .env.example .env
(cd backend && uv sync)
(cd frontend && npm install)
./scripts/dev.sh
```

The script:

1. Loads the root `.env` (falling back to `.env.example` if it is absent).
2. Creates `backend/var/` and runs `uv run alembic upgrade head`.
3. Fails with a clear message if the API or frontend port is already in use.
4. Starts uvicorn and Vite with `[api]` / `[web]` log prefixes.
5. Traps `INT`/`TERM` and stops both processes, releasing their ports.

Default URLs: API at http://localhost:8000/health, web at
http://localhost:5173. Change `API_PORT` / `FRONTEND_PORT` in `.env` if those
ports are taken (also update `VITE_API_BASE_URL` and `CORS_ORIGINS` to match).

With `API_HOST=0.0.0.0` (the default), the API is also reachable from other
devices on your local network. The script prints the LAN URLs, adds the LAN
frontend origin to `CORS_ORIGINS`, and points `VITE_API_BASE_URL` at the LAN
address automatically — so a phone on the same Wi-Fi can load the full web app
at `http://<your-lan-ip>:5173` and reach the API. API requests still require a
valid Clerk token; use `API_HOST=127.0.0.1` if you do not want the API
reachable from the LAN at all.

### Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | `sqlite:///var/dev.db` | SQLAlchemy URL (relative to `backend/`) |
| `API_HOST` | `0.0.0.0` | API bind host (`0.0.0.0` = LAN-reachable; `127.0.0.1` = this machine only) |
| `API_PORT` | `8000` | API bind port |
| `CORS_ORIGINS` | `http://localhost:5173` | Comma-separated allowed browser origins |
| `VITE_API_BASE_URL` | `http://localhost:8000` | API origin used by the web app |
| `FRONTEND_PORT` | `5173` | Vite dev-server port |

`.env` is git-ignored; `.env.example` is committed.

## Production deployment

The production target is a single Arch Linux host running rootless Podman
Quadlets behind an existing Nginx Proxy Manager at
`https://mawter.skrollr.com`. The web container serves the PWA and proxies the
API on the same origin; SQLite and attachments live in a persistent host
directory. See [`deploy/README.md`](deploy/README.md) for host setup, Clerk,
NPM, first deploy, updates, rollback, and backups. The deployment architecture
is recorded in [ADR 0029](docs/decisions/0029-single-host-podman-deployment.md).

## API contract

The authoritative HTTP contract lives at [`docs/openapi.yaml`](docs/openapi.yaml).
It is validated in CI and server responses are checked against it by the
backend test suite.

The backend currently exposes `GET /health` and the vehicle resource under
`/api/v1/vehicles` (list, create, get, update, archive, restore, permanent
delete). The frontend consumes these endpoints from the Home, Vehicles, and
Settings screens.

## Design, decisions, and feature briefs

The living whole-app and UI design overview is
[`docs/design.md`](docs/design.md): product intent, flows, screen inventory,
navigation, visual language, component conventions, and open questions.
Architecture and process decisions are recorded as short ADRs in
[`docs/decisions/`](docs/decisions/). New domain features start as a brief in
[`docs/specs/`](docs/specs/) before implementation. All three are reviewed
through pull requests.

These documents are AI-managed. Ask Claude to "update the design", "spec out
X", or "record an ADR for Y" (equivalently `/design`, `/spec`, and `/adr`);
the project skills under `.claude/skills/` create or update the file, number
it where applicable, update the index, and run
`python3 scripts/check_docs.py`. The Markdown stays human-readable and
directly editable. Use `/docs-check` to validate the design date, numbering,
statuses, index coverage, and links.

- [Design overview](docs/design.md)
- [ADR 0001 — Adopt ADRs and feature briefs](docs/decisions/0001-adopt-decision-records.md)
- [ADR 0002 — Installable PWA shell](docs/decisions/0002-installable-pwa-shell.md)

## CI

Two GitHub Actions workflows, each path-filtered so unrelated changes skip it:

| Workflow | Triggers on | Steps |
| --- | --- | --- |
| `backend-ci.yml` | `backend/**`, `docs/openapi.yaml`, itself | `uv sync --locked`, `ruff check`, `ruff format --check`, `pytest`, `openapi-spec-validator` |
| `frontend-ci.yml` | `frontend/**`, itself | `npm ci`, `npm run lint`, `npm run typecheck`, `npm test -- --run`, `npm run build`, PWA artifact checks |

A backend-only change runs Backend CI and skips Frontend CI; a frontend-only
change does the reverse; a change to the shared contract (`docs/openapi.yaml`)
runs Backend CI. Workflow files are included in their own filters so a filter
edit is exercised.

Because path-filtered workflows report "skipped" on unrelated pull requests,
do not configure them as required status checks until an always-run aggregator
job is added (see `docs/design.md`, "Existing decisions and conventions").

## License

OdoJournal is **source-available, not open source**. The repository is published
so the code can be read and studied, and so individuals can run and modify it
for their own personal, non-commercial use. It may not be redistributed,
published, or used for commercial purposes, and modified versions must stay
private. The copyright holder retains all commercial rights and may stop
publishing the source or license future versions under different terms.

See [`LICENSE`](LICENSE) for the binding terms. Commercial licensing is
available from the copyright holder. External contributions require a prior
written agreement; see [`CONTRIBUTING.md`](CONTRIBUTING.md).

Third-party assets and dependencies remain under their own licenses, including
the CC-BY-4.0 vehicle models. See
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) and the license files beside
the assets.
