# Production deployment

OdoJournal runs as two rootless Podman Quadlets on one Arch Linux host:

```text
Internet
  │  https://mawter.skrollr.com
  ▼
Nginx Proxy Manager (TLS) ── http://<host>:8092 ──► odojournal-web (Caddy)
                                                      ├─ /             static PWA
                                                      └─ /api, /health,
                                                         /webhooks,
                                                         /analytics    odojournal-api:8000
                                                                         │
                                                              $HOME/containers/odojournal/data
                                                              ├─ odojournal.db
                                                              └─ attachments/
```

Only the web container publishes a host port. The API stays on the private
`odojournal` Podman network.

## Renaming an existing Mawter host

The production hostname remains `mawter.skrollr.com` until the staged domain
cutover (ADR 0032). Container, network, unit, env, and data names have moved
from `mawter` to `odojournal`. To migrate an existing host:

1. Stop the old stack and backup timer:
   `systemctl --user disable --now mawter-backup.timer mawter-api mawter-web`.
2. Move the data, backups, and configuration directories:
   `mkdir -p "$HOME/containers/odojournal"`;
   `mv "$HOME/containers/mawter/data" "$HOME/containers/odojournal/data"`;
   `mv "$HOME/containers/mawter/backups" "$HOME/containers/odojournal/backups"`;
   `mv "$HOME/containers/odojournal/data/mawter.db" "$HOME/containers/odojournal/data/odojournal.db"`;
   `mv "$HOME/.config/mawter" "$HOME/.config/odojournal"`;
   rename `mawter.env` to `odojournal.env`. Update `DATABASE_URL` to
   `sqlite:////data/odojournal.db`; keep `CORS_ORIGINS` and Clerk/domain values
   on `mawter` until the domain cutover. Leave the old `containers/mawter` tree
   in place until the new deploy is verified. Clone the new checkout under
   `$HOME/containers/odojournal/src`.
3. Remove the old units, containers, network, and Quadlet files:
   `rm -f "$HOME/.config/containers/systemd/mawter-api.container" "$HOME/.config/containers/systemd/mawter-web.container" "$HOME/.config/containers/systemd/mawter.network"`;
   `podman rm -f mawter-api mawter-web`; `podman network rm mawter`; remove the
   old `mawter-backup` user service/timer files.
4. Install the new `odojournal-backup` service/timer using the commands below,
   then run `./deploy/odojournal-deploy`.

If you overrode `MAWTER_ROOT`, `MAWTER_DATA_DIR`, `MAWTER_BACKUP_DIR`,
`MAWTER_ENV_FILE`, `MAWTER_BUILD_ENV_FILE`, `MAWTER_QUADLET_DIR`, or
`MAWTER_WEB_PORT`, rename those overrides to the matching `ODOJOURNAL_*`
variables.

## Host prerequisites

```bash
sudo pacman -S --needed podman git sqlite curl
sudo loginctl enable-linger "$USER"
```

The deploy user must be able to run rootless Podman and `systemctl --user`.
The NPM instance keeps ownership of ports 80/443 and certificates.

Create the runtime paths and source checkout under your home. No `/srv` or
root-owned directory is required:

```bash
mkdir -p "$HOME/containers/odojournal"/{src,data,backups}
mkdir -p "$HOME/containers/odojournal/data/attachments"
mkdir -p "$HOME/.config/odojournal"

git clone git@github.com:tvlpirb/odojournal.git "$HOME/containers/odojournal/src"
cd "$HOME/containers/odojournal/src"
```

The scripts default to `$HOME/containers/odojournal` for data and backups. If the
checkout lives elsewhere, run the deploy script from that checkout; the runtime
root stays under your home unless you override `ODOJOURNAL_ROOT`,
`ODOJOURNAL_DATA_DIR`, or `ODOJOURNAL_BACKUP_DIR`.

## Configuration

Create the runtime environment file:

