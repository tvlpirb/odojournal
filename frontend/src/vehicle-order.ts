/**
 * Device-level vehicle ordering and Home default selection.
 *
 * Ordering is a display preference, not vehicle data: the saved id list is
 * applied on top of the server/local list, and ids that appeared after the
 * order was saved (for example a newly imported vehicle) stay at the end
 * instead of taking over the Home default.
 */
export const ACTIVE_VEHICLE_KEY = 'odojournal.activeVehicle'
export const VEHICLE_ORDER_KEY = 'odojournal.vehicleOrder'

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // A blocked storage API should not break the app.
  }
}

export function loadActiveVehicleId(): string | null {
  return read(ACTIVE_VEHICLE_KEY)
}

export function saveActiveVehicleId(id: string): void {
  write(ACTIVE_VEHICLE_KEY, id)
}

export function loadVehicleOrder(): string[] {
  const raw = read(VEHICLE_ORDER_KEY)
  if (!raw) {
    return []
  }
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) {
      return []
    }
    return Array.from(
      new Set(
        parsed.filter(
          (id): id is string => typeof id === 'string' && id.length > 0,
        ),
      ),
    )
  } catch {
    return []
  }
}

export function saveVehicleOrder(orderedIds: string[]): void {
  const unique = Array.from(
    new Set(orderedIds.filter((id) => typeof id === 'string' && id.length > 0)),
  )
  write(VEHICLE_ORDER_KEY, JSON.stringify(unique))
}

/** Save the order of one visible list while keeping ids hidden by the filter. */
export function saveVisibleVehicleOrder(visibleIds: string[]): void {
  const visible = visibleIds.filter((id) => id.length > 0)
  const visibleSet = new Set(visible)
  const hidden = loadVehicleOrder().filter((id) => !visibleSet.has(id))
  saveVehicleOrder([...visible, ...hidden])
}

/** Apply the saved order to a list; unseen vehicles retain their input order. */
export function applyVehicleOrder<T extends { id: string }>(
  vehicles: T[],
): T[] {
  const order = loadVehicleOrder()
  if (order.length === 0) {
    return vehicles
  }
  const byId = new Map(vehicles.map((vehicle) => [vehicle.id, vehicle]))
  const ordered: T[] = []
  const used = new Set<string>()
  for (const id of order) {
    const vehicle = byId.get(id)
    if (vehicle && !used.has(id)) {
      ordered.push(vehicle)
      used.add(id)
    }
  }
  for (const vehicle of vehicles) {
    if (!used.has(vehicle.id)) {
      ordered.push(vehicle)
    }
  }
  return ordered
}
