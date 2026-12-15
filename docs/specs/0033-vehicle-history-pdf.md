# 0033. Vehicle history PDF reports

- Status: Shipped
- Date: 2026-12-14
- Related ADRs: [0015 — Local-first multi-device sync](../decisions/0015-local-first-multi-device-sync.md),
  [0022 — Local-first account mode with a sync-ready bootstrap](../decisions/0022-local-first-account-mode-sync-ready-bootstrap.md)

## Problem

Selling a car means handing over a believable history of what was done and
what it cost. OdoJournal can export a Fuelio-compatible CSV, but buyers cannot
read that easily, and maintenance line items are not included in any export.
Owners need a polished, self-contained PDF for the fuel log and a separate
PDF for the maintenance log.

## Goals

- Generate a **Fuel log PDF** for one vehicle from the vehicle screen.
- Generate a separate **Service history PDF** for one vehicle with dates,
  odometers, services, vendors, totals, line items, and notes.
- Include a buyer-friendly header, vehicle identity, generated date, summary
  figures, and page numbers.
- Read from the local-first repository so exports work offline and include
  the same records the owner sees.
- Respect the current units, currency, and economy-unit preferences.
- Render Latin and Arabic text correctly through an embedded font and bidi
  shaping.
- Keep PDF generation lazy-loaded so opening the app does not pay its bundle
  cost.

## Non-goals

- Attachments, receipt images, PDF splicing, or footnote jumps — stage 2.
- Exporting all vehicles in one PDF, or adding PDF import.
- Server-side PDF generation or storing generated reports.
- Editing records from the report; it is a read-only snapshot.
- Accounting-grade reports, tax categories, or signatures.

## Acceptance criteria

- [x] The vehicle detail screen has an **Export PDF** action offering
      **Fuel log** and **Service history**.
- [x] The fuel PDF includes vehicle details, generated date, fill-up count,
      distance, total volume, total cost, average economy, and a chronological
      table of fill-ups with date, odometer, volume, unit price, total cost,
      economy, full/partial, station, and notes.
- [x] Quarantined fill-ups are excluded from the fuel PDF.
- [x] The service PDF includes vehicle details, generated date, record count,
      total spend, latest service, latest odometer, a **Major services**
      summary of the latest completion for each major service recorded,
      ordered newest first, and a newest-first timeline of service cards
      grouped by year with date, odometer, service badges, vendor, total cost,
      item breakdown, and notes.
- [x] Major services are emphasized with an accent card rail and filled
      badges; routine services use outlined badges. The major set covers oil
      change, timing belt, transmission, differential, transfer case, brakes,
      brake rotors, brake fluid, tires, battery, coolant, suspension,
      steering, clutch, spark plugs, and inspection.
- [x] Maintenance totals fall back to the sum of line items when a legacy
      record has no stored total.
- [x] Empty logs still produce a readable report with an explicit empty-state
      message.
- [x] Reports use the currently selected units, currency symbol, and economy
      unit, and show the OdoJournal name and “generated from the owner’s records”
      context.
- [x] Arabic and Latin text in vehicle names, stations, vendors, service
      names, and notes render legibly.
- [x] Exports work in a local-only workspace without any API request.
- [x] The existing CSV export remains available.

## API contract delta

None — client-side generation from the local-first repository.

## Data and migration notes

None. The PDF libraries and IBM Plex Sans Arabic font are bundled client
assets; font and dependency licenses are recorded in `THIRD_PARTY_NOTICES.md`
and `frontend/public/licenses/`.

## Verification

- Unit tests for report builders: ordering, summary totals, item breakdowns,
  quarantined fill-up exclusion, empty logs, and cost fallbacks.
- PDF smoke tests that generate both documents, validate PDF bytes, filename,
  and non-ASCII content.
- Component test for the vehicle export dialog and its two options.
- Manual: download both PDFs from a vehicle with mixed records, verify Arabic
  text and page breaks, and confirm offline generation in a local workspace.
- Full `./scripts/check.sh`.

## Open questions

- Stage 2: attachment thumbnails and links/footnotes. Should PDFs be embedded
  as full-page appendices or listed as linked files beside the report?
- Should a future report include a cover photo or VIN field once vehicle
  metadata grows?