```bash
cp deploy/odojournal.env.example "$HOME/.config/odojournal/odojournal.env"
chmod 600 "$HOME/.config/odojournal/odojournal.env"
$EDITOR "$HOME/.config/odojournal/odojournal.env"
```

At minimum set:

- `CLERK_ISSUER` from the Clerk production instance's API keys page.
- `CLERK_WEBHOOK_SECRET` from the Clerk webhook endpoint.
- `ADMIN_USER_IDS` with your Clerk user ID (Settings shows **Account ID**).
- `DATABASE_URL=sqlite:////data/odojournal.db`.
- `ATTACHMENT_STORAGE_DIR=/data/attachments`.
- `CORS_ORIGINS=https://mawter.skrollr.com`.
- `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` from
  `npx web-push generate-vapid-keys` to enable Web Push. Set
  `VAPID_SUBJECT` to a contact `mailto:` address. Leave the keys empty to
  disable push.
- Optional `SMTP_HOST`, `SMTP_PORT`, `SMTP_USERNAME`, `SMTP_PASSWORD`,
  `SMTP_FROM`, `SMTP_STARTTLS`, and `SMTP_SSL` to enable account email
  digests. Leave `SMTP_HOST` and `SMTP_FROM` empty to disable email.

Create the public web build file:

```bash
cp deploy/build.env.example "$HOME/.config/odojournal/build.env"
chmod 600 "$HOME/.config/odojournal/build.env"
$EDITOR "$HOME/.config/odojournal/build.env"
```

`VITE_API_BASE_URL=/` must stay relative. Set
`VITE_CLERK_PUBLISHABLE_KEY=pk_live_...` from the production instance. The
publishable key is baked into the web image; if it changes, rebuild and
redeploy.

### Clerk production

Use a **development** Clerk instance for local work and a **production**
instance for `mawter.skrollr.com`. Users and keys do not transfer between them.

1. **Create/select the production instance.** In Clerk, deploy or switch the
   application to its production instance. Clerk will ask for a custom domain
   (typically `clerk.mawter.skrollr.com`) and show DNS records. Add every CNAME
   and mail record Clerk lists at your DNS provider, then wait for Clerk to
   verify the domain.

   Clerk shows record names relative to the DNS zone. For the app at
   `mawter.skrollr.com` in the `skrollr.com` zone, the records are:

   | Name in Clerk | Full hostname | Type | Value |
   | --- | --- | --- | --- |
   | `clerk.mawter` | `clerk.mawter.skrollr.com` | CNAME | `frontend-api.clerk.services` |
   | `accounts.mawter` | `accounts.mawter.skrollr.com` | CNAME | `accounts.clerk.services` |
   | `clkmail.mawter` | `clkmail.mawter.skrollr.com` | CNAME | Copy `mail.<instance>.clerk.services` from Clerk |
   | `clk._domainkey.mawter` | `clk._domainkey.mawter.skrollr.com` | CNAME | Copy the DKIM value from Clerk |
   | `clk2._domainkey.mawter` | `clk2._domainkey.mawter.skrollr.com` | CNAME | Copy the second DKIM value from Clerk |
   | `_dmarc.mawter` | `_dmarc.mawter.skrollr.com` | TXT | Copy the full DMARC value from Clerk |

   In Cloudflare or another provider that appends the zone, enter the Name
   exactly as shown above. If the provider asks for a fully qualified name,
   use the **Full hostname** column. Set every Clerk CNAME to **DNS only**
   (grey cloud); proxying breaks Clerk's verification and email records. Do
   not create a duplicate DMARC TXT record at the same name. If the zone has
   CAA records, allow Clerk's certificate authority or verification will fail.
