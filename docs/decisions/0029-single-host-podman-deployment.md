# 0029. Single-host Podman deployment behind Nginx Proxy Manager

- Status: Accepted
- Date: 2026-12-10
- Supersedes: —
- Superseded by: —

## Context

OdoJournal is a local-first PWA with a FastAPI API, a SQLite database, and
(future) filesystem attachments. It needs a small production deployment for a
single owner and invited users. The available host is a separate Arch Linux
machine running rootless Podman with systemd user lingering and an existing
Nginx Proxy Manager (NPM) that already terminates TLS for other services.

The app requires HTTPS for Clerk, same-origin API calls avoid CORS and service
worker complications, and Clerk webhooks need a stable public URL. SQLite and
local attachment files mean a single API process and single host are the
correct first target. A registry or CI image pipeline is desirable later but
should not block the first deployment.

## Decision

- **One host, rootless Podman Quadlets, user systemd.** Run the API and web
  containers as the deploy user with lingering enabled. Use Quadlet `.network`
  and `.container` files; their `[Install]` sections register the services for
  boot through the systemd generator.
- **NPM terminates public TLS.** `mawter.skrollr.com` points at the host; NPM
  issues/renews certificates and proxies to the web container's published
  host port (default `8092`). The API is never published.
- **Caddy is the web leaf.** A Caddy container serves the built PWA from the
  web image, applies cache headers, and proxies `/api/*`, `/health`, and
  `/webhooks/*` to `odojournal-api:8000` on a private Podman network. The browser
  sees one origin, so `VITE_API_BASE_URL=/`.
- **Persistent data under the deploy user's home.** SQLite and attachments
  live under `$HOME/containers/odojournal/data`, bind-mounted at `/data`, because
  the host has no writable `/srv` directory. Runtime secrets live in
  `~/.config/odojournal/odojournal.env` with mode 600. The repository contains
  examples only.
- **Host builds without a registry for now.** A deploy script defaults to
  `origin/master` and also accepts a pinned tag or commit. It builds
  `odojournal-api:<version>-<sha>` and `odojournal-web:<version>-<sha>` with Podman,
  backs up SQLite, stops the API, runs `alembic upgrade head`, renders the
  Quadlets with the new image tags, restarts, and health-checks. Image names
  remain registry-compatible so GHCR or another registry can replace host
  builds later.
- **Explicit migrations, brief downtime.** Do not migrate at API startup.
  A few seconds of API unavailability is acceptable; Caddy continues serving
  the PWA shell while the API restarts.
- **Backups before each deploy plus a scheduled backup.** Keep a local SQLite
  backup and attachments archive; copy them off the host with restic, borg, or
  an equivalent. Test restore.
- **Do not host the UI on a separate free static service in this phase.**
  Same-origin serving avoids CORS, Clerk origin configuration, PWA scope
  differences, and another deployment surface. A CDN can be placed in front
  of the same domain later.

## Consequences

- Production needs only Podman, git, sqlite, curl, and systemd on the host;
  Node and Python run inside build stages. All runtime paths live under the
  deploy user's home, so no root-owned directory or sudo is needed after the
  prerequisites.
- Every deploy rebuilds images on the host. This is slower than pulling images
  and uses host CPU/disk; moving to CI-pushed images later is a small change
  to image names and the deploy script.
- The host is a single point of failure. SQLite and local attachments rule out
  horizontal scaling until the persistence layer changes.
- NPM must be able to reach the web container's published port. Because NPM
  runs in Docker, the forward target may need the host LAN address or
  `host.docker.internal` with host-gateway. The port must be reachable from NPM
  but blocked from the public internet by the host firewall.
- Image tags are local and immutable per build; old images accumulate until
  pruned. Rollback uses a previous image and the database backup taken before
  the migration.
- The web container is the only public-facing app port; Clerk webhooks are
  proxied through it on the same origin.
- Backup and restore remain an operational responsibility. The scaffolding
  creates local backups and timer units, not off-site retention.

## Alternatives considered

- **Push source over SSH and run from a production checkout** — rejected:
  mutable working tree, no immutable artifact, and unclear rollback.
- **Build on the host from `git pull` with no image tags** — rejected: the
  deploy script still builds, but uses named tags and a clean detached ref so
  rollback and audit are possible.
- **GHCR/CI images from day one** — deferred by product choice; the image
  names and tag scheme leave room to adopt it later.
- **Caddy as the public TLS edge** — rejected because NPM already owns 80/443
  and certificates on the host.
- **Separate free static hosting for the UI** — rejected for now: it splits
  origins, complicates Clerk/PWA/CORS, and adds a third-party dependency for
  little benefit.
- **Docker Compose or Kubernetes** — rejected: Compose adds a second runtime
  and lacks the existing systemd Quadlet workflow; Kubernetes is vastly
  oversized for one SQLite writer.
- **Multiple API replicas** — rejected: SQLite and filesystem attachments do
  not support safe shared multi-writer deployment.
