# 0035. Marketing landing page

- Status: Shipped
- Date: 2026-12-15
- Related ADRs: [0032 — Rename the product to OdoJournal](../decisions/0032-rename-to-odojournal.md)

## Problem

`odojournal.com` needs a public home page that explains the product and sends
visitors to the PWA at `app.odojournal.com`. The app itself is not the right
place for the public pitch: it assumes an installed/workspace context and
should stay focused on recording and reviewing a car's history.

## Goals

- Add a standalone, static landing page under `landing/` with no build step.
- Explain the implemented product honestly: fuel logging, maintenance and
  reminders, statistics, local-first/offline use, attachments, and exportable
  history.
- Make **Open OdoJournal** the primary action and link to
  `https://app.odojournal.com`.
- Match the Workshop ledger visual language: warm paper, ink, rust accent,
  serif headings, mono micro-labels, hairlines, and flat surfaces.
- Work on mobile and desktop, respect reduced motion, and avoid external
  fonts, analytics, or third-party assets.
- Document deployment through Cloudflare Pages or Nginx Proxy Manager.

## Non-goals

- Implementing the sign-in flow, pricing, or account creation on the landing
  page.
- Claiming trips, off-road navigation, or roadside assistance are already
  shipped.
- Replacing the app's onboarding or PWA install flow.
- A blog, CMS, or multi-page marketing site.

## Acceptance criteria

- [x] `landing/index.html` is a complete standalone page with no build step.
- [x] The header, hero, feature sections, FAQ, and footer all link clearly to
      the app at `https://app.odojournal.com`.
- [x] Copy describes only implemented capabilities; future car-life features
      are framed as the direction, not available tools.
- [x] The page is responsive at mobile and desktop widths and includes a skip
      link, semantic landmarks, focus styles, and reduced-motion handling.
- [x] All assets are local to `landing/`; there are no external network
      dependencies.
- [x] `landing/README.md` documents Cloudflare Pages and NPM hosting, and the
      deploy docs mention the root-domain option.

## API contract delta

None — static marketing page.

## Data and migration notes

None.

## Verification

- Open `landing/index.html` through a local static server and check layout at
  mobile and desktop widths.
- Validate HTML structure and internal links.
- Full `./scripts/check.sh` and docs checker.

## Open questions

- When the landing page is ready, should `odojournal.com` be hosted on
  Cloudflare Pages or a static server behind NPM?
