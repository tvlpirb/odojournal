# 0037. Vehicle reordering and Home default

- Status: Shipped
- Date: 2026-12-15
- Related ADRs: —

## Problem

The vehicle list is ordered by `updated_at` descending, so a newly created or
imported vehicle becomes the first vehicle and the default on Home unless the
user has explicitly switched vehicles. Owners want their main car to stay
first and want to choose the order of the garage themselves.

## Goals

- Let users reorder the active vehicle list from Vehicles.
- Use that order for the Vehicles list and vehicle pickers, including the
  order of the Home vehicle switcher and the Home default when no explicit
  vehicle has been selected.
- Keep newly created or imported vehicles at the end of an existing custom
  order instead of taking over the Home default.

## Non-goals

- Server-synced per-account ordering across devices (this first version is a
  device preference, like the remembered active vehicle).
- Drag-and-drop gesture support; accessible move up/down controls cover
  touch, mouse, and keyboard.
- Reordering archived vehicles.

## Acceptance criteria

- [x] Active Vehicles shows a **Reorder** action when there are at least two
      active vehicles; it toggles to **Done**.
- [x] Reorder mode replaces row navigation with move up/down buttons that
      disable at the top and bottom and have visible labels for screen
      readers.
- [x] Moving a vehicle saves the order under `odojournal.vehicleOrder` in
      localStorage and updates the visible list immediately.
- [x] The saved order is applied when reading vehicles from the API or local
      store, so the Vehicles list, Home switcher, and Home default all follow
      it.
- [x] Moving a different vehicle to the top updates the saved Home selection
      to the new first vehicle; new vehicles absent from a saved order append
      after the saved vehicles.
- [x] Reorder mode explains that the first vehicle is the Home default.
- [x] Archived-filter lists do not expose reorder controls and switching
      filters exits reorder mode.
- [x] Unit and component tests cover ordering, persistence, moving, disabled
      boundaries, and the Home default.

## API contract delta

None — client-side preference applied to the existing vehicle list.

## Data and migration notes

None. Ordering is stored in localStorage (`odojournal.vehicleOrder`) and is
device-local; the existing active vehicle key remains
`odojournal.activeVehicle`.

## Verification

- Unit tests for applying/merging saved order and preserving hidden ids.
- Vehicles page component test for reorder mode, move up/down, persistence,
  active-vehicle update, and Done.
- Home page component test confirming the saved order controls the default
  switcher tab.
- Full `./scripts/check.sh`.

## Open questions

- Should ordering become an account-level synced preference in a later
  release?
