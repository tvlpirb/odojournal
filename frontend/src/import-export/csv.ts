import type { FillUp } from '../api/fill-ups'
import type { Vehicle } from '../api/vehicles'
import { newId } from '../offline/id'

export type ParsedFillUp = {
  guid: string
  filledAt: string
  odometerKm: number
  volumeL: number
  pricePerLiter: number | null
  isPartial: boolean
  station: string | null
  notes: string | null
}

export type ParsedVehicle = {
  guid: string
  name: string
  make: string
  model: string
  year: number
  plate: string | null
  notes: string | null
  active: boolean
  fillUps: ParsedFillUp[]
}

export type ExportEntry = {
  vehicle: Vehicle
  fillUps: FillUp[]
}

const VEHICLE_HEADER = [
  'Name',
  'Description',
  'DistUnit',
  'FuelUnit',
  'ConsumptionUnit',
  'ImportCSVDateFormat',
  'VIN',
  'Insurance',
  'Plate',
  'Make',
  'Model',
  'Year',
  'TankCount',
  'Tank1Type',
  'Tank2Type',
  'Active',
  'Tank1Capacity',
  'Tank2Capacity',
  'FuelUnitTank2',
  'FuelConsumptionTank2',
  'guid',
  'lastupdated',
]

const LOG_HEADER = [
  'Data',
  'Odo (km)',
  'Fuel (litres)',
  'Full',
  'Price (optional)',
  'l/100km (optional)',
  'latitude (optional)',
  'longitude (optional)',
  'City (optional)',
  'Notes (optional)',
  'Missed',
  'TankNumber',
  'FuelType',
  'VolumePrice',
  'StationID (optional)',
  'ExcludeDistance',
  'UniqueId',
  'TankCalc',
  'Weather',
  'guid',
  'lastupdated',
]

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const COMPACT_UUID_PATTERN = /^[0-9a-f]{32}$/i

/** Keep valid UUID guids; replace missing/non-UUID Fuelio guids with a new id. */
function normalizeGuid(value: string): string {
  const trimmed = value.trim()
  if (UUID_PATTERN.test(trimmed)) {
    return trimmed.toLowerCase()
  }
  if (COMPACT_UUID_PATTERN.test(trimmed)) {
    return [
      trimmed.slice(0, 8),
      trimmed.slice(8, 12),
      trimmed.slice(12, 16),
      trimmed.slice(16, 20),
      trimmed.slice(20),
    ].join('-').toLowerCase()
  }
  return newId()
}

function boundedText(value: string, maxLength: number): string | null {
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, maxLength) : null
}

function vehicleYear(value: number | null): number {
  const current = new Date().getFullYear()
  if (
    value !== null &&
    Number.isInteger(value) &&
    value >= 1886 &&
    value <= current + 1
  ) {
    return value
  }
  // Fuelio allows an unset year (usually 0). The server needs a valid model
  // year, so use a removable placeholder instead of failing sync later.
  return current
}

function futureFillUp(filledAt: string): boolean {
  const timestamp = Date.parse(`${filledAt}Z`)
  return Number.isFinite(timestamp) && timestamp > Date.now() + 14 * 60 * 60 * 1000
}

function quote(value: string): string {
  return `"${value.replace(/"/g, '""')}"`
}

function csvLine(fields: string[]): string {
  return fields.map(quote).join(',')
}

/** Newlines inside a quoted field would break line-based CSV parsing. */
function sanitize(value: string | null): string {
  return (value ?? '').replace(/[\r\n]+/g, ' ').trim()
}

function formatDecimal(value: number, decimals: number): string {
  return String(Number(value.toFixed(decimals)))
}

function toEpochMs(iso: string): string {
  const ms = Date.parse(iso)
  return String(Number.isFinite(ms) ? ms : Date.now())
}

function filledAtForExport(filledAt: string): string {
  return filledAt.slice(0, 16).replace('T', ' ')
}

function vehicleRow(vehicle: Vehicle): string[] {
  return [
    sanitize(vehicle.name),
    sanitize(vehicle.notes),
    '0',
    '0',
    '0',
    'yyyy-MM-dd',
    '',
    '',
    sanitize(vehicle.license_plate),
    sanitize(vehicle.make),
    sanitize(vehicle.model),
    String(vehicle.year),
    '1',
    '100',
    '0',
    vehicle.archived_at ? '0' : '1',
    '0.0',
    '0.0',
    '0',
    '0',
    vehicle.id,
    toEpochMs(vehicle.updated_at),
  ]
}

function logRow(fillUp: FillUp, uniqueId: number): string[] {
  const total = fillUp.volume_l * fillUp.price_per_liter
  return [
    filledAtForExport(fillUp.filled_at),
    formatDecimal(fillUp.odometer_km, 1),
    formatDecimal(fillUp.volume_l, 3),
    fillUp.is_partial ? '0' : '1',
    formatDecimal(total, 2),
    '',
    '0.0',
    '0.0',
    sanitize(fillUp.station),
    sanitize(fillUp.notes),
    '0',
    '1',
    '110',
    formatDecimal(fillUp.price_per_liter, 4),
    '0',
    '0.0',
    String(uniqueId),
    '0.0',
    '',
    fillUp.id,
    toEpochMs(fillUp.updated_at),
  ]
}

