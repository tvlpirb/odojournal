import { afterEach, describe, expect, it } from 'vitest'

import {
  ACTIVE_VEHICLE_KEY,
  VEHICLE_ORDER_KEY,
  applyVehicleOrder,
  loadActiveVehicleId,
  loadVehicleOrder,
  saveActiveVehicleId,
  saveVehicleOrder,
  saveVisibleVehicleOrder,
} from '../src/vehicle-order'

afterEach(() => {
  localStorage.clear()
})

describe('vehicle order preference', () => {
  it('applies a saved order and leaves unseen vehicles at the end', () => {
    saveVehicleOrder(['c', 'a', 'stale', 'c'])
    const vehicles = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }]

    expect(applyVehicleOrder(vehicles).map((vehicle) => vehicle.id)).toEqual([
      'c',
      'a',
      'b',
      'd',
    ])
    expect(loadVehicleOrder()).toEqual(['c', 'a', 'stale'])
  })

  it('keeps unseen and filtered-out ids after the visible reordered ids', () => {
    saveVehicleOrder(['a', 'b', 'c'])
    saveVisibleVehicleOrder(['c', 'a'])

    expect(loadVehicleOrder()).toEqual(['c', 'a', 'b'])
    expect(
      applyVehicleOrder([{ id: 'a' }, { id: 'b' }, { id: 'c' }]).map(
        (vehicle) => vehicle.id,
      ),
    ).toEqual(['c', 'a', 'b'])
  })

  it('ignores malformed order storage and remembers the active vehicle', () => {
    localStorage.setItem(VEHICLE_ORDER_KEY, '{not json')
    expect(loadVehicleOrder()).toEqual([])
    localStorage.setItem(VEHICLE_ORDER_KEY, JSON.stringify(['a', 2, '', 'b']))
    expect(loadVehicleOrder()).toEqual(['a', 'b'])

    saveActiveVehicleId('v2')
    expect(loadActiveVehicleId()).toBe('v2')
    expect(localStorage.getItem(ACTIVE_VEHICLE_KEY)).toBe('v2')
  })
})