2. **Configure sign-in.** Choose the providers you want (email/password,
   Google, etc.) and complete any email verification or sender-domain setup
   Clerk requests. Keep Clerk sign-ups available: OdoJournal's registration toggle
   and invite codes are enforced by the app, but a person still needs a Clerk
   identity before they can reach the invite screen.

   After adding the records, verify each section in Clerk. Useful checks:

   ```bash
   dig +short CNAME clerk.mawter.skrollr.com
   dig +short CNAME accounts.mawter.skrollr.com
   dig +short CNAME clkmail.mawter.skrollr.com
   dig +short CNAME clk._domainkey.mawter.skrollr.com
   dig +short CNAME clk2._domainkey.mawter.skrollr.com
   dig +short TXT _dmarc.mawter.skrollr.com
   ```

   If verification stalls, check for a proxied Cloudflare record, a CAA
   restriction, the wrong DNS zone, or a duplicate DMARC record. Propagation
   can take up to 48 hours, though the frontend and account records usually
   verify first.
3. **Add the app origin.** Add `https://mawter.skrollr.com` as an allowed
   origin/redirect URL. Add social/OAuth callback URLs if Clerk asks for them.
   Do not point the production instance at `localhost`.
4. **Copy the API values** from Clerk's API keys page:
   - Publishable key (`pk_live_...`) → `~/.config/odojournal/build.env`
   - Issuer (for example `https://clerk.mawter.skrollr.com`) →
     `CLERK_ISSUER` in `~/.config/odojournal/odojournal.env`
   - Leave `CLERK_JWKS_URL` empty unless Clerk gives you a custom JWKS URL.
   The backend never needs the Clerk secret key.
5. **Create the webhook** under Clerk's webhooks configuration:
   - URL: `https://mawter.skrollr.com/webhooks/clerk`
   - Events: `user.updated` and `user.deleted`
   - Copy the signing secret (`whsec_...`) into `CLERK_WEBHOOK_SECRET`.
   - The endpoint returns 503 until the API is restarted with the secret.
6. **Set your admin ID.** After your first sign-in, copy the **Account ID**
   shown in Settings, or copy the `user_...` ID from Clerk's Users page, and
   put it in `ADMIN_USER_IDS`. Restart the API after changing the runtime env
   file.
7. **First admin pass.** Sign in, open `/admin`, confirm access, then either
   close registration or generate an invite code. Keep Clerk sign-up enabled
   for invitees; the app blocks account creation until they redeem a code.
8. **Test the lifecycle.** Change your display name or email in Clerk; the
   webhook should update the admin list. Delete a throwaway Clerk user; its
   OdoJournal account and data should disappear, and no new account should be
   created by an old token. Check Clerk's webhook delivery log if either test
   fails.

Optional: in Clerk's session-token settings, add an `email` claim with
`{{user.primary_email_address}}`. This lets `ADMIN_EMAILS` work and upgrades
placeholder account emails, but `ADMIN_USER_IDS` remains the reliable admin
identity.

The app does not include a Manage Account button. Profile changes and account
deletion happen through Clerk's hosted Account Portal or dashboard; enable the
Account Portal in Clerk if you want users to reach those pages.

## Nginx Proxy Manager

1. Point `mawter.skrollr.com` DNS at the host.
2. Add a **Proxy Host**:
   - Domain: `mawter.skrollr.com`
   - Scheme: `http`
   - Forward hostname: the host's address as reachable from the NPM
     container. If NPM is in Docker on the same host, either use a host LAN
     address or add `host.docker.internal` with
     `--add-host=host.docker.internal:host-gateway` and use that name.
   - Forward port: `8092`
   - Block common exploits: on
   - Websockets: not required
3. SSL tab: request a Let's Encrypt certificate, enable **Force SSL**, HTTP/2,
   and HSTS.
4. Advanced tab, for future attachment uploads (20 MB source cap):

   ```nginx
   client_max_body_size 30m;
   ```

Verify from the host:

```bash
curl http://127.0.0.1:8092/__health   # web container
curl http://127.0.0.1:8092/health     # web → API
```

