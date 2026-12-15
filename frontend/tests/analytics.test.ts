import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  ANALYTICS_ENABLED_KEY,
  ANALYTICS_INSTALL_KEY,
  ANALYTICS_QUEUE_KEY,
  clearAnalyticsQueue,
  flushAnalytics,
  identifyAnalyticsUser,
  isAnalyticsEnabled,
  queueAnalyticsEvent,
  setAnalyticsEnabled,
  startAnalyticsSession,
} from '../src/analytics/analytics'
import { setAuthTokenGetter } from '../src/auth/token'
import { openLocalDatabase } from '../src/local/db'
import type {
  LocalFillUp,
  LocalMaintenanceRecord,
  LocalVehicle,
} from '../src/local/types'
import { WORKSPACE_STORAGE_KEY } from '../src/local/workspace'

type Batch = {
  batch_id: string
  install_id: string
  workspace: string
  events: Array<{ type: string; occurred_at: string; seconds: number }>
  snapshot?: { vehicle_count: number; odometer_km: number }
}

function analyticsResponse(status = 204): Response {
  return new Response(
    status === 204 ? null : JSON.stringify({ detail: 'nope' }),
    {
      status,
      headers:
        status === 204 ? undefined : { 'Content-Type': 'application/json' },
    },
  )
}

function bodyOf(init?: RequestInit): Batch {
  return JSON.parse(String(init?.body)) as Batch
}

beforeEach(() => {
  localStorage.clear()
  clearAnalyticsQueue()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  setAuthTokenGetter(null)
  localStorage.clear()
})

