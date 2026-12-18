# Feature briefs

A brief is a one-page statement of *what* a feature must do before
implementation starts. It is not a full design document; it exists to align
scope, capture acceptance criteria, and make API and data implications visible
early.

Claude manages this directory. Ask it to "spec out X" (or run `/spec`) and the
`spec` skill creates or updates the numbered file, fills the template, updates
the index below, and runs the checker. You can still edit the Markdown
directly.

The whole-app and UI design lives in [`../design.md`](../design.md); briefs
define per-feature behavior within that map.

## When to write one

Write a brief for new user-visible behavior or domain logic — vehicles,
fill-ups, trips, authentication, imports, notifications. Small refactors, bug
fixes, and internal cleanups do not need one.

If the feature forces an architectural choice (persistence, authentication,
deployment, API shape), also write an ADR in `docs/decisions/`.

## Format

- One file per feature: `NNNN-kebab-case-title.md` (four-digit sequence).
- The `/spec` skill creates the file from [`template.md`](template.md) and
  adds it to the index. When editing manually, do the same.
- Status is **Draft**, **Ready**, **In progress**, **Shipped**, or
  **Abandoned**.
- Acceptance criteria are checkboxes and should be verifiable.
- Any API change must update `docs/openapi.yaml` in the same change.
- Keep it short — a page or two is enough.

## Index

| Brief | Status | Feature |
| --- | --- | --- |
| [0001](0001-vehicle-management.md) | Shipped | Vehicle management |
| [0002](0002-fill-up-logging.md) | Shipped | Fill-up logging |
| [0003](0003-native-navigation.md) | In progress | Native-like navigation and back gestures |
| [0004](0004-offline-sync.md) | Draft | Offline use and sync |
| [0005](0005-import-export.md) | Draft | Import and export |
| [0006](0006-vehicle-statistics.md) | Draft | Vehicle statistics |
| [0007](0007-activity-and-fleet-insights.md) | Draft | Activity feed and fleet insights |
| [0008](0008-authentication.md) | Draft | Authentication and multi-user accounts |
| [0009](0009-car-maintenance.md) | Draft | Car maintenance |
| [0010](0010-maintenance-reminders.md) | Draft | Maintenance reminders |
| [0011](0011-maintenance-quick-actions.md) | In progress | Maintenance quick actions and starter templates |
| [0012](0012-maintenance-search.md) | In progress | Maintenance search and per-service history |
| [0013](0013-multi-service-maintenance.md) | In progress | Multi-service maintenance records |
| [0014](0014-swipe-actions.md) | In progress | Swipe actions on log rows |
| [0015](0015-global-search.md) | In progress | Global search |
| [0016](0016-interactive-service-map.md) | In progress | Interactive service map (prototype) |
| [0017](0017-native-back-swipe.md) | In progress | Native back and swipe compatibility |
| [0018](0018-better-reminder-ui.md) | In progress | Better reminder UI |
| [0019](0019-local-first-optional-sync.md) | Shipped | Local-first workspace and optional sync |
| [0020](0020-local-attachments-and-records.md) | Shipped | Local attachments and vehicle records (stage 1) |
| [0021](0021-server-attachment-sync-and-admin-quotas.md) | In progress | Server attachment sync and admin quotas |
| [0022](0022-registration-controls-and-invites.md) | In progress | Registration controls and invite codes |
| [0023](0023-account-lifecycle-webhooks.md) | In progress | Account lifecycle webhooks |
| [0024](0024-production-deployment.md) | In progress | Production deployment |
| [0025](0025-first-run-onboarding-and-permissions.md) | Shipped | First-run onboarding and permission repair |
| [0026](0026-maintenance-quick-add-and-defaults.md) | Shipped | Maintenance quick add and defaults |
| [0027](0027-next-up-fleet-card.md) | Shipped | Next up fleet card |
| [0028](0028-bulk-conflict-resolution.md) | In progress | Bulk conflict resolution and re-import handling |
| [0029](0029-interactive-onboarding-walkthrough.md) | In progress | Interactive onboarding walkthrough |
| [0030](0030-clear-account-and-device-data.md) | In progress | Clear all account and device data |
| [0031](0031-service-navigation-and-settings-access.md) | In progress | Service navigation and Settings access |
| [0032](0032-pwa-notifications.md) | In progress | PWA notifications |
| [0033](0033-vehicle-history-pdf.md) | Shipped | Vehicle history PDF reports |
| [0034](0034-odojournal-archive-import-export.md) | Shipped | OdoJournal archive import and export |
| [0035](0035-landing-page.md) | Shipped | Marketing landing page |
| [0036](0036-product-analytics.md) | Shipped | Product analytics dashboard |
| [0037](0037-vehicle-reordering.md) | Shipped | Vehicle reordering and Home default |
| [0038](0038-ios-install-and-input-zoom.md) | Shipped | iOS install guidance and input zoom |
| [0039](0039-local-reminder-alerts.md) | Shipped | Local foreground reminder alerts |
| [0040](0040-safari-support-hardening.md) | Shipped | Safari support hardening |
| [0041](0041-backup-confidence-and-faster-logging.md) | Shipped | Backup confidence and faster logging |
