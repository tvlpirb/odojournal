import { requestPersistentStorage, type StoragePersistence } from './storage'

export type AppPermissionResult = {
  persistentStorage: StoragePersistence
}

/**
 * Request the browser permissions OdoJournal currently needs.
 *
 * Persistent storage is part of the shared Settings/onboarding Fix action.
 * Notification permission is requested separately when the user explicitly
 * enables push or local device alerts, because it must follow a user gesture
 * and a clear choice. Camera, microphone, and location are still deliberately
 * unused.
 */
export async function requestAppPermissions(): Promise<AppPermissionResult> {
  return {
    persistentStorage: await requestPersistentStorage(),
  }
}

/** Ask for notification permission from the push-enable action. */
export async function requestNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported'
  }
  return Notification.requestPermission()
}
