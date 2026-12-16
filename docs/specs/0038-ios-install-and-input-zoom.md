# 0038. iOS install guidance and input zoom

- Status: Shipped
- Date: 2026-12-16
- Related ADRs: [0002 — Installable PWA shell](../decisions/0002-installable-pwa-shell.md),
  [0017 — IndexedDB local store and iOS persistence](../decisions/0017-indexeddb-local-store-ios-persistence.md)

## Problem

On iOS, Safari does not grant persistent storage to a browser tab, and it can
clear a tab's website data after seven days without use. OdoJournal warns
about this risk, but the warning and Settings copy do not tell the user how to
actually add the app to the Home Screen, so the durable fix is easy to miss,
especially on smaller screens. Separately, form controls whose computed text
is below 16px trigger Safari's automatic zoom when focused, making the app jump
and feel unstable while logging records.

## Goals

- Give iOS users clear, step-by-step instructions for adding OdoJournal to the
  Home Screen wherever the app warns them about tab storage or offers install
  help.
- Explain on iOS that installing to the Home Screen is the durable storage
  fix; keep the existing persistent-storage request and backup advice for
  platforms and states where it applies.
- Prevent iOS Safari from auto-zooming focused text fields, selects, and
  textareas without disabling pinch zoom.

## Non-goals

- Changing the persistent-storage API flow on non-iOS browsers.
- Detecting the exact iOS browser or opening a share sheet programmatically.
- Adding a native shell, changing the service worker, or storing new server
  data.
- Disabling user-scalable or setting `maximum-scale=1` in the viewport.

## Acceptance criteria

- [x] A shared iOS install guide shows three steps: tap Share in Safari, tap
      **Add to Home Screen**, then tap **Add** and open OdoJournal from the
      Home Screen.
- [x] The guide appears only when the app is not already running installed;
      installed iOS users see installed-mode copy instead.
- [x] The guide warns that the Home Screen app starts with its own empty
      storage, so Safari-tab records do not carry over automatically; users
      with records are told to export an archive before installing and import
      it after (or sign in to sync an account).
- [x] The iOS local-workspace install notice includes the guide and still
      supports the confirmed seven-day snooze, whose confirmation also
      explains the separate empty storage.
- [x] Settings shows the guide for iOS tabs in the storage section and in
      **Install app**, and does not offer a no-op **Fix** button as the
      primary storage action in a Safari tab.
- [x] The onboarding storage step and the Sync storage section show the same
      iOS install guidance.
- [x] iOS users who already installed the app see installed-mode storage copy
      without the Safari-tab warning or install guide.
- [x] On iOS, every `input`, `select`, and `textarea` has a computed
      font-size of at least 16px so focusing it does not trigger Safari's
      automatic page zoom.
- [x] Existing install, storage, onboarding, settings, and sync tests are
      updated and pass.

## API contract delta

None. This is a client-only change; `docs/openapi.yaml` is unchanged.

## Data and migration notes

None. No new persistence keys or migrations are introduced.

## Verification

- Component tests for the iOS install guide, the install notice, Settings,
  onboarding, and Sync storage guidance.
- A stylesheet check that the iOS form-control rule keeps input, select, and
  textarea text at 16px.
- Manual iOS Safari check on a small screen: focus form fields without
  zooming, review onboarding and Settings guidance, and confirm the Home
  Screen install flow.
- Full `./scripts/check.sh`.

## Open questions

- Should the guide detect third-party iOS browsers and tailor the Share
  wording, or is a Safari-first instruction with a "open in Safari" hint
  enough?
