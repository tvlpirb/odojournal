import { useEffect } from 'react'

import { subscribeToLocalWriteSignals } from '../local/write-signal'
import { queryClient } from '../query-client'

/**
 * Refresh this tab when another tab writes local records. Existing listeners
 * can keep using `odojournal:local-write`; React Query re-reads local stores.
 */
export function LocalWriteSync() {
  useEffect(
    () =>
      subscribeToLocalWriteSignals(() => {
        window.dispatchEvent(new Event('odojournal:local-write'))
        void queryClient.invalidateQueries()
      }),
    [],
  )
  return null
}
