# 0040. Safari support hardening

- Status: Shipped
- Date: 2026-12-16
- Related ADRs: [0017 — IndexedDB local store and iOS persistence](../decisions/0017-indexeddb-local-store-ios-persistence.md),
  [0031 — Notification scheduler and delivery](../decisions/0031-notification-scheduler-and-delivery.md)

## Problem

Most frontend verification runs in jsdom, which cannot catch WebKit layout,
service-worker, IndexedDB, or download behavior. Safari and iOS also have
specific failure modes: private browsing or blocked site data can prevent
IndexedDB from opening (currently cached as a rejected promise), blob
downloads can be cancelled when object URLs are revoked immediately, and
Safari Web Push expects subscriptions to be refreshed through
`pushsubscriptionchange` while notification clicks should reuse an open app
window.

## Goals

- Add a real WebKit browser smoke suite that runs against the production build
  and is wired into CI.
- Make local storage failures open/retry cleanly and show actionable messages
  for blocked storage and quota exhaustion.
- Make file downloads Safari-safe and offer an iOS Web Share fallback for
  backup archives.
- Handle Safari push subscription changes, focus and navigate an existing app
  window on notification click, guide iOS tab users to install before
  enabling push, and wait for the service worker before falling back to the
  Notification constructor for local alerts.

## Non-goals

- Native iOS or macOS app packaging.
- Changing server push/email behavior or the existing API contract.
- Adding browser permissions beyond notifications already used by the app.
- Solving Safari multi-tab synchronization in this pass.

## Acceptance criteria

- [x] A Playwright WebKit configuration runs smoke tests against the built app
      in desktop WebKit and an iPhone viewport, with CI installing WebKit and
      running the suite.
- [x] The WebKit suite covers the local-workspace launch/onboarding flow,
      creating a vehicle that survives reload, no `/api/v1` requests in local
      mode, offline shell loading via the service worker, and a download.
- [x] Failed IndexedDB opens are not cached forever; retry can succeed, and
      blocked/quota failures surface actionable messages through `errorMessage`
      and the onboarding gate.
- [x] Restored persisted query snapshots are marked stale so a local-workspace
      reload re-reads IndexedDB instead of showing pre-write data.
- [x] Quota exhaustion during writes maps to an actionable storage message in
      UI error handling.
- [x] `downloadBlob` delays revoking its object URL, and iOS backup exports
      use Web Share with a non-abort failure falling back to a download.
- [x] The service worker handles `pushsubscriptionchange`, stores a pending
      subscription update for the app to upload, and notification clicks focus
      and navigate an existing same-origin window when possible.
- [x] The account notification settings explain to iOS Safari tab users that
      Web Push requires installing the Home Screen app.
- [x] Local alert notifications wait briefly for the service worker before
      falling back to the Notification constructor.
- [x] Existing tests and `./scripts/check.sh` stay green.

## API contract delta

None. Pending subscription updates reuse the existing authenticated
`POST /api/v1/notifications/subscriptions` endpoint.

## Data and migration notes

None. Pending push subscription updates use Cache Storage; no IndexedDB or
server schema change is needed.

## Verification

- Playwright WebKit smoke tests in desktop and iPhone emulation.
- Vitest coverage for storage error mapping/retry, download revocation and
  share fallback, service-worker handlers, notification settings copy, and
  local alert service-worker waiting.
- Full `./scripts/check.sh`, including the production build and PWA artifact
  checks.

## Open questions

- Should the WebKit suite also run against a physical iOS device or
  BrowserStack on release? This pass uses Playwright WebKit plus the existing
  manual device checklist.
- Should Safari desktop also use the Web Share fallback for backups, or stay
  limited to iOS?
