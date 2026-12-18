# 0041. Backup confidence and faster logging

- Status: Shipped
- Date: 2026-12-16
- Related ADRs: [0017 — IndexedDB local store and iOS persistence](../decisions/0017-indexeddb-local-store-ios-persistence.md),
  [0022 — Local-first account mode with a sync-ready bootstrap](../decisions/0022-local-first-account-mode-sync-ready-bootstrap.md)

## Problem

Local workspaces store everything in the browser, but Settings only offers an
export button with no record of when the workspace was last backed up or what
changed since. Repeat fill-ups also require retyping the station and fuel
price, installed app icons have no quick actions, and two open tabs of a local
workspace can show stale data after a write in the other tab.

## Goals

- Record the last full archive export per workspace and show backup
  confidence in local Settings: last backup age, total records, and records
  changed since the last backup.
- Nudge local users when they have no backup, the backup is at least seven
  days old with changes, or at least ten records changed, with a one-tap
  **Back up now** action and a seven-day **Not now** snooze.
- Add PWA manifest shortcuts for **Log fill-up**, **Log service**, and **Add
  vehicle**, with Home routing shortcut URLs to the default vehicle's form.
- Prefill a new fill-up's station and price from the previous fill-up.
- Broadcast local writes across open tabs so each tab refreshes its queries
  and in-app alerts, with a `localStorage` storage-event fallback when
  `BroadcastChannel` is unavailable.

## Non-goals

- Automatic background/cloud backups or backup version history.
- OCR or receipt scanning.
- Trips or new record types.
- Syncing app preferences or shortcuts across devices.
- Changing the existing sync/outbox protocol.

## Acceptance criteria

- [x] A successful full-workspace archive export writes backup metadata to
      the current workspace database; a single-vehicle export does not mark
      the whole workspace as backed up.
- [x] Local Settings shows backup confidence with states for empty, never,
      backed up with no changes, backed up with recent changes, and stale,
      and refreshes after local writes and backup updates.
- [x] A local foreground backup alert appears when confidence demands a nudge
      (never backed up with at least three records, stale by age/changes),
      hides on `/settings`, offers **Back up now** and **Not now**, and snoozes
      for seven days.
- [x] The manifest exposes **Log fill-up**, **Log service**, and **Add
      vehicle** shortcuts; `/?add=fill-up` and `/?add=service` open the default
      vehicle's form (or the add-vehicle form when none exists).
- [x] New fill-ups prefill station and price from the previous fill-up;
      edits keep their stored values.
- [x] Local writes in one tab notify other open tabs, which invalidate active
      queries and dispatch the existing local-write event; browsers without
      `BroadcastChannel` fall back to `localStorage` storage events.
- [x] Unit, component, and WebKit smoke tests cover the new behavior.

## API contract delta

None. This is a client-only change; `docs/openapi.yaml` is unchanged.

## Data and migration notes

None. Backup metadata uses the existing workspace `meta` store
(`backup_last_export`). The backup-alert snooze uses localStorage
(`odojournal.backupAlertSnoozedUntil`). The cross-tab signal is ephemeral.

## Verification

- Unit tests for backup confidence states, snooze, write-signal broadcast and
  fallback, and manifest shortcuts.
- Component tests for Settings backup confidence, the local backup alert,
  quick-add routing, and fill-up prefill.
- WebKit smoke tests for existing local flows plus cross-tab refresh.
- Full `./scripts/check.sh` and `npm run test:e2e`.

## Open questions

- Should backup confidence later cover account workspaces or per-vehicle
  restore points?
- Should record-change counting use a monotonic local change counter instead
  of `updated_at` timestamps?
