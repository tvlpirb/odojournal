import type { FillUp } from '../api/fill-ups'
import type { MaintenanceRecord } from '../api/maintenance'
import type { Vehicle } from '../api/vehicles'
import { buildFillUpLog, buildFillUpSummary } from '../fillup-log'
import { maintenanceTypeLabel, recordServiceTypes } from '../maintenance-types'

export type FuelLogReportEntry = {
  id: string
  filledAt: string
  odometerKm: number
  volumeL: number
  pricePerLiter: number
  totalCost: number
  economyKmPerL: number | null
  isPartial: boolean
  station: string | null
  notes: string | null
}

export type FuelLogReport = {
  vehicle: Vehicle
  generatedAt: string
  entries: FuelLogReportEntry[]
  summary: {
    count: number
    firstFilledAt: string | null
    lastFilledAt: string | null
    startOdometerKm: number | null
    endOdometerKm: number | null
    totalDistanceKm: number
    totalVolumeL: number
    totalCost: number
    averageEconomyKmPerL: number | null
  }
}

export type ServiceHistoryItem = {
  id: string
  name: string
  cost: number
}

export type ServiceHistoryEntry = {
  id: string
  performedAt: string
  odometerKm: number
  serviceTypes: string[]
  services: string[]
  vendor: string | null
  cost: number | null
  items: ServiceHistoryItem[]
  notes: string | null
}

/** Service types treated as major work in the buyer-facing history. */
export const MAJOR_SERVICE_TYPES = [
  'oil_change',
  'timing_belt',
  'transmission',
  'differential',
  'transfer_case',
  'brakes',
  'brake_rotors',
  'brake_fluid',
  'tires',
  'battery',
  'coolant',
  'suspension',
  'steering',
  'clutch',
  'spark_plugs',
  'inspection',
] as const

const MAJOR_SERVICE_ORDER = new Map<string, number>(
  MAJOR_SERVICE_TYPES.map((type, index) => [type, index]),
)

export function isMajorServiceType(type: string): boolean {
  return MAJOR_SERVICE_ORDER.has(type)
}

export type MajorServiceSummary = {
  type: string
  label: string
  count: number
  lastPerformedAt: string
  odometerKm: number
  vendor: string | null
  cost: number | null
}

export type ServiceHistoryReport = {
  vehicle: Vehicle
  generatedAt: string
  entries: ServiceHistoryEntry[]
  summary: {
    count: number
    firstServiceDate: string | null
    lastServiceDate: string | null
    latestOdometerKm: number | null
    totalSpend: number
  }
}

function sortMaintenance(records: MaintenanceRecord[]): MaintenanceRecord[] {
  return [...records].sort((a, b) => {
    if (a.performed_at !== b.performed_at) {
      return a.performed_at < b.performed_at ? -1 : 1
    }
    if (a.odometer_km !== b.odometer_km) {
      return a.odometer_km - b.odometer_km
    }
    return a.created_at.localeCompare(b.created_at)
  })
}

function resolvedServiceCost(record: MaintenanceRecord): number | null {
  if (record.cost !== null) {
    return record.cost
  }
  if (record.items.length > 0) {
    return record.items.reduce((sum, item) => sum + item.cost, 0)
  }
  return null
}

/** Build the fuel-log report from the vehicle's visible fill-ups, oldest first. */
export function buildFuelLogReport(
  vehicle: Vehicle,
  fillUps: FillUp[],
  generatedAt: string = new Date().toISOString(),
): FuelLogReport {
  const visible = fillUps.filter((fillUp) => !fillUp.quarantined_at)
  const months = buildFillUpLog(visible)
  const entries: FuelLogReportEntry[] = months
    .flatMap((month) => month.entries)
    .reverse()
    .map(({ fillUp, economyKmPerL }) => ({
      id: fillUp.id,
      filledAt: fillUp.filled_at,
      odometerKm: fillUp.odometer_km,
      volumeL: fillUp.volume_l,
      pricePerLiter: fillUp.price_per_liter,
      totalCost: fillUp.volume_l * fillUp.price_per_liter,
      economyKmPerL,
      isPartial: fillUp.is_partial,
      station: fillUp.station,
      notes: fillUp.notes,
    }))
  const summary = buildFillUpSummary(visible)

  return {
    vehicle,
    generatedAt,
    entries,
    summary: {
      count: entries.length,
      firstFilledAt: entries[0]?.filledAt ?? null,
      lastFilledAt: entries[entries.length - 1]?.filledAt ?? null,
      startOdometerKm:
        entries[0]?.odometerKm ?? vehicle.starting_odometer_km ?? null,
      endOdometerKm: summary.currentOdometerKm,
      totalDistanceKm: summary.totalDistanceKm,
      totalVolumeL: summary.totalVolumeL,
      totalCost: summary.totalCost,
      averageEconomyKmPerL: summary.averageEconomyKmPerL,
    },
  }
}

/** Build the service-history report, oldest service first. */
export function buildServiceHistoryReport(
  vehicle: Vehicle,
  records: MaintenanceRecord[],
  generatedAt: string = new Date().toISOString(),
): ServiceHistoryReport {
  const ordered = sortMaintenance(records)
  const entries: ServiceHistoryEntry[] = ordered.map((record) => {
    const serviceTypes = recordServiceTypes(record)
    return {
      id: record.id,
      performedAt: record.performed_at,
      odometerKm: record.odometer_km,
      serviceTypes,
      services: serviceTypes.map(maintenanceTypeLabel),
      vendor: record.vendor,
      cost: resolvedServiceCost(record),
      items: (record.items ?? []).map((item) => ({
        id: item.id,
        name: item.name,
        cost: item.cost,
      })),
      notes: record.notes,
    }
  })

  const odometers = entries.map((entry) => entry.odometerKm)
  return {
    vehicle,
    generatedAt,
    entries,
    summary: {
      count: entries.length,
      firstServiceDate: entries[0]?.performedAt ?? null,
      lastServiceDate: entries[entries.length - 1]?.performedAt ?? null,
      latestOdometerKm: odometers.length > 0 ? Math.max(...odometers) : null,
      totalSpend: entries.reduce((sum, entry) => sum + (entry.cost ?? 0), 0),
    },
  }
}

/** Latest completion for each major service type actually present in the log. */
export function majorServicesAtAGlance(
  report: ServiceHistoryReport,
): MajorServiceSummary[] {
  const found = new Map<string, MajorServiceSummary>()
  for (const entry of report.entries) {
    for (const type of entry.serviceTypes) {
      if (!isMajorServiceType(type)) {
        continue
      }
      const existing = found.get(type)
      found.set(type, {
        type,
        label: maintenanceTypeLabel(type),
        count: (existing?.count ?? 0) + 1,
        lastPerformedAt: entry.performedAt,
        odometerKm: entry.odometerKm,
        vendor: entry.vendor,
        cost: entry.cost,
      })
    }
  }
  return Array.from(found.values()).sort((a, b) => {
    if (a.lastPerformedAt !== b.lastPerformedAt) {
      return a.lastPerformedAt < b.lastPerformedAt ? 1 : -1
    }
    return (
      (MAJOR_SERVICE_ORDER.get(a.type) ?? 0) -
      (MAJOR_SERVICE_ORDER.get(b.type) ?? 0)
    )
  })
}

/** Timeline entries newest first for the buyer-facing service report. */
export function serviceTimelineEntries(
  report: ServiceHistoryReport,
): ServiceHistoryEntry[] {
  return [...report.entries].reverse()
}
