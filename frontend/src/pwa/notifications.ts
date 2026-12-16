/** Browser Web Push helpers. API calls live in src/api/notifications.ts. */

import { requestNotificationPermission } from './permissions'

export type PushSupport =
  | 'unsupported'
  | 'denied'
  | 'default'
  | 'granted'

export function pushSupport(): PushSupport {
  if (
    typeof window === 'undefined' ||
    !('Notification' in window) ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window)
  ) {
    return 'unsupported'
  }
  return Notification.permission
}

/** Convert the URL-safe VAPID public key to the bytes PushManager expects. */
export function urlBase64ToUint8Array(value: string): Uint8Array {
  const padding = '='.repeat((4 - (value.length % 4)) % 4)
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = window.atob(base64)
  return Uint8Array.from(raw, (character) => character.charCodeAt(0))
}

export async function currentPushSubscription(): Promise<PushSubscription | null> {
  if (pushSupport() === 'unsupported') {
    return null
  }
  const registration = await navigator.serviceWorker.getRegistration()
  return (await registration?.pushManager.getSubscription()) ?? null
}

async function rememberPushServerKey(key: Uint8Array): Promise<void> {
  if (typeof caches === 'undefined') {
    return
  }
  try {
    const cache = await caches.open('odojournal-push')
    await cache.put(
      '/push-server-key',
      new Response(key as unknown as BodyInit),
    )
  } catch {
    // The old subscription options still carry the key when available.
  }
}

export async function subscribeToPush(
  vapidPublicKey: string,
): Promise<PushSubscription> {
  if (!vapidPublicKey) {
    throw new Error('Push is not configured on this server.')
  }
  const permission = await requestNotificationPermission()
  if (permission !== 'granted') {
    throw new Error('Notification permission was not granted.')
  }
  const registration = await navigator.serviceWorker.ready
  const existing = await registration.pushManager.getSubscription()
  if (existing) {
    return existing
  }
  const applicationServerKey = urlBase64ToUint8Array(vapidPublicKey)
  await rememberPushServerKey(applicationServerKey)
  return registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: applicationServerKey as unknown as BufferSource,
  })
}

export async function unsubscribeFromPush(): Promise<string | null> {
  const subscription = await currentPushSubscription()
  if (!subscription) {
    return null
  }
  const endpoint = subscription.endpoint
  await subscription.unsubscribe()
  return endpoint
}
