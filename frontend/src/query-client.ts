import { QueryClient } from '@tanstack/react-query'
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import { clear, del, get, set } from 'idb-keyval'

import { getCurrentUserId } from './auth/session'

/**
 * TanStack Query is the UI read layer. The IndexedDB entity store is the
 * working source of truth; the persisted query cache is an additional
 * restart-speed cache covering every entity type, not the only local copy.
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Refresh in the background when the app regains focus or reconnects.
      // In local mode the query function reads IndexedDB instead.
      staleTime: 30_000,
      gcTime: 24 * 60 * 60 * 1000,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
      retry: 1,
    },
  },
})

const memoryStorage = {
  getItem: async () => null,
  setItem: async () => {},
  removeItem: async () => {},
}

function makePersister(key: string) {
  const persister = createAsyncStoragePersister({
    key,
    storage:
      typeof indexedDB !== 'undefined'
        ? {
            getItem: (name: string) => get(name),
            setItem: (name: string, value: string) => set(name, value),
            removeItem: (name: string) => del(name),
          }
        : memoryStorage,
  })
  return {
    ...persister,
    async restoreClient() {
      const restored = await persister.restoreClient()
      if (!restored) {
        return restored
      }
      // The IndexedDB entity store is the source of truth; refetch restored
      // queries on mount instead of trusting the snapshot's staleTime. This
      // prevents a reload from showing an outdated snapshot after a write.
      return {
        ...restored,
        clientState: {
          ...restored.clientState,
          queries: restored.clientState.queries.map((query) => ({
            ...query,
            state: { ...query.state, dataUpdatedAt: 0 },
          })),
        },
      }
    },
  }
}

/** Persisted cache keys are scoped per workspace so accounts never mix. */
export function queryCacheKey(userId: string | null): string {
  return `odojournal.queryCache.${userId ?? 'anonymous'}`
}

export const LOCAL_QUERY_CACHE_KEY = 'odojournal.queryCache.local'

const PERSISTED_QUERY_ROOTS = new Set([
  'vehicles',
  'fill-ups',
  'maintenance',
  'reminders',
])

function makePersistOptionsForKey(key: string) {
  return {
    persister: makePersister(key),
    maxAge: Infinity,
    dehydrateOptions: {
      shouldDehydrateQuery: (query: { queryKey: readonly unknown[] }) =>
        PERSISTED_QUERY_ROOTS.has(String(query.queryKey[0])),
    },
  }
}

export function makePersistOptions(userId: string | null) {
  return makePersistOptionsForKey(queryCacheKey(userId))
}

/** The local workspace gets its own cache key, separate from any account. */
export function makeLocalPersistOptions() {
  return makePersistOptionsForKey(LOCAL_QUERY_CACHE_KEY)
}

/** Remove one account's persisted cache (the delete-on-sign-out choice). */
export async function clearPersistedQueryCache(
  userId: string | null,
): Promise<void> {
  try {
    if (typeof indexedDB !== 'undefined') {
      await del(queryCacheKey(userId))
    }
  } catch {
    // A blocked storage API must not block sign-out.
  }
}

/** Remove all locally cached query data (kept for compatibility). */
export async function clearLocalData(): Promise<void> {
  queryClient.clear()
  try {
    if (typeof indexedDB !== 'undefined') {
      await clear()
    }
  } catch {
    // A blocked storage API should not block sign-out.
  }
}

/** Re-exported for callers that only need the current user's key. */
export { getCurrentUserId }