describe('product analytics client', () => {
  it('is opt-out by default and queues open and active events', async () => {
    expect(isAnalyticsEnabled()).toBe(true)
    setAuthTokenGetter(async () => 'session-token')
    const fetchMock = vi.fn().mockResolvedValue(analyticsResponse(204))
    vi.stubGlobal('fetch', fetchMock)

    queueAnalyticsEvent('open', new Date('2026-12-15T10:00:00Z'))
    queueAnalyticsEvent('active', new Date('2026-12-15T10:05:00Z'), 120)
    await flushAnalytics()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toMatch(/\/analytics\/events$/)
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer session-token',
    )
    const body = bodyOf(init)
    expect(body.workspace).toBe('account')
    expect(body.events).toHaveLength(2)
    expect(body.events[0]).toMatchObject({ type: 'open', seconds: 0 })
    expect(body.events[1]).toMatchObject({ type: 'active', seconds: 120 })
    expect(body).not.toHaveProperty('snapshot')
    expect(localStorage.getItem(ANALYTICS_QUEUE_KEY)).toBeNull()
    expect(localStorage.getItem(ANALYTICS_INSTALL_KEY)).toBeTruthy()
  })

  it('links the install to the signed-in account with an identify event', async () => {
    setAuthTokenGetter(async () => 'session-token')
    const fetchMock = vi.fn().mockResolvedValue(analyticsResponse(204))
    vi.stubGlobal('fetch', fetchMock)

    identifyAnalyticsUser()
    await flushAnalytics()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const body = bodyOf(
      (fetchMock.mock.calls[0] as [string, RequestInit])[1],
    )
    expect(body.workspace).toBe('account')
    expect(body.events).toEqual([
      {
        type: 'identify',
        occurred_at: expect.any(String),
        seconds: 0,
      },
    ])
    expect(localStorage.getItem(ANALYTICS_QUEUE_KEY)).toBeNull()
  })

  it('keeps an identify event queued until a token is available', async () => {
    const fetchMock = vi.fn().mockResolvedValue(analyticsResponse(204))
    vi.stubGlobal('fetch', fetchMock)

    queueAnalyticsEvent('identify', new Date('2026-12-15T10:00:00Z'))
    await flushAnalytics()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(localStorage.getItem(ANALYTICS_QUEUE_KEY)).not.toBeNull()

    setAuthTokenGetter(async () => 'session-token')
    await flushAnalytics()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const body = bodyOf(
      (fetchMock.mock.calls[0] as [string, RequestInit])[1],
    )
    expect(body.events[0]).toMatchObject({ type: 'identify', seconds: 0 })
    expect(localStorage.getItem(ANALYTICS_QUEUE_KEY)).toBeNull()
  })

  it('sends a local workspace snapshot without record content', async () => {
    localStorage.setItem(WORKSPACE_STORAGE_KEY, 'local')
    const db = await openLocalDatabase()
    const vehicle = (id: string, overrides: Record<string, unknown> = {}) =>
      ({
        id,
        name: `Car ${id}`,
        make: 'Toyota',
        model: 'Corolla',
        year: 2020,
        starting_odometer_km: null,
        deleted_at: null,
        ...overrides,
      }) as unknown as LocalVehicle
    const fillUp = (
      vehicleId: string,
      odometer: number,
      overrides: Record<string, unknown> = {},
    ) =>
      ({
        id: crypto.randomUUID(),
        vehicle_id: vehicleId,
        odometer_km: odometer,
        deleted_at: null,
        quarantined_at: null,
        ...overrides,
      }) as unknown as LocalFillUp
    const maintenance = (vehicleId: string, odometer: number) =>
      ({
        id: crypto.randomUUID(),
        vehicle_id: vehicleId,
        odometer_km: odometer,
        deleted_at: null,
      }) as unknown as LocalMaintenanceRecord

    await db.put('vehicles', vehicle('v1', { starting_odometer_km: 1000 }))
    await db.put('vehicles', vehicle('v2', { starting_odometer_km: 2000 }))
    await db.put(
      'vehicles',
      vehicle('v3', { deleted_at: '2026-12-01T00:00:00Z' }),
    )
    await db.put('fill_ups', fillUp('v1', 5000))
    // Quarantined fill-ups are ignored in the total.
    await db.put(
      'fill_ups',
      fillUp('v1', 9999, { quarantined_at: '2026-12-02T00:00:00Z' }),
    )
    await db.put('maintenance', maintenance('v1', 6000))
    await db.put('maintenance', maintenance('v3', 50000))

    const fetchMock = vi.fn().mockResolvedValue(analyticsResponse(204))
    vi.stubGlobal('fetch', fetchMock)
    queueAnalyticsEvent('open', new Date('2026-12-15T10:00:00Z'))
    await flushAnalytics()

    const body = bodyOf((fetchMock.mock.calls[0] as [string, RequestInit])[1])
    expect(body.workspace).toBe('local')
    expect(body.snapshot).toEqual({ vehicle_count: 2, odometer_km: 8000 })
    expect(JSON.stringify(body)).not.toContain('Car v1')
  })

  it('opts out, clears queued events, and stops sending', async () => {
    queueAnalyticsEvent('open', new Date('2026-12-15T10:00:00Z'))
    expect(localStorage.getItem(ANALYTICS_QUEUE_KEY)).not.toBeNull()

    setAnalyticsEnabled(false)
    expect(isAnalyticsEnabled()).toBe(false)
    expect(localStorage.getItem(ANALYTICS_ENABLED_KEY)).toBe('off')
    expect(localStorage.getItem(ANALYTICS_QUEUE_KEY)).toBeNull()

    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    queueAnalyticsEvent('open', new Date('2026-12-15T10:00:00Z'))
    await flushAnalytics()
    expect(fetchMock).not.toHaveBeenCalled()

    setAnalyticsEnabled(true)
    expect(isAnalyticsEnabled()).toBe(true)
    expect(localStorage.getItem(ANALYTICS_ENABLED_KEY)).toBeNull()
  })

  it('keeps queued events after a network error and drops rejected ones', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(analyticsResponse(500))
      .mockResolvedValueOnce(analyticsResponse(422))
    vi.stubGlobal('fetch', fetchMock)
    queueAnalyticsEvent('open', new Date('2026-12-15T10:00:00Z'))

    await flushAnalytics()
    expect(localStorage.getItem(ANALYTICS_QUEUE_KEY)).not.toBeNull()
    await flushAnalytics()
    expect(localStorage.getItem(ANALYTICS_QUEUE_KEY)).not.toBeNull()
    await flushAnalytics()
    expect(localStorage.getItem(ANALYTICS_QUEUE_KEY)).toBeNull()
  })

  it('tracks an app open and active seconds during a session', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-15T10:00:00Z'))
    const bodies: Batch[] = []
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      bodies.push(bodyOf(init))
      return analyticsResponse(204)
    })
    vi.stubGlobal('fetch', fetchMock)

    const stop = startAnalyticsSession()
    await vi.advanceTimersByTimeAsync(0)
    expect(bodies).toHaveLength(1)
    expect(bodies[0].events).toEqual([
      {
        type: 'open',
        occurred_at: '2026-12-15T10:00:00.000Z',
        seconds: 0,
      },
    ])

    await vi.advanceTimersByTimeAsync(60_000)
    expect(bodies.length).toBeGreaterThanOrEqual(2)
    const active = bodies
      .flatMap((batch) => batch.events)
      .find((event) => event.type === 'active')
    expect(active).toMatchObject({ type: 'active', seconds: 60 })

    stop()
    await vi.advanceTimersByTimeAsync(0)
  })
})
