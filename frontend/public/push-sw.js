/* Push handlers imported by the generated Workbox service worker. */

const PUSH_CACHE = 'odojournal-push'
const PUSH_PENDING_URL = '/push-subscription-pending'
const PUSH_KEY_URL = '/push-server-key'

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { title: 'OdoJournal', body: event.data ? event.data.text() : '' }
  }
  const title = typeof data.title === 'string' ? data.title : 'OdoJournal'
  const options = {
    body: typeof data.body === 'string' ? data.body : '',
    icon: '/icons/pwa-192x192.png',
    badge: '/icons/pwa-192x192.png',
    tag: typeof data.tag === 'string' ? data.tag : 'odojournal',
    data: { url: typeof data.url === 'string' ? data.url : '/' },
  }
  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      try {
        let subscription = event.newSubscription
        if (!subscription) {
          const old = event.oldSubscription
          let applicationServerKey =
            old && old.options ? old.options.applicationServerKey : null
          if (!applicationServerKey && typeof caches !== 'undefined') {
            const cache = await caches.open(PUSH_CACHE)
            const response = await cache.match(PUSH_KEY_URL)
            if (response) {
              applicationServerKey = await response.arrayBuffer()
            }
          }
          if (!applicationServerKey) {
            return
          }
          subscription = await self.registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey,
          })
        }
        const data = subscription.toJSON()
        if (typeof caches !== 'undefined') {
          const cache = await caches.open(PUSH_CACHE)
          await cache.put(
            PUSH_PENDING_URL,
            new Response(
              JSON.stringify({
                subscription: data,
                changed_at: new Date().toISOString(),
              }),
              { headers: { 'Content-Type': 'application/json' } },
            ),
          )
        }
        const clients = await self.clients.matchAll({
          type: 'window',
          includeUncontrolled: true,
        })
        for (const client of clients) {
          client.postMessage({ type: 'odojournal:push-subscription-changed' })
        }
      } catch {
        // The next signed-in app visit can retry from the notification settings.
      }
    })(),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL(
    event.notification.data?.url || '/',
    self.location.origin,
  ).href
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      })
      for (const client of clients) {
        try {
          if (new URL(client.url).origin !== self.location.origin) {
            continue
          }
          await client.focus()
          if (client.url !== target) {
            try {
              await client.navigate(target)
            } catch {
              await self.clients.openWindow(target)
            }
          }
          return
        } catch {
          // Try the next window before falling back to a new one.
        }
      }
      await self.clients.openWindow(target)
    })(),
  )
})
