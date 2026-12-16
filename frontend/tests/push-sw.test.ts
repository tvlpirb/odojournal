import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'

import { describe, expect, it, vi } from 'vitest'

const source = readFileSync(
  resolve(process.cwd(), 'public/push-sw.js'),
  'utf8',
)

type Listener = (event: Record<string, unknown>) => void

type WorkerClient = {
  url: string
  focus: () => Promise<void>
  navigate: (url: string) => Promise<void>
  postMessage: (message: unknown) => void
}

function loadWorker(options: {
  clients?: WorkerClient[]
  subscribe?: (options: {
    userVisibleOnly: boolean
    applicationServerKey: ArrayBufferView
  }) => Promise<{ toJSON: () => unknown }>
} = {}) {
  const listeners = new Map<string, Listener>()
  const pending = new Map<string, Response>()
  const cache = {
    match: vi.fn(async (url: string) => pending.get(url)),
    put: vi.fn(async (url: string, response: Response) => {
      pending.set(url, response)
    }),
  }
  const cacheStorage = {
    open: vi.fn(async () => cache),
  }
  const self = {
    location: { origin: 'https://odojournal.example' },
    addEventListener: (type: string, listener: Listener) => {
      listeners.set(type, listener)
    },
    registration: {
      showNotification: vi.fn(async () => undefined),
      pushManager: {
        subscribe:
          options.subscribe ??
          vi.fn(async () => ({
            toJSON: () => ({
              endpoint: 'https://push.example/subscription',
              keys: { p256dh: 'key', auth: 'auth' },
            }),
          })),
      },
    },
    clients: {
      matchAll: vi.fn(async () => options.clients ?? []),
      openWindow: vi.fn(async () => undefined),
    },
  }
  runInNewContext(source, {
    self,
    caches: cacheStorage,
    Response,
    URL,
    Date,
    JSON,
    Promise,
    console,
  })
  return { listeners, pending, cache, self }
}

function invoke(listener: Listener | undefined, event: Record<string, unknown>) {
  if (!listener) {
    throw new Error('service worker listener was not registered')
  }
  let work: Promise<unknown> = Promise.resolve()
  listener({
    ...event,
    waitUntil: (promise: Promise<unknown>) => {
      work = promise
    },
  })
  return work
}

describe('push service worker handlers', () => {
  it('focuses an existing same-origin client and navigates it on click', async () => {
    const focus = vi.fn(async () => undefined)
    const navigate = vi.fn(async () => undefined)
    const worker = loadWorker({
      clients: [
        {
          url: 'https://odojournal.example/vehicles',
          focus,
          navigate,
          postMessage: vi.fn(),
        },
      ],
    })
    const close = vi.fn()

    await invoke(worker.listeners.get('notificationclick'), {
      notification: { close, data: { url: '/service' } },
    })

    expect(close).toHaveBeenCalledTimes(1)
    expect(focus).toHaveBeenCalledTimes(1)
    expect(navigate).toHaveBeenCalledWith(
      'https://odojournal.example/service',
    )
    expect(worker.self.clients.openWindow).not.toHaveBeenCalled()
  })

  it('resubscribes and caches a pending subscription update', async () => {
    const oldKey = new Uint8Array([1, 2, 3])
    const subscribe = vi.fn(async () => ({
      toJSON: () => ({
        endpoint: 'https://push.example/new',
        keys: { p256dh: 'new-key', auth: 'new-auth' },
      }),
    }))
    const postMessage = vi.fn()
    const worker = loadWorker({
      clients: [
        {
          url: 'https://odojournal.example/',
          focus: vi.fn(async () => undefined),
          navigate: vi.fn(async () => undefined),
          postMessage,
        },
      ],
      subscribe,
    })

    await invoke(worker.listeners.get('pushsubscriptionchange'), {
      oldSubscription: { options: { applicationServerKey: oldKey } },
      newSubscription: null,
    })

    expect(subscribe).toHaveBeenCalledTimes(1)
    expect(worker.pending.get('/push-subscription-pending')).toBeDefined()
    const body = (await worker.pending
      .get('/push-subscription-pending')
      ?.json()) as { subscription: { endpoint: string } }
    expect(body.subscription.endpoint).toBe('https://push.example/new')
    expect(postMessage).toHaveBeenCalledWith({
      type: 'odojournal:push-subscription-changed',
    })
  })
})
