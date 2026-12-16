import { useEffect } from 'react'

import {
  syncPendingPushSubscription,
  watchPushSubscriptionChanges,
} from '../pwa/push-subscription'

/** Upload subscription refreshes produced by the service worker. */
export function PushSubscriptionSync() {
  useEffect(() => {
    void syncPendingPushSubscription()
    return watchPushSubscriptionChanges()
  }, [])
  return null
}
