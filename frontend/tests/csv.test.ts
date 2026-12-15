import { describe, expect, it } from 'vitest'

import type { FillUp } from '../src/api/fill-ups'
import type { Vehicle } from '../src/api/vehicles'
import { parseCsv, serializeVehicleCsv } from '../src/import-export/csv'

const vehicle: Vehicle = {
  id: '645b4376-39d1-407b-90b0-4d7a4d0f2848',
  name: 'Land Cruiser 2011',
  make: 'Toyota',
  model: 'LC 200',
  year: 2011,
  license_plate: 'ABC-1',
  starting_odometer_km: null,
  notes: 'Garage kept',
  archived_at: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

const fillUp: FillUp = {
  id: 'e905e6e5-3213-4ccb-9b2c-c5f080eabf14',
  vehicle_id: vehicle.id,
  filled_at: '2026-12-05T18:50:00',
  odometer_km: 195966,
  volume_l: 119.529,
  price_per_liter: 2.1,
  is_partial: false,
  station: 'Shell',
  notes: 'Note',
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

describe('Fuelio CSV', () => {
  it('serializes a vehicle block and its log rows', () => {
    const csv = serializeVehicleCsv({ vehicle, fillUps: [fillUp] })

    expect(csv).toContain('"## Vehicle"')
    expect(csv).toContain('"## Log"')
    expect(csv).toContain('"Land Cruiser 2011"')
    expect(csv).toContain('"ABC-1"')
    expect(csv).toContain('"2026-12-05 18:50"')
    expect(csv).toContain('"195966"')
    expect(csv).toContain('"119.529"')
    expect(csv).toContain('"2.1"')
    expect(csv).toContain('"Shell"')
    expect(csv).toContain(vehicle.id)
    expect(csv).toContain(fillUp.id)
  })

  it('round-trips through parse', () => {
    const csv = serializeVehicleCsv({ vehicle, fillUps: [fillUp] })
    const parsed = parseCsv(csv)

    expect(parsed.errors).toEqual([])
    expect(parsed.vehicles).toHaveLength(1)
    const [parsedVehicle] = parsed.vehicles
    expect(parsedVehicle.guid).toBe(vehicle.id)
    expect(parsedVehicle.name).toBe('Land Cruiser 2011')
    expect(parsedVehicle.make).toBe('Toyota')
    expect(parsedVehicle.model).toBe('LC 200')
    expect(parsedVehicle.year).toBe(2011)
    expect(parsedVehicle.plate).toBe('ABC-1')
    expect(parsedVehicle.notes).toBe('Garage kept')
    expect(parsedVehicle.active).toBe(true)
    expect(parsedVehicle.fillUps).toHaveLength(1)

    const [parsedFillUp] = parsedVehicle.fillUps
    expect(parsedFillUp.guid).toBe(fillUp.id)
    expect(parsedFillUp.filledAt).toBe('2026-12-05T18:50:00')
    expect(parsedFillUp.odometerKm).toBe(195966)
    expect(parsedFillUp.volumeL).toBe(119.529)
    expect(parsedFillUp.pricePerLiter).toBe(2.1)
    expect(parsedFillUp.isPartial).toBe(false)
    expect(parsedFillUp.station).toBe('Shell')
    expect(parsedFillUp.notes).toBe('Note')
  })

  it('derives price per litre from Price when VolumePrice is empty', () => {
    const csv = [
      '"## Vehicle"',
      '"Name","Description","DistUnit","FuelUnit","ConsumptionUnit","ImportCSVDateFormat","VIN","Insurance","Plate","Make","Model","Year","TankCount","Tank1Type","Tank2Type","Active","Tank1Capacity","Tank2Capacity","FuelUnitTank2","FuelConsumptionTank2","guid","lastupdated"',
      '"Car","","0","0","0","yyyy-MM-dd","","","","Toyota","Corolla","2020","1","100","0","1","0.0","0.0","0","0","11111111-1111-1111-1111-111111111111","0"',
      '"## Log"',
      '"Data","Odo (km)","Fuel (litres)","Full","Price (optional)","l/100km (optional)","latitude (optional)","longitude (optional)","City (optional)","Notes (optional)","Missed","TankNumber","FuelType","VolumePrice","StationID (optional)","ExcludeDistance","UniqueId","TankCalc","Weather","guid","lastupdated"',
      '"2026-12-05 18:50","1000.0","40","1","60","","0.0","0.0",,"","0","1","110","","0","0.0","1","0.0",,"22222222-2222-2222-2222-222222222222","0"',
    ].join('\n')

    const parsed = parseCsv(csv)
    expect(parsed.vehicles[0]?.fillUps[0]?.pricePerLiter).toBe(1.5)
  })

  it('normalizes missing Fuelio vehicle fields and invalid guids for sync', () => {
    const csv = [
      '"## Vehicle"',
      '"Name","Description","DistUnit","FuelUnit","ConsumptionUnit","ImportCSVDateFormat","VIN","Insurance","Plate","Make","Model","Year","TankCount","Tank1Type","Tank2Type","Active","Tank1Capacity","Tank2Capacity","FuelUnitTank2","FuelConsumptionTank2","guid","lastupdated"',
      '"My car","","0","0","0","yyyy-MM-dd","","","","","","0","1","100","0","1","0.0","0.0","0","0","not-a-uuid","0"',
      '"## Log"',
      '"Data","Odo (km)","Fuel (litres)","Full","Price (optional)","l/100km (optional)","latitude (optional)","longitude (optional)","City (optional)","Notes (optional)","Missed","TankNumber","FuelType","VolumePrice","StationID (optional)","ExcludeDistance","UniqueId","TankCalc","Weather","guid","lastupdated"',
      '"2020-05-01 10:00","1000.0","40","1","60","","0.0","0.0",,"","0","1","110","","0","0.0","1","0.0",,"also-not-a-uuid","0"',
    ].join('\n')

    const parsed = parseCsv(csv)
    expect(parsed.errors).toEqual([])
    const parsedVehicle = parsed.vehicles[0]!
    expect(parsedVehicle.name).toBe('My car')
    expect(parsedVehicle.make).toBe('Unknown')
    expect(parsedVehicle.model).toBe('Unknown')
    expect(parsedVehicle.year).toBe(new Date().getFullYear())
    expect(parsedVehicle.guid).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    )
    expect(parsedVehicle.fillUps[0]?.guid).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    )
  })

  it('skips Fuelio fill-ups that would fail server validation', () => {
    const csv = [
      '"## Vehicle"',
      '"Name","Description","DistUnit","FuelUnit","ConsumptionUnit","ImportCSVDateFormat","VIN","Insurance","Plate","Make","Model","Year","TankCount","Tank1Type","Tank2Type","Active","Tank1Capacity","Tank2Capacity","FuelUnitTank2","FuelConsumptionTank2","guid","lastupdated"',
      '"Car","","0","0","0","yyyy-MM-dd","","","","Toyota","Corolla","2020","1","100","0","1","0.0","0.0","0","0","11111111-1111-1111-1111-111111111111","0"',
      '"## Log"',
      '"Data","Odo (km)","Fuel (litres)","Full","Price (optional)","l/100km (optional)","latitude (optional)","longitude (optional)","City (optional)","Notes (optional)","Missed","TankNumber","FuelType","VolumePrice","StationID (optional)","ExcludeDistance","UniqueId","TankCalc","Weather","guid","lastupdated"',
      '"2020-05-01 10:00","1000.0","0","1","60","","0.0","0.0",,"","0","1","110","","0","0.0","1","0.0",,"22222222-2222-2222-2222-222222222222","0"',
      '"2020-05-02 10:00","1100.0","40","1","60","","0.0","0.0",,"","0","1","110","0","0","0.0","2","0.0",,"33333333-3333-3333-3333-333333333333","0"',
      '"2020-05-03 10:00","1200.0","40","1","60","","0.0","0.0",,"","0","1","110","1.5","0","0.0","3","0.0",,"44444444-4444-4444-4444-444444444444","0"',
    ].join('\n')

    const parsed = parseCsv(csv)
    expect(parsed.vehicles[0]?.fillUps).toHaveLength(1)
    expect(parsed.errors.length).toBeGreaterThanOrEqual(2)
  })

  it('marks partial fill-ups from the Full column', () => {
    const csv = [
      '"## Vehicle"',
      '"Name","Description","DistUnit","FuelUnit","ConsumptionUnit","ImportCSVDateFormat","VIN","Insurance","Plate","Make","Model","Year","TankCount","Tank1Type","Tank2Type","Active","Tank1Capacity","Tank2Capacity","FuelUnitTank2","FuelConsumptionTank2","guid","lastupdated"',
      '"Car","","0","0","0","yyyy-MM-dd","","","","Toyota","Corolla","2020","1","100","0","1","0.0","0.0","0","0","11111111-1111-1111-1111-111111111111","0"',
      '"## Log"',
      '"Data","Odo (km)","Fuel (litres)","Full","Price (optional)","l/100km (optional)","latitude (optional)","longitude (optional)","City (optional)","Notes (optional)","Missed","TankNumber","FuelType","VolumePrice","StationID (optional)","ExcludeDistance","UniqueId","TankCalc","Weather","guid","lastupdated"',
      '"2026-12-05 18:50","1000.0","40","0","60","","0.0","0.0",,"","0","1","110","1.5","0","0.0","1","0.0",,"22222222-2222-2222-2222-222222222222","0"',
    ].join('\n')

    const parsed = parseCsv(csv)
    expect(parsed.vehicles[0]?.fillUps[0]?.isPartial).toBe(true)
  })
})
