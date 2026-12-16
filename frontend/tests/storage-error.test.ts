import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { errorMessage } from '../src/api/client'
import {
  deleteAllLocalDatabases,
  closeLocalDatabase,
  openLocalDatabase,
} from '../src/local/db'
import { clearWorkspaceMode, saveWorkspaceMode } from '../src/local/workspace'

const originalIndexedDB = globalThis.indexedDB

beforeEach(async () => {
  localStorage.clear()
  await deleteAllLocalDatabases()
  saveWorkspaceMode('local')
})

afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  clearWorkspaceMode()
  localStorage.clear()
  await deleteAllLocalDatabases()
})

describe('local storage errors', () => {
  it('maps quota and blocked-storage failures to actionable messages', () => {
    expect(
      errorMessage(new DOMException('quota', 'QuotaExceededError')),
    ).toMatch(/out of storage for OdoJournal/i)
    expect(
      errorMessage(new DOMException('blocked', 'SecurityError')),
    ).toMatch(/Private browsing or blocked site data/i)
    expect(errorMessage(new Error('plain failure'))).toBe('plain failure')
  })

  it('rejects when IndexedDB is unavailable and retries after it returns', async () => {
    const name = 'odojournal.workspace.test-unavailable'
    vi.stubGlobal('indexedDB', undefined)

    await expect(openLocalDatabase(name)).rejects.toThrow(
      /Private browsing or blocked site data/i,
    )

    vi.stubGlobal('indexedDB', originalIndexedDB)
    const db = await openLocalDatabase(name)
    expect(db.name).toBe(name)
    await closeLocalDatabase(name)
  })

  it('does not cache a failed database open', async () => {
    const name = 'odojournal.workspace.test-open-retry'
    const openSpy = vi
      .spyOn(indexedDB, 'open')
      .mockImplementationOnce(() => {
        throw new DOMException('blocked', 'SecurityError')
      })

    await expect(openLocalDatabase(name)).rejects.toThrow(
      /Private browsing or blocked site data/i,
    )

    const db = await openLocalDatabase(name)
    expect(db.name).toBe(name)
    expect(openSpy).toHaveBeenCalledTimes(2)
    await closeLocalDatabase(name)
  })
})