If NPM cannot connect, test the same URL from inside the NPM container or use
the host's LAN IP instead of loopback. The web port must be reachable from NPM
but blocked from the public internet by the host firewall.

### CDN caching

The app shell must never be cached by a CDN. The origin sends `no-store` for
`/`, `/index.html`, `/sw.js`, `/version.json`, and `/manifest.webmanifest`, plus
`Cloudflare-CDN-Cache-Control` and `CDN-Cache-Control` equivalents. Hashed
`/assets/*` files stay immutable.

If the domain is proxied by Cloudflare (or another CDN), also:

1. Purge the cache after every deploy, at least for the five shell URLs above.
2. Add a **Cache Rule** that bypasses cache for those paths (or otherwise
   excludes them from “Cache Everything”).
3. Set **Browser Cache TTL** to **Respect Existing Headers**, not a fixed day.

Verify after a deploy:

```bash
curl -sI https://mawter.skrollr.com/sw.js | grep -iE 'cache-control|cf-cache-status|age|expires'
curl -s https://mawter.skrollr.com/ | grep -o 'assets/index-[^"]*\.js'
curl -s https://mawter.skrollr.com/sw.js | grep -o 'index-[A-Za-z0-9_-]*\.js' | head
```

`cf-cache-status` should be `BYPASS` or `DYNAMIC`, and the asset named inside
`sw.js` must match the live index. A `HIT` on `sw.js` with an old asset means
devices will alternate between builds after a refresh.

## Landing page

The public landing page is the static site under `landing/` at
`https://odojournal.com`. Its primary buttons link to the app at
`https://app.odojournal.com`; it has no build step or server dependency.

Preferred hosting is **Cloudflare Pages** connected to the
`tvlpirb/odojournal` repository:

- Framework preset: None
- Root directory: `landing`
- Build command: empty
- Build output directory: `.`
- Custom domains: `odojournal.com` and `www.odojournal.com`
- Redirect `www.odojournal.com` to the apex domain

To host it on the same server instead, serve `landing/` from a small static
server or Caddy container (for example port `8093`) and add a separate NPM
Proxy Host for `odojournal.com` and `www.odojournal.com` forwarding to that
port with SSL. Do not point the root domain at the app's `8092` web port
unless you intend to serve the PWA there too.

## First deploy

By default the script deploys the head of the remote's default branch
(`origin/HEAD`, normally `origin/master`) after fetching it. Version tags are
never chosen implicitly; pass one only when you mean to pin a release. The
checkout must contain this `deploy/` directory, so push the commit first:

```bash
cd "$HOME/containers/odojournal/src"
./deploy/odojournal-deploy
```

To pin a release instead:

```bash
./deploy/odojournal-deploy vX.Y.Z
```

The script:

1. Takes an exclusive deploy lock and refuses a dirty checkout, fetches
   origin, and checks out the head of the remote's default branch or the
   explicitly requested tag/SHA. It prints the resolved ref and commit before
   building.
2. Builds tagged `odojournal-api:<version>-<sha>` and `odojournal-web:<version>-<sha>`
   images while the current containers keep running.
3. Stops the API, backs up SQLite and attachments to
   `$HOME/containers/odojournal/backups`, and runs `alembic upgrade head` with the
   new API image.
4. Renders the Quadlets into `~/.config/containers/systemd`, reloads systemd,
   and restarts both services. Quadlet is a generator, so the `[Install]`
   sections create the boot-time wants links; do not run `systemctl enable` on
   the generated units.
5. Waits for the API through the web proxy at
   `http://127.0.0.1:8092/health`.

Re-running the same command after a finished or failed deploy is safe: it
rebuilds the requested ref and replaces both services. A second run while a
deploy is still going is refused by the lock rather than racing the first.
The old web leaf stays up during builds, so only the API is briefly
unavailable around the migration and restart.

The Quadlet source files under the user config directory are the durable boot
configuration; combined with lingering, the stack returns after logout/reboot.

