# OdoJournal landing page

Static marketing page for **`odojournal.com`**. It has no build step, no
external assets, and no JavaScript. Every primary action links to the app at
`https://app.odojournal.com`.

## Preview locally

```bash
cd landing
python3 -m http.server 4173
# open http://localhost:4173
```

## Deploy with Cloudflare Pages (recommended)

1. In Cloudflare Pages, connect the `tvlpirb/odojournal` repository.
2. Framework preset: **None**.
3. Root directory: `landing`.
4. Build command: leave empty.
5. Build output directory: `.` (or leave empty if Pages treats the root
   directory as output).
6. Add custom domains `odojournal.com` and `www.odojournal.com`.
7. Redirect `www.odojournal.com` to the apex domain.

The app stays on its own hostname: `https://app.odojournal.com`.

## Deploy on the same host behind Nginx Proxy Manager

Copy `landing/` to a static directory served by a small web server or Caddy
container (for example on port `8093`), then create an NPM Proxy Host for:

- `odojournal.com`
- `www.odojournal.com`

Forward it to the landing server's port with the usual SSL settings. Do not
point the root domain at the app's `8092` web port unless you intend to serve
the PWA there too.

## Editing

- Copy and links live in `index.html`.
- Styling lives in `styles.css` and follows the Workshop ledger tokens from
  the app (warm paper, ink, rust accent, serif headings, mono micro-labels).
- Keep the product copy accurate to what is currently implemented. Trips,
  off-road, and roadside assistance are direction, not shipped features.
- Re-run `python3 scripts/check_docs.py` after updating the design/spec docs.
