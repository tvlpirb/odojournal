# 0039. Local foreground reminder alerts

- Status: Shipped
- Date: 2026-12-16
- Related ADRs: [0013 — Maintenance reminders are derived](../decisions/0013-derived-maintenance-reminders.md),
  [0017 — IndexedDB local store and iOS persistence](../decisions/0017-indexeddb-local-store-ios-persistence.md)

## Problem

Local workspaces have no account, so server push and email digests are
unavailable. Service reminders and their due states still work locally, but
users only see them when they open Home or the Service page. An overdue or
due-soon service is easy to miss, especially when resuming the app on another
screen.

## Goals

- When a local workspace opens or resumes with overdue or due-soon service
  reminders, surface a prominent in-app alert that links to the Service page.
- Optionally show a browser/device notification for the same reminders when
  the user opts in from Settings.
- Keep the feature entirely offline and local: no API calls, push
  subscriptions, or server state.
- Avoid repeated alerts for the same reminder state on the same day, while
  showing them again when the day or reminder state changes.

## Non-goals

- Notifications while the app is closed or backgrounded.
- Web Push or email for local workspaces; those remain account-only.
- Foreground alert changes for account workspaces, which keep the server
  digest and existing in-app Next up card.
- Per-service reminder rules or a notification history.
- Android/iOS native notification scheduling or a calendar export.

## Acceptance criteria

- [x] A local workspace evaluates active-vehicle reminders on mount and when
      the app becomes visible/focused, and after local writes.
- [x] When at least one reminder is overdue or due soon, the app shell shows a
      dismissible in-app alert with overdue/due-soon counts, the next reminder
      and vehicle, and a link to `/service`.
- [x] The in-app alert stays hidden for the rest of the day for the exact
      reminder state after it is dismissed, and reappears when the date or
      urgent reminder set changes.
- [x] Settings → Notifications in a local workspace offers **Enable device
      alerts** and **Turn off device alerts**, requests notification
      permission only from that user action, and shows unsupported/blocked/on/
      off states.
- [x] With device alerts enabled and permission granted, opening or resuming
      the app with urgent reminders shows a browser notification once per
      reminder state per day; clicking it focuses or opens `/service`.
- [x] Device notifications use the service worker when available and fall back
      to the Notification constructor, failing silently when unavailable.
- [x] Account workspaces are unchanged and local alerts make no API requests.
- [x] Component and unit tests cover reminder collection, alert rendering,
      dismissal, permission opt-in, notification deduplication, and Settings
      states.

## API contract delta

None. This is a client-only change; `docs/openapi.yaml` is unchanged.

## Data and migration notes

None. The device-alert preference and daily dismissal/notification markers are
stored in `localStorage`; no IndexedDB or server schema change is needed.

## Verification

- Unit tests for collecting urgent local reminders, signatures, dismissal and
  notification deduplication.
- Component tests for `LocalReminderAlert`, Settings local notification
  controls, and shell/local-workspace integration.
- Manual check in a local workspace: seed an overdue reminder, open/resume the
  app, dismiss, enable device alerts, and confirm clicking the notification
  opens Service.
- Full `./scripts/check.sh`.

## Open questions

- Should local alerts later include upcoming work within the Home horizon, or
  stay limited to overdue and due-soon reminders?
- Should a future version offer an explicit test notification button for local
  device alerts?