## Updates

```bash
cd "$HOME/containers/odojournal/src"
./deploy/odojournal-deploy
```

This deploys the head of the remote's default branch. Pass a tag or commit SHA
to deploy a specific build; that is recommended for production releases and
hotfixes. The previous images remain available locally. Do not run a deploy
from a dirty or hand-edited checkout.

The web build records the deployed commit (`VITE_BUILD_SHA`) and Settings →
About shows `OdoJournal <version> · build <sha>`, so you can confirm which build a
device is actually running. The service worker uses `skipWaiting` and
`clientsClaim`, and the client re-checks for updates when the app is focused,
resumed, or reconnects. A new build therefore activates and reloads an open
page instead of waiting for every tab to close; installed PWAs pick it up on
their next resume. `sw.js`, `index.html`, and the manifest are served
`no-cache`, while hashed assets remain immutable.

## Rollback

Re-deploy the previous tag or commit:

```bash
./deploy/odojournal-deploy <previous-tag-or-sha>
```

This rebuilds the previous images and runs its migration history. If the new
release made an incompatible schema change, stop the API and restore the
pre-deploy database backup before starting the old version:

```bash
systemctl --user stop odojournal-api
cp "$HOME/containers/odojournal/backups/odojournal-<stamp>.db" "$HOME/containers/odojournal/data/odojournal.db"
# Only if the attachments archive belongs to that same restore point:
# tar -xzf "$HOME/containers/odojournal/backups/attachments-<stamp>.tar.gz" -C "$HOME/containers/odojournal/data"
systemctl --user start odojournal-api
```

Keep the backup until the release is accepted. Do not restore attachments
unless the release changed them.

## Backups

Install the local backup script and daily timer:

```bash
mkdir -p "$HOME/.local/bin" "$HOME/.config/systemd/user"
install -m 755 deploy/odojournal-backup "$HOME/.local/bin/odojournal-backup"
install -m 644 deploy/systemd/odojournal-backup.service \
  "$HOME/.config/systemd/user/odojournal-backup.service"
install -m 644 deploy/systemd/odojournal-backup.timer \
  "$HOME/.config/systemd/user/odojournal-backup.timer"
systemctl --user daemon-reload
systemctl --user enable --now odojournal-backup.timer
```

The script writes a SQLite `.backup` and an attachments tarball to
`$HOME/containers/odojournal/backups` and prunes local copies after 14 days. Copy that
directory off the host with restic, borg, or your existing backup tool. Test a
restore on a scratch copy.

While there are no server-side attachment uploads, the SQLite backup is
consistent online. Once uploads are enabled, run the scheduled backup during a
quiet period or use a filesystem snapshot so database rows and files match.

## Logs and checks

```bash
systemctl --user status odojournal-api odojournal-web
journalctl --user -u odojournal-api -f
journalctl --user -u odojournal-web -f
podman logs odojournal-api
podman logs odojournal-web
```

Useful checks:

```bash
curl http://127.0.0.1:8092/__health
curl http://127.0.0.1:8092/health
curl https://mawter.skrollr.com/health
```

## Moving to a registry later

The Quadlet templates take the image name as a placeholder, and the deploy
script tags images by version and commit. To switch, build the same two images
in CI, push them to GHCR, and render `odojournal-api`/`odojournal-web` with the registry
prefix. The migration, backup, restart, and health-check flow stays the same.

## Notes and limits

- One API replica. SQLite and filesystem attachments are not safe for multiple
  writers; do not scale horizontally on this architecture.
- The web container serves the PWA shell and API from the same origin, which
  keeps Clerk and the service worker simple.
- Do not put runtime secrets or database files in the image or git.
- Files in `~/.config/odojournal` must be readable only by the deploy user.
- If the host enables SELinux, append `:Z` to the API data volume in
  `odojournal-api.container.in` and rebuild/redeploy.
