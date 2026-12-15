import { describe, expect, it } from 'vitest'

import type { FillUp } from '../src/api/fill-ups'
import type { MaintenanceRecord } from '../src/api/maintenance'
import type { Vehicle } from '../src/api/vehicles'
import {
  buildFuelLogReport,
  buildServiceHistoryReport,
  majorServicesAtAGlance,
  serviceTimelineEntries,
} from '../src/reports/vehicle-reports'

const vehicle: Vehicle = {
  id: 'veh-1',
  name: 'Land Cruiser',
  make: 'Toyota',
  model: 'Land Cruiser',
  year: 2018,
  license_plate: '12345',
  starting_odometer_km: 1000,
  notes: null,
  archived_at: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

function fillUp(overrides: Partial<FillUp>): FillUp {
  return {
    id: 'fill-1',
    vehicle_id: vehicle.id,
    filled_at: '2026-01-01T10:00:00',
    odometer_km: 1000,
    volume_l: 40,
    price_per_liter: 2,
    is_partial: false,
    station: 'Station A',
    notes: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

function record(overrides: Partial<MaintenanceRecord>): MaintenanceRecord {
  return {
    id: 'maint-1',
    vehicle_id: vehicle.id,
    service_type: 'oil_change',
    service_types: ['oil_change'],
    performed_at: '2026-02-01',
    odometer_km: 2000,
    cost: 120,
    vendor: 'Workshop',
    notes: null,
    items: [],
    created_at: '2026-02-01T00:00:00Z',
    updated_at: '2026-02-01T00:00:00Z',
    ...overrides,
  }
}

describe('buildFuelLogReport', () => {
  it('orders fill-ups oldest first, computes totals, and excludes quarantined rows', () => {
    const report = buildFuelLogReport(
      vehicle,
      [
        fillUp({ id: 'later', filled_at: '2026-01-10T10:00:00', odometer_km: 1400, volume_l: 30, price_per_liter: 2.5 }),
        fillUp({ id: 'first' }),
        fillUp({ id: 'quarantined', filled_at: '2026-01-15T10:00:00', odometer_km: 1500, quarantined_at: '2026-01-15T12:00:00' }),
      ],
      '2026-12-14T12:00:00Z',
    )

    expect(report.entries.map((entry) => entry.id)).toEqual(['first', 'later'])
    expect(report.summary).toMatchObject({
      count: 2,
      firstFilledAt: '2026-01-01T10:00:00',
      lastFilledAt: '2026-01-10T10:00:00',
      startOdometerKm: 1000,
      endOdometerKm: 1400,
      totalDistanceKm: 400,
      totalVolumeL: 70,
      totalCost: 155,
    })
    expect(report.entries[1]?.economyKmPerL).toBeCloseTo(400 / 30)
    expect(report.summary.averageEconomyKmPerL).toBeCloseTo(400 / 30)
  })

  it('handles an empty fuel log', () => {
    const report = buildFuelLogReport(vehicle, [], '2026-12-14T12:00:00Z')
    expect(report.entries).toEqual([])
    expect(report.summary).toMatchObject({
      count: 0,
      firstFilledAt: null,
      lastFilledAt: null,
      startOdometerKm: 1000,
      endOdometerKm: null,
      totalDistanceKm: 0,
      totalVolumeL: 0,
      totalCost: 0,
      averageEconomyKmPerL: null,
    })
  })
})

describe('buildServiceHistoryReport', () => {
  it('orders services oldest first, resolves item totals, and keeps item breakdowns', () => {
    const report = buildServiceHistoryReport(
      vehicle,
      [
        record({
          id: 'items',
          service_type: 'oil_change',
          service_types: ['oil_change', 'oil_filter'],
          performed_at: '2026-03-01',
          odometer_km: 2500,
          cost: null,
          vendor: null,
          notes: 'Used 5W-30',
          items: [
            { id: 'i1', name: 'Oil', cost: 50 },
            { id: 'i2', name: 'Oil filter', cost: 20 },
          ],
        }),
        record({ id: 'first', performed_at: '2026-02-01', odometer_km: 2000 }),
      ],
      '2026-12-14T12:00:00Z',
    )

    expect(report.entries.map((entry) => entry.id)).toEqual(['first', 'items'])
    expect(report.summary).toMatchObject({
      count: 2,
      firstServiceDate: '2026-02-01',
      lastServiceDate: '2026-03-01',
      latestOdometerKm: 2500,
      totalSpend: 190,
    })
    expect(report.entries[1]).toMatchObject({
      serviceTypes: ['oil_change', 'oil_filter'],
      services: ['Oil change', 'Oil filter'],
      cost: 70,
      vendor: null,
      notes: 'Used 5W-30',
      items: [
        { id: 'i1', name: 'Oil', cost: 50 },
        { id: 'i2', name: 'Oil filter', cost: 20 },
      ],
    })
  })

  it('summarizes the latest completion of each major service recorded', () => {
    const report = buildServiceHistoryReport(
      vehicle,
      [
        record({
          id: 'tires-1',
          service_type: 'tires',
          service_types: ['tires'],
          performed_at: '2026-01-01',
          odometer_km: 1000,
          cost: 200,
          vendor: 'First shop',
        }),
        record({
          id: 'oil',
          service_type: 'oil_change',
          service_types: ['oil_change'],
          performed_at: '2026-02-01',
          odometer_km: 2000,
          cost: 50,
          vendor: 'Oil shop',
        }),
        record({
          id: 'tires-2',
          service_type: 'tires',
          service_types: ['tires', 'inspection'],
          performed_at: '2026-06-01',
          odometer_km: 5000,
          cost: 300,
          vendor: 'Second shop',
        }),
        record({
          id: 'brakes',
          service_type: 'brakes',
          service_types: ['brakes'],
          performed_at: '2026-08-01',
          odometer_km: 6000,
          cost: 400,
          vendor: 'Brake shop',
        }),
      ],
      '2026-12-14T12:00:00Z',
    )

    expect(majorServicesAtAGlance(report)).toEqual([
      {
        type: 'brakes',
        label: 'Brakes',
        count: 1,
        lastPerformedAt: '2026-08-01',
        odometerKm: 6000,
        vendor: 'Brake shop',
        cost: 400,
      },
      {
        type: 'tires',
        label: 'Tires',
        count: 2,
        lastPerformedAt: '2026-06-01',
        odometerKm: 5000,
        vendor: 'Second shop',
        cost: 300,
      },
      {
        type: 'inspection',
        label: 'Inspection',
        count: 1,
        lastPerformedAt: '2026-06-01',
        odometerKm: 5000,
        vendor: 'Second shop',
        cost: 300,
      },
      {
        type: 'oil_change',
        label: 'Oil change',
        count: 1,
        lastPerformedAt: '2026-02-01',
        odometerKm: 2000,
        vendor: 'Oil shop',
        cost: 50,
      },
    ])
    expect(serviceTimelineEntries(report).map((entry) => entry.id)).toEqual([
      'brakes',
      'tires-2',
      'oil',
      'tires-1',
    ])
  })

  it('handles an empty service history', () => {
    const report = buildServiceHistoryReport(vehicle, [], '2026-12-14T12:00:00Z')
    expect(report.entries).toEqual([])
    expect(report.summary).toMatchObject({
      count: 0,
      firstServiceDate: null,
      lastServiceDate: null,
      latestOdometerKm: null,
      totalSpend: 0,
    })
  })
})
