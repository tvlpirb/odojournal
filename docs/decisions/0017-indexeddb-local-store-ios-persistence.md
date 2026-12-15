# 0017. IndexedDB local store with iOS install persistence

- Status: Accepted
- Date: 2026-12-10
- Supersedes: —
- Superseded by: —

## Context

The local workspace in [ADR 0015](0015-local-first-multi-device-sync.md) needs a
durable client-side store for vehicles, fill-ups, maintenance, reminders, an
outbox, sync state, conflicts, and quarantined entries. The app is a PWA and
must work on iOS.

iOS storage has specific limits. Safari deletes an origin's script-writable
storage after seven days of Safari use without interaction, but home-screen web
apps are exempt because they are not Safari and have their own usage counter.
Installed apps also receive roughly 60% of disk quota on iOS 17 and later.
`navigator.storage.persist()` protects against storage-pressure eviction, but it
is engagement-based and silent in Safari, and it is not a substitute for
installing the app. No browser storage survives the user clearing website data
or losing the device, so sync and export remain the real recovery paths.

## Decision

- Use IndexedDB, through the small `idb` wrapper, as the local source of truth.
  Object stores cover vehicles, fill-ups, maintenance, reminders, outbox,
  sync metadata, conflicts, and quarantine; TanStack Query remains the UI read
  layer.
- Request `navigator.storage.persist()` after the first meaningful write or
  user action, retry on later visits when denied, and surface the result.
- On iOS, treat an installed home-screen app as the supported durable mode.
  Prompt the user to add the app to the home screen, especially in local-only
  mode, and show a warning when running in a normal Safari tab. The warning
  can be snoozed for seven days only after a confirmation explains the
  eviction risk.
- Treat non-installed iOS storage as ephemeral. Keep export/import available as
  a manual backup and encourage sync for account users.
- Do not introduce SQLite WASM or OPFS in this phase. They are still browser
  storage, add a large runtime and migration surface, and do not remove the
  eviction or user-clearing risk.

The feature behavior is defined in
[spec 0019](../specs/0019-local-first-optional-sync.md).

## Consequences

- The current query cache is no longer the only local copy; the app needs local
  schema migrations and transaction handling.
- iOS data is durable for installed apps in normal use, but still not
  guaranteed against storage pressure, clearing website data, or device loss.
  Sync and export are required recovery paths, not optional extras.
- The app should make install and backup state visible rather than hiding it in
  browser settings.
- A future native shell could change the storage implementation, but it would
  not remove the need for sync or export.

## Alternatives considered

- **SQLite WASM/OPFS** — rejected for this phase: larger bundle, newer platform
  surface, and the same fundamental eviction and user-clearing behavior.
- **localStorage** — rejected: synchronous, small quota, and not suitable for
  entity data or an outbox.
- **Keep the persisted TanStack Query cache only** — rejected: it is a cache,
  not a local source of truth, and currently omits maintenance and reminders.
- **Native shell with SQLite** — deferred: stronger local control, but a new
  build/distribution path and still dependent on sync/export for device loss.
