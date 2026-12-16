import { afterEach, describe, expect, it, vi } from 'vitest'

import { syncPendingPushSubscription } from '../src/pwa/push-subscription'

function pendingResponse(): Response {
  return new Response(
    JSON.stringify({
      subscription: {
        endpoint: 'https://push.example/new',
        keys: { p256dh: 'new-key', auth: 'new-auth' },
      },
      changed_at: '2026-12-16T10:00:00Z',
    }),
    { headers: { 'Content-Type': 'application/json' } },
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('pending push subscription sync', () => {
  it('uploads and clears a subscription update left by the worker', async () => {
    const cache = {
      match: vi.fn(async () => pendingResponse()),
      delete: vi.fn(async () => true),
    }
    vi.stubGlobal('caches', {
      open: vi.fn(async () => cache),
    })
    const fetchMock = vi.fn(
      async (_input: unknown, _init?: RequestInit) =>
        new Response(null, { status: 204 }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(syncPendingPushSubscription()).resolves.toBe(true)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const call = fetchMock.mock.calls[0] as
      | [unknown, RequestInit | undefined]
      | undefined
    const init = call?.[1]
    expect(String(call?.[0])).toContain('/api/v1/notifications/subscriptions')
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toMatchObject({
      endpoint: 'https://push.example/new',
      keys: { p256dh: 'new-key', auth: 'new-auth' },
      user_agent: expect.any(String),
    })
    expect(cache.delete).toHaveBeenCalledWith('/push-subscription-pending')
  })

  it('keeps the pending update when the upload fails', async () => {
    const cache = {
      match: vi.fn(async () => pendingResponse()),
      delete: vi.fn(async () => true),
    }
    vi.stubGlobal('caches', {
      open: vi.fn(async () => cache),
    })
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))))

    await expect(syncPendingPushSubscription()).resolves.toBe(false)

    expect(cache.delete).not.toHaveBeenCalled()
  })
})
