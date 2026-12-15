import { resolveApiBaseUrl } from '../api/config'
import { getAuthToken } from '../auth/token'
import { openLocalDatabase } from '../local/db'
import { isLocalWorkspace } from '../local/workspace'

export const ANALYTICS_ENABLED_KEY = 'odojournal.analytics'
export const ANALYTICS_INSTALL_KEY = 'odojournal.analytics.install'
export const ANALYTICS_QUEUE_KEY = 'odojournal.analytics.queue'
export const ANALYTICS_CHANGE_EVENT = 'odojournal:analytics-change'

export const FLUSH_INTERVAL_MS = 60_000
export const MAX_ACTIVE_CHUNK_SECONDS = 300
export const OPEN_GAP_MS = 30 * 60_000

const MAX_QUEUE = 200
const MAX_BATCH = 100

export type AnalyticsEventType = 'open' | 'active' | 'identify'
export type AnalyticsWorkspace = 'local' | 'account'

type QueuedAnalyticsEvent = {
  local_id: string
  type: AnalyticsEventType
  occurred_at: string
  seconds: number
}

type AnalyticsSnapshot = {
  vehicle_count: number
  odometer_km: number
}

let memoryInstallId: string | null = null
let flushInFlight: Promise<void> | null = null

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStorage(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value)
    return true
  } catch {
    return false
  }
}

function removeStorage(key: string): void {
  try {
    localStorage.removeItem(key)
  } catch {
    // Storage can be blocked; nothing else to do.
  }
}

function randomId(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID()
  }
  // UUID v4 fallback for browsers without crypto.randomUUID.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const random = Math.floor(Math.random() * 16)
    const value = char === 'x' ? random : (random & 0x3) | 0x8
    return value.toString(16)
  })
}

/**
 * Product analytics is opt-out: absent or any value other than `off` means
 * enabled. This matches the app's default-on promise in ADR 0033.
 */
export function isAnalyticsEnabled(): boolean {
  return readStorage(ANALYTICS_ENABLED_KEY) !== 'off'
}

/** Persist the opt-out preference and clear queued data when disabled. */
export function setAnalyticsEnabled(enabled: boolean): void {
  if (enabled) {
    removeStorage(ANALYTICS_ENABLED_KEY)
  } else {
    writeStorage(ANALYTICS_ENABLED_KEY, 'off')
    clearAnalyticsQueue()
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(ANALYTICS_CHANGE_EVENT))
  }
}

function getInstallId(): string {
  const stored = readStorage(ANALYTICS_INSTALL_KEY)
  if (stored) {
    return stored
  }
  if (memoryInstallId) {
    return memoryInstallId
  }
  const created = randomId()
  memoryInstallId = created
  writeStorage(ANALYTICS_INSTALL_KEY, created)
  return created
}

function readQueue(): QueuedAnalyticsEvent[] {
  const raw = readStorage(ANALYTICS_QUEUE_KEY)
  if (!raw) {
    return []
  }
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) {
      return []
    }
    return parsed.filter(
      (entry): entry is QueuedAnalyticsEvent =>
        Boolean(entry) &&
        typeof entry === 'object' &&
        typeof (entry as { local_id?: unknown }).local_id === 'string' &&
        ((entry as { type?: unknown }).type === 'open' ||
          (entry as { type?: unknown }).type === 'active' ||
          (entry as { type?: unknown }).type === 'identify') &&
        typeof (entry as { occurred_at?: unknown }).occurred_at === 'string' &&
        typeof (entry as { seconds?: unknown }).seconds === 'number',
    )
  } catch {
    return []
  }
}

function writeQueue(queue: QueuedAnalyticsEvent[]): void {
  if (queue.length === 0) {
    removeStorage(ANALYTICS_QUEUE_KEY)
    return
  }
  writeStorage(ANALYTICS_QUEUE_KEY, JSON.stringify(queue.slice(-MAX_QUEUE)))
}

export function clearAnalyticsQueue(): void {
  removeStorage(ANALYTICS_QUEUE_KEY)
}

/** Queue one coarse event. No-ops while the user has opted out. */
export function queueAnalyticsEvent(
  type: AnalyticsEventType,
  occurredAt: Date = new Date(),
  seconds = 0,
): void {
  if (!isAnalyticsEnabled()) {
    return
  }
  const queue = readQueue()
  const safeSeconds =
    type === 'active'
      ? Math.max(0, Math.min(3600, Math.round(seconds)))
      : 0
  queue.push({
    local_id: randomId(),
    type,
    occurred_at: occurredAt.toISOString(),
    seconds: safeSeconds,
  })
  writeQueue(queue)
}

async function readLocalSnapshot(): Promise<AnalyticsSnapshot | null> {
  try {
    const db = await openLocalDatabase()
    const [vehicles, fillUps, maintenance] = await Promise.all([
      db.getAll('vehicles'),
      db.getAll('fill_ups'),
      db.getAll('maintenance'),
    ])
    const liveVehicles = vehicles.filter((vehicle) => !vehicle.deleted_at)
    const liveIds = new Set(liveVehicles.map((vehicle) => vehicle.id))
    const highest = new Map<string, number>()
    const consider = (vehicleId: string, value: number | null | undefined) => {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return
      }
      const clamped = Math.max(0, value)
      if (clamped > (highest.get(vehicleId) ?? -1)) {
        highest.set(vehicleId, clamped)
      }
    }
    for (const vehicle of liveVehicles) {
      consider(vehicle.id, vehicle.starting_odometer_km)
    }
    for (const fillUp of fillUps) {
      if (
        fillUp.deleted_at ||
        fillUp.quarantined_at ||
        !liveIds.has(fillUp.vehicle_id)
      ) {
        continue
      }
      consider(fillUp.vehicle_id, fillUp.odometer_km)
    }
    for (const record of maintenance) {
      if (record.deleted_at || !liveIds.has(record.vehicle_id)) {
        continue
      }
      consider(record.vehicle_id, record.odometer_km)
    }
    const odometer = liveVehicles.reduce(
      (sum, vehicle) => sum + (highest.get(vehicle.id) ?? 0),
      0,
    )
    return {
      vehicle_count: liveVehicles.length,
      odometer_km: Math.round(odometer * 10) / 10,
    }
  } catch {
    return null
  }
}

