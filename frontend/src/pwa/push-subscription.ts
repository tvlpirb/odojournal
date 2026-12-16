import { savePushSubscription } from '../api/notifications'

export const PUSH_CACHE = 'odojournal-push'
const PUSH_PENDING_URL = '/push-subscription-pending'

type PendingPushSubscription = {
  subscription?: {
    endpoint?: unknown
    keys?: { p256dh?: unknown; auth?: unknown }
  }
}

async function openPushCache(): Promise<Cache | null> {
  if (typeof caches === 'undefined') {
    return null
  }
  try {
    return await caches.open(PUSH_CACHE)
  } catch {
    return null
  }
}

/**
 * Upload a subscription update left by the service worker's
 * `pushsubscriptionchange` handler. The pending entry stays cached until an
 * authenticated request succeeds.
 */
export async function syncPendingPushSubscription(): Promise<boolean> {
  const cache = await openPushCache()
  if (!cache) {
    return false
  }
  try {
    const response = await cache.match(PUSH_PENDING_URL)
    if (!response) {
      return false
    }
    const data = (await response.json()) as PendingPushSubscription
    const endpoint = data.subscription?.endpoint
    const p256dh = data.subscription?.keys?.p256dh
    const auth = data.subscription?.keys?.auth
    if (
      typeof endpoint !== 'string' ||
      typeof p256dh !== 'string' ||
      typeof auth !== 'string'
    ) {
      await cache.delete(PUSH_PENDING_URL)
      return false
    }
    await savePushSubscription({
      endpoint,
      keys: { p256dh, auth },
      user_agent:
        typeof navigator !== 'undefined'
          ? navigator.userAgent.slice(0, 255)
          : undefined,
    })
    await cache.delete(PUSH_PENDING_URL)
    return true
  } catch {
    // Keep the pending entry for a later signed-in retry.
    return false
  }
}

/** Re-upload pending changes when the service worker announces one. */
export function watchPushSubscriptionChanges(): () => void {
  if (
    typeof navigator === 'undefined' ||
    !('serviceWorker' in navigator) ||
    typeof navigator.serviceWorker.addEventListener !== 'function'
  ) {
    return () => undefined
  }
  const container = navigator.serviceWorker
  const onChange = (event: MessageEvent) => {
    if (
      (event.data as { type?: unknown } | null)?.type ===
      'odojournal:push-subscription-changed'
    ) {
      void syncPendingPushSubscription()
    }
  }
  container.addEventListener('message', onChange)
  return () => container.removeEventListener('message', onChange)
}
