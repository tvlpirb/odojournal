# Architecture decision records

Short records of decisions that shape the repository. Each ADR captures the
context, the decision, and its consequences so future changes can see *why*
things are the way they are.

Claude manages this directory. Ask it to "record an ADR for X" (or run `/adr`)
and the `adr` skill creates the numbered file, fills the template, handles
superseding, updates the index below, and runs the checker. You can still edit
the Markdown directly.

The current whole-app and UI design lives in [`../design.md`](../design.md);
ADRs record the point decisions that shape it.

## When to write one

Write an ADR when a choice is:

- hard to reverse (data model, persistence, auth, deployment, API shape),
- likely to be questioned later, or
- a constraint on future work (for example, keeping `/health` top-level).

Routine implementation does not need an ADR. When in doubt, prefer a short
record over a long discussion.

## Format

- One file per decision: `NNNN-kebab-case-title.md` (four-digit sequence).
- The `/adr` skill creates the file from [`template.md`](template.md) and adds
  it to the index. When editing manually, do the same.
- Status is one of **Proposed**, **Accepted**, **Superseded**, **Deprecated**.
- Never rewrite the meaning of an accepted ADR. Supersede it with a new one.
- Keep it short — a page is usually enough.

## Index

| ADR | Status | Decision |
| --- | --- | --- |
| [0001](0001-adopt-decision-records.md) | Accepted | Adopt ADRs and feature briefs |
| [0002](0002-installable-pwa-shell.md) | Accepted | Installable PWA shell |
| [0003](0003-online-only-data.md) | Accepted | Online-only data in v1 |
| [0004](0004-cascade-vehicle-deletion.md) | Accepted | Cascade permanent vehicle deletion |
| [0005](0005-uuid-identifiers.md) | Accepted | UUID identifiers for domain resources |
| [0006](0006-canonical-metric-storage.md) | Accepted | Canonical metric measurement storage |
| [0007](0007-client-side-routing.md) | Accepted | Client-side routing with React Router |
| [0008](0008-currency-display-symbol.md) | Accepted | Currency as a display symbol |
| [0009](0009-persistent-tab-navigation.md) | Superseded | Persistent tab navigation |
| [0010](0010-server-state-caching.md) | Accepted | Server-state caching with TanStack Query |
| [0011](0011-local-first-offline-sync.md) | Superseded | Local-first offline sync |
| [0012](0012-authentication-and-data-isolation.md) | Accepted | Authentication, accounts, and data isolation |
| [0013](0013-derived-maintenance-reminders.md) | Accepted | Maintenance reminders are derived |
| [0014](0014-semantic-versioning.md) | Accepted | Semantic versioning and releases |
| [0015](0015-local-first-multi-device-sync.md) | Accepted | Local-first multi-device sync with optional accounts |
| [0016](0016-manual-sync-conflict-resolution.md) | Accepted | Manual resolution for sync conflicts |
| [0017](0017-indexeddb-local-store-ios-persistence.md) | Accepted | IndexedDB local store with iOS install persistence |
| [0018](0018-server-issued-change-feed.md) | Accepted | Server-issued change feed for sync |
| [0019](0019-account-linking-local-workspace.md) | Accepted | Account linking from a local workspace |
| [0020](0020-access-version-scoped-resync.md) | Accepted | Access-version scoped resync |
| [0021](0021-conflict-quarantine-retention-and-history.md) | Accepted | Conflict and quarantine retention with resolved history |
| [0022](0022-local-first-account-mode-sync-ready-bootstrap.md) | Accepted | Local-first account mode with a sync-ready bootstrap |
| [0023](0023-source-available-proprietary-license.md) | Accepted | Source-available proprietary licensing |
| [0024](0024-home-anchored-back-navigation.md) | Accepted | Home-anchored back navigation |
| [0025](0025-server-attachment-storage-and-admin-quotas.md) | Accepted | Server attachment storage and admin quotas |
| [0026](0026-admin-controlled-registration-and-invites.md) | Accepted | Admin-controlled registration and invite codes |
| [0027](0027-admin-allowlist-verified-user-ids.md) | Accepted | Admin allowlist uses verified user IDs |
| [0028](0028-clerk-webhooks-account-lifecycle.md) | Accepted | Clerk webhooks for account lifecycle |
| [0029](0029-single-host-podman-deployment.md) | Accepted | Single-host Podman deployment behind Nginx Proxy Manager |
| [0030](0030-service-first-navigation-and-settings-access.md) | Accepted | Service-first navigation with a Settings cog utility item |
| [0031](0031-notification-scheduler-and-delivery.md) | Accepted | In-process notification scheduler with web push and optional email |
| [0032](0032-rename-to-odojournal.md) | Accepted | Rename the product to OdoJournal with staged domain migration |
| [0033](0033-product-analytics.md) | Accepted | Privacy-safe first-party product analytics |