function removeQueued(ids: Set<string>): void {
  writeQueue(readQueue().filter((entry) => !ids.has(entry.local_id)))
}

async function performFlush(): Promise<void> {
  if (!isAnalyticsEnabled()) {
    return
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return
  }
  const queue = readQueue()
  if (queue.length === 0) {
    return
  }
  const batch = queue.slice(0, MAX_BATCH)
  const sentIds = new Set(batch.map((entry) => entry.local_id))
  try {
    const workspace: AnalyticsWorkspace = isLocalWorkspace()
      ? 'local'
      : 'account'
    const snapshot = workspace === 'local' ? await readLocalSnapshot() : null
    const token = await getAuthToken()
    // An identity link is only meaningful with a signed-in token; leave the
    // batch queued and retry after auth is available.
    if (batch.some((entry) => entry.type === 'identify') && !token) {
      return
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    }
    if (token) {
      headers.Authorization = `Bearer ${token}`
    }
    const body: Record<string, unknown> = {
      batch_id: randomId(),
      install_id: getInstallId(),
      workspace,
      events: batch.map(({ type, occurred_at, seconds }) => ({
        type,
        occurred_at,
        seconds,
      })),
    }
    if (snapshot) {
      body.snapshot = snapshot
    }
    const response = await fetch(`${resolveApiBaseUrl()}/analytics/events`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      keepalive: true,
    })
    if (response.ok) {
      removeQueued(sentIds)
      return
    }
    // Drop permanently rejected batches so they cannot wedge the queue.
    if (
      response.status >= 400 &&
      response.status < 500 &&
      response.status !== 408 &&
      response.status !== 429
    ) {
      removeQueued(sentIds)
    }
  } catch {
    // Keep the queue for a later retry while offline or on a network error.
  }
}

/** Send one batch of queued events. Safe to call often; failures are kept. */
export function flushAnalytics(): Promise<void> {
  if (!isAnalyticsEnabled()) {
    return Promise.resolve()
  }
  if (flushInFlight) {
    return flushInFlight
  }
  flushInFlight = performFlush().finally(() => {
    flushInFlight = null
  })
  return flushInFlight
}

/** Link this browser install to the signed-in account without adding usage. */
export function identifyAnalyticsUser(): void {
  if (!isAnalyticsEnabled()) {
    return
  }
  queueAnalyticsEvent('identify', new Date(), 0)
  void flushAnalytics()
}

/**
 * Start tracking app opens and active time for this tab. Returns a cleanup
 * function that stops listeners, timers, and flushes any measured time.
 */
export function startAnalyticsSession(): () => void {
  if (
    !isAnalyticsEnabled() ||
    typeof window === 'undefined' ||
    typeof document === 'undefined'
  ) {
    return () => {}
  }

  let activeSince: number | null =
    document.visibilityState === 'visible' ? Date.now() : null
  let hiddenAt: number | null = activeSince === null ? Date.now() : null
  let stopped = false

  const accumulate = (flushAfter: boolean) => {
    if (activeSince === null) {
      return
    }
    const now = Date.now()
    const elapsed = Math.floor((now - activeSince) / 1000)
    activeSince = document.visibilityState === 'visible' ? now : null
    if (elapsed > 0) {
      queueAnalyticsEvent(
        'active',
        new Date(now),
        Math.min(elapsed, MAX_ACTIVE_CHUNK_SECONDS),
      )
    }
    if (flushAfter) {
      void flushAnalytics()
    }
  }

  const onVisibilityChange = () => {
    if (stopped) {
      return
    }
    if (document.visibilityState === 'hidden') {
      accumulate(false)
      hiddenAt = Date.now()
      void flushAnalytics()
      return
    }
    const now = Date.now()
    if (hiddenAt !== null && now - hiddenAt >= OPEN_GAP_MS) {
      queueAnalyticsEvent('open', new Date(now), 0)
    }
    hiddenAt = null
    activeSince = now
    void flushAnalytics()
  }

  const onPageHide = () => {
    if (stopped) {
      return
    }
    accumulate(false)
    void flushAnalytics()
  }

  const onOnline = () => {
    void flushAnalytics()
  }

  queueAnalyticsEvent('open', new Date(), 0)
  void flushAnalytics()

  const interval = window.setInterval(() => {
    if (stopped) {
      return
    }
    accumulate(false)
    void flushAnalytics()
  }, FLUSH_INTERVAL_MS)

  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('pagehide', onPageHide)
  window.addEventListener('online', onOnline)

  return () => {
    if (stopped) {
      return
    }
    stopped = true
    window.clearInterval(interval)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    window.removeEventListener('pagehide', onPageHide)
    window.removeEventListener('online', onOnline)
    if (activeSince !== null) {
      const elapsed = Math.floor((Date.now() - activeSince) / 1000)
      activeSince = null
      if (elapsed > 0) {
        queueAnalyticsEvent(
          'active',
          new Date(),
          Math.min(elapsed, MAX_ACTIVE_CHUNK_SECONDS),
        )
      }
    }
    void flushAnalytics()
  }
}