/** One vehicle's Fuelio-compatible CSV block (`## Vehicle` + `## Log`). */
export function serializeVehicleCsv(entry: ExportEntry): string {
  const fillUps = [...entry.fillUps].sort((a, b) =>
    a.filled_at === b.filled_at
      ? a.odometer_km - b.odometer_km
      : a.filled_at < b.filled_at
        ? -1
        : 1,
  )
  const lines: string[] = [
    csvLine(['## Vehicle']),
    csvLine(VEHICLE_HEADER),
    csvLine(vehicleRow(entry.vehicle)),
    csvLine(['## Log']),
    csvLine(LOG_HEADER),
    ...fillUps.map((fillUp, index) => csvLine(logRow(fillUp, index + 1))),
  ]
  return lines.join('\n')
}

/** A full export: every vehicle's block, one after another. */
export function serializeFullCsv(entries: ExportEntry[]): string {
  return entries.map(serializeVehicleCsv).join('\n')
}

function parseCsvLine(line: string): string[] {
  const fields: string[] = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"'
          i += 1
        } else {
          inQuotes = false
        }
      } else {
        current += ch
      }
    } else if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      fields.push(current)
      current = ''
    } else {
      current += ch
    }
  }
  fields.push(current)
  return fields
}

function get(fields: string[], header: string[], name: string): string {
  const index = header.indexOf(name)
  return index >= 0 ? (fields[index] ?? '').trim() : ''
}

function parseFilledAt(value: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(value)
  if (!match) {
    return null
  }
  return `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:00`
}

function toNumber(value: string): number | null {
  if (value.trim() === '') {
    return null
  }
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

/** Parse a Fuelio CSV into vehicles and their fill-ups. */
export function parseCsv(text: string): { vehicles: ParsedVehicle[]; errors: string[] } {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const vehicles: ParsedVehicle[] = []
  const errors: string[] = []

  let current: ParsedVehicle | null = null
  let section: 'vehicle-header' | 'vehicle-row' | 'log-header' | 'log-row' = 'vehicle-header'
  let header: string[] = []

  const parseVehicleRow = (fields: string[]) => {
    if (!current) {
      return
    }
    const distUnit = get(fields, header, 'DistUnit')
    const fuelUnit = get(fields, header, 'FuelUnit')
    if ((distUnit !== '' && distUnit !== '0') || (fuelUnit !== '' && fuelUnit !== '0')) {
      errors.push('Skipping a vehicle that uses non-metric units.')
      vehicles.pop()
      current = null
      return
    }
    const rawMake = boundedText(get(fields, header, 'Make'), 80)
    const rawModel = boundedText(get(fields, header, 'Model'), 80)
    current.guid = normalizeGuid(get(fields, header, 'guid'))
    const fallbackName = [rawMake, rawModel].filter(Boolean).join(' ')
    current.name =
      boundedText(get(fields, header, 'Name'), 80) ??
      (fallbackName || 'Imported vehicle')
    current.make = rawMake ?? 'Unknown'
    current.model = rawModel ?? 'Unknown'
    current.year = vehicleYear(toNumber(get(fields, header, 'Year')))
    current.plate = boundedText(get(fields, header, 'Plate'), 32)
    current.notes = boundedText(get(fields, header, 'Description'), 2000)
    current.active = get(fields, header, 'Active') !== '0'
  }

  const parseLogRow = (fields: string[]) => {
    if (!current) {
      return
    }
    const filledAt = parseFilledAt(get(fields, header, 'Data'))
    const odometerKm = toNumber(get(fields, header, 'Odo (km)'))
    const volumeL = toNumber(get(fields, header, 'Fuel (litres)'))
    if (
      filledAt === null ||
      odometerKm === null ||
      volumeL === null ||
      odometerKm < 0 ||
      volumeL <= 0
    ) {
      errors.push('Skipping a fill-up with missing or invalid date/odometer/volume.')
      return
    }
    if (futureFillUp(filledAt)) {
      errors.push('Skipping a fill-up dated in the future.')
      return
    }
    let pricePerLiter = toNumber(get(fields, header, 'VolumePrice'))
    if (pricePerLiter === null) {
      const price = toNumber(get(fields, header, 'Price (optional)'))
      if (price !== null && price > 0 && volumeL > 0) {
        pricePerLiter = Math.round((price / volumeL) * 10000) / 10000
      }
    }
    if (pricePerLiter === null || pricePerLiter <= 0) {
      errors.push('Skipping a fill-up without a positive price.')
      return
    }
    current.fillUps.push({
      guid: normalizeGuid(get(fields, header, 'guid')),
      filledAt,
      odometerKm,
      volumeL,
      pricePerLiter,
      isPartial: get(fields, header, 'Full') === '0',
      station: boundedText(get(fields, header, 'City (optional)'), 80),
      notes: boundedText(get(fields, header, 'Notes (optional)'), 2000),
    })
  }

  for (const line of lines) {
    if (line.trim() === '') {
      continue
    }
    const fields = parseCsvLine(line)
    if (fields.length === 1) {
      if (fields[0] === '## Vehicle') {
        current = {
          guid: '',
          name: '',
          make: '',
          model: '',
          year: 0,
          plate: null,
          notes: null,
          active: true,
          fillUps: [],
        }
        vehicles.push(current)
        header = []
        section = 'vehicle-header'
        continue
      }
      if (fields[0] === '## Log') {
        header = []
        section = 'log-header'
        continue
      }
    }

    if (section === 'vehicle-header') {
      header = fields
      section = 'vehicle-row'
    } else if (section === 'vehicle-row') {
      parseVehicleRow(fields)
    } else if (section === 'log-header') {
      header = fields
      section = 'log-row'
    } else {
      parseLogRow(fields)
    }
  }

  return { vehicles: vehicles.filter((vehicle) => vehicle.guid !== ''), errors }
}
