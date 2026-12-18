const CHANNEL_NAME = 'odojournal-local-writes'
const STORAGE_PREFIX = 'odojournal.localWrite.'

let publisher: BroadcastChannel | null = null

function broadcastChannelAvailable(): boolean {
  return typeof BroadcastChannel !== 'undefined'
}

/**
 * Tell other open tabs that this workspace changed. BroadcastChannel is
 * preferred; older browsers get a localStorage storage event instead.
 */
export function publishLocalWriteSignal(): void {
  try {
    if (broadcastChannelAvailable()) {
      if (!publisher) {
        publisher = new BroadcastChannel(CHANNEL_NAME)
      }
      publisher.postMessage({ type: 'local-write' })
      return
    }
    if (typeof localStorage !== 'undefined') {
      const key = `${STORAGE_PREFIX}${Date.now()}.${Math.random()}`
      localStorage.setItem(key, '1')
      localStorage.removeItem(key)
    }
  } catch {
    // Cross-tab refresh is best-effort and must never block a write.
  }
}

/** Notify each time another tab reports a local workspace write. */
export function subscribeToLocalWriteSignals(listener: () => void): () => void {
  let channel: BroadcastChannel | null = null
  if (broadcastChannelAvailable()) {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME)
      channel.addEventListener('message', () => listener())
    } catch {
      channel = null
    }
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key?.startsWith(STORAGE_PREFIX)) {
      listener()
    }
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', onStorage)
  }
  return () => {
    channel?.removeEventListener('message', listener)
    channel?.close()
    if (typeof window !== 'undefined') {
      window.removeEventListener('storage', onStorage)
    }
  }
}

/** Test helper: release the cached publisher channel between cases. */
export function resetLocalWriteSignalForTests(): void {
  publisher?.close()
  publisher = null
}
