import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

vi.mock('../src/api/sync', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api/sync')>()
  return { ...actual, resolveConflict: vi.fn() }
})

import { resolveConflict } from '../src/api/sync'
import { setCurrentUserId } from '../src/auth/session'
import { SyncPage } from '../src/pages/SyncPage'
import {
  accountDatabaseName,
  deleteAllLocalDatabases,
  openLocalDatabase,
} from '../src/local/db'
import {
  deleteSyncMeta,
  resetSyncReadyCache,
  SYNC_READY_KEY,
  SYNC_RETENTION_CUTOFF_KEY,
  writeSyncMeta,
} from '../src/local/sync-meta'
import type { LocalFillUp, LocalVehicle } from '../src/local/types'
import {
  clearWorkspaceMode,
  saveWorkspaceMode,
} from '../src/local/workspace'
import { enqueueOp, setOutboxStatus } from '../src/offline/queue'
import { TestQueryProvider } from './test-utils'
import { UnitsProvider } from '../src/UnitsProvider'

const USER_ID = 'user-1'
const originalUserAgent = navigator.userAgent
const originalTouchPoints = navigator.maxTouchPoints
const DB_NAME = accountDatabaseName(USER_ID)
const VEHICLE_ID = '11111111-1111-1111-1111-111111111111'
const FILL_UP_ID = '22222222-2222-2222-2222-222222222222'

type InitialEntry = string | { pathname: string; state: unknown }

function renderPage(initialEntries: InitialEntry[] = ['/sync']) {
  return render(
    <TestQueryProvider>
      <UnitsProvider>
        <MemoryRouter initialEntries={initialEntries}>
          <Routes>
            <Route path="/sync" element={<SyncPage />} />
            <Route
              path="/sync/conflicts/:conflictId"
              element={<div>Conflict detail screen</div>}
            />
            <Route path="/settings" element={<div>Settings screen</div>} />
          </Routes>
        </MemoryRouter>
      </UnitsProvider>
    </TestQueryProvider>,
  )
}

beforeEach(async () => {
  vi.mocked(resolveConflict).mockReset()
  await deleteAllLocalDatabases()
  resetSyncReadyCache()
  localStorage.clear()
  saveWorkspaceMode('account')
  setCurrentUserId(USER_ID)
  await writeSyncMeta(SYNC_READY_KEY, true, DB_NAME)

  const now = new Date().toISOString()
  const vehicle: LocalVehicle = {
    id: VEHICLE_ID,
    name: 'Review car',
    make: 'Honda',
    model: 'Civic',
    year: 2020,
    license_plate: null,
    starting_odometer_km: 1000,
    notes: null,
    archived_at: null,
    created_at: now,
    updated_at: now,
    server_revision: 2,
    sync_state: 'synced',
  }
  const quarantined: LocalFillUp = {
    id: FILL_UP_ID,
    vehicle_id: VEHICLE_ID,
    filled_at: '2026-12-01T10:00:00',
    odometer_km: 1400,
    volume_l: 40,
    price_per_liter: 1.5,
    is_partial: false,
    station: null,
    notes: null,
    created_at: now,
    updated_at: now,
    server_revision: 3,
    quarantined_at: now,
    quarantine_reason: 'Out of order',
    sync_state: 'quarantined',
  }
  const db = await openLocalDatabase(DB_NAME)
  await db.put('vehicles', vehicle)
  await db.put('fill_ups', quarantined)
  await db.put('conflicts', {
    id: 'conflict-1',
    entity: 'vehicle',
    entity_id: VEHICLE_ID,
    vehicle_id: VEHICLE_ID,
    action: 'update',
    base_revision: 2,
    server_revision: 2,
    server_deleted: false,
    incoming_deleted: false,
    server_payload: {},
    incoming_payload: {},
    status: 'open',
    resolution: null,
    resolved_at: null,
    created_at: now,
  })

  await enqueueOp(
    {
      id: 'op-pending',
      kind: 'update-vehicle',
      vehicleId: VEHICLE_ID,
      body: { name: 'Pending rename' },
    },
    { baseRevision: 2 },
  )
  await enqueueOp(
    {
      id: 'op-failed',
      kind: 'update-fill-up',
      vehicleId: VEHICLE_ID,
      fillUpId: FILL_UP_ID,
      body: { notes: 'Nope' },
    },
    { baseRevision: 3 },
  )
  await setOutboxStatus('op-failed', 'failed', {
    attempts: 1,
    last_error: 'access_revoked',
  })
})

afterEach(async () => {
  cleanup()
  // Connectivity is module-global; restore it for the next test.
  window.dispatchEvent(new Event('online'))
  clearWorkspaceMode()
  setCurrentUserId(null)
  resetSyncReadyCache()
  vi.unstubAllGlobals()
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    value: originalUserAgent,
  })
  Object.defineProperty(navigator, 'maxTouchPoints', {
    configurable: true,
    value: originalTouchPoints,
  })
  localStorage.clear()
  await deleteAllLocalDatabases()
})

describe('SyncPage', () => {
  it('shows status, pending and failed operations', async () => {
    renderPage()

    expect(
      await screen.findByRole('heading', { name: 'Sync & review' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Pending changes')).toBeInTheDocument()
    // The pending operation and the open conflict share the same label.
    expect(screen.getAllByText('Edit Vehicle').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Failed changes')).toBeInTheDocument()
    expect(
      screen.getByText(
        /Edit Fill-up — The vehicle is not available on the server/,
      ),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Retry after the vehicle syncs or access is restored/),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Recently resolved/)).toBeNull()
  })

  it('shows conflict and quarantine counts', async () => {
    renderPage()

    expect(
      await screen.findByText('Conflicts (1)'),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Quarantined fill-ups (1)'),
    ).toBeInTheDocument()
    expect(screen.getByText(/Out of order/)).toBeInTheDocument()
    expect(screen.getAllByText(/Review car/).length).toBeGreaterThan(0)
  })

  it('discards a queued pending operation', async () => {
    renderPage()

    const pending = await screen.findByRole('group', { name: 'Pending changes' })
    fireEvent.click(within(pending).getByRole('button', { name: 'Discard' }))

    await waitFor(() => {
      // Only the quarantined fill-up still offers Discard.
      expect(screen.getAllByRole('button', { name: 'Discard' })).toHaveLength(1)
    })
    const db = await openLocalDatabase(DB_NAME)
    expect(await db.count('outbox')).toBe(1)
  })

  it('dismisses every failed change after confirmation', async () => {
    renderPage()

    const failed = await screen.findByRole('group', { name: 'Failed changes' })
    fireEvent.click(
      within(failed).getByRole('button', { name: 'Dismiss failed changes' }),
    )

    const dialog = await screen.findByRole('dialog')
    expect(
      within(dialog).getByText('Dismiss 1 failed change?'),
    ).toBeInTheDocument()
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'Dismiss changes' }),
    )

    await waitFor(() => {
      expect(screen.queryByText(/Edit Fill-up —/)).not.toBeInTheDocument()
    })
    const db = await openLocalDatabase(DB_NAME)
    // The pending operation remains; only the failed one was dismissed.
    expect(await db.count('outbox')).toBe(1)
  })

  it('links each open conflict to its detail screen', async () => {
    renderPage()

    const link = await screen.findByRole('link', { name: /Edit Vehicle/ })
    expect(link).toHaveAttribute('href', '/sync/conflicts/conflict-1')
    fireEvent.click(link)

    expect(await screen.findByText('Conflict detail screen')).toBeInTheDocument()
  })

  it('filters the queue to conflicts from an import handoff', async () => {
    const now = new Date().toISOString()
    const db = await openLocalDatabase(DB_NAME)
    await db.put('conflicts', {
      id: 'conflict-other',
      entity: 'fill_up',
      entity_id: 'ffffffff-ffff-ffff-ffff-ffffffffffff',
      vehicle_id: VEHICLE_ID,
      action: 'create',
      base_revision: null,
      server_revision: 4,
      server_deleted: false,
      incoming_deleted: false,
      server_payload: null,
      incoming_payload: null,
      status: 'open',
      resolution: null,
      resolved_at: null,
      created_at: now,
    })

    renderPage([
      {
        pathname: '/sync',
        state: {
          conflictFilter: { entityIds: [VEHICLE_ID], label: 'this import' },
        },
      },
    ])

    expect(
      await screen.findByText(
        /Showing 1 of 2 open conflicts from this import/,
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('Select all (1)')).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole('button', { name: 'Show all conflicts' }),
    )

    expect(await screen.findByText('Select all (2)')).toBeInTheDocument()
  })

  it('resolves all conflicts in a vehicle group in bulk', async () => {
    const now = new Date().toISOString()
    const db = await openLocalDatabase(DB_NAME)
    await db.put('conflicts', {
      id: 'conflict-2',
      entity: 'fill_up',
      entity_id: FILL_UP_ID,
      vehicle_id: VEHICLE_ID,
      action: 'create',
      base_revision: null,
      server_revision: 4,
      server_deleted: false,
      incoming_deleted: false,
      server_payload: { filled_at: '2026-12-01T10:00:00', odometer_km: 900 },
      incoming_payload: { filled_at: '2026-12-01T10:00:00', odometer_km: 900 },
      status: 'open',
      resolution: null,
      resolved_at: null,
      created_at: now,
    })

    vi.mocked(resolveConflict).mockImplementation(async (id) => {
      const resolvedAt = new Date().toISOString()
      if (id === 'conflict-2') {
        return {
          conflict: {
            id,
            entity: 'fill_up',
            entity_id: FILL_UP_ID,
            vehicle_id: VEHICLE_ID,
            action: 'create',
            base_revision: null,
            server_revision: 5,
            server_deleted: false,
            incoming_deleted: false,
            server_payload: null,
            incoming_payload: null,
            status: 'resolved',
            resolution: 'server',
            resolved_at: resolvedAt,
            created_at: now,
          },
          record: {
            id: FILL_UP_ID,
            vehicle_id: VEHICLE_ID,
            filled_at: '2026-12-01T10:00:00',
            odometer_km: 1400,
            volume_l: 40,
            price_per_liter: 1.5,
            is_partial: false,
            station: null,
            notes: null,
            created_at: now,
            updated_at: now,
            server_revision: 5,
            quarantined_at: null,
            quarantine_reason: null,
          },
          deleted: false,
          revision: 5,
        }
      }
      return {
        conflict: {
          id,
          entity: 'vehicle',
          entity_id: VEHICLE_ID,
          vehicle_id: VEHICLE_ID,
          action: 'update',
          base_revision: 2,
          server_revision: 3,
          server_deleted: false,
          incoming_deleted: false,
          server_payload: null,
          incoming_payload: null,
          status: 'resolved',
          resolution: 'server',
          resolved_at: resolvedAt,
          created_at: now,
        },
        record: {
          id: VEHICLE_ID,
          name: 'Review car',
          make: 'Honda',
          model: 'Civic',
          year: 2020,
          license_plate: null,
          starting_odometer_km: 1000,
          notes: null,
          archived_at: null,
          created_at: now,
          updated_at: now,
          server_revision: 3,
        },
        deleted: false,
        revision: 3,
      }
    })

    renderPage()

    expect(await screen.findByText('Conflicts (2)')).toBeInTheDocument()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Keep server for all' }),
    )
    const dialog = await screen.findByRole('dialog')
    expect(
      within(dialog).getByText(/Keep the server version for 2 conflicts/),
    ).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Keep server' }))

    await waitFor(() => {
      expect(resolveConflict).toHaveBeenCalledTimes(2)
    })
    expect(
      await screen.findByText('Resolved 2 conflicts.', { exact: false }),
    ).toBeInTheDocument()
    expect(await screen.findByText('Conflicts (0)')).toBeInTheDocument()
  })

  it('shows resolved history inside the retention window only', async () => {
    const now = Date.now()
    const day = 24 * 60 * 60 * 1000
    await writeSyncMeta(
      SYNC_RETENTION_CUTOFF_KEY,
      new Date(now - 5 * day).toISOString(),
      DB_NAME,
    )
    const db = await openLocalDatabase(DB_NAME)
    await db.put('conflicts', {
      id: 'resolved-recent',
      entity: 'fill_up',
      entity_id: FILL_UP_ID,
      vehicle_id: VEHICLE_ID,
      action: 'update',
      base_revision: 3,
      server_revision: 4,
      server_deleted: false,
      incoming_deleted: false,
      server_payload: null,
      incoming_payload: null,
      status: 'resolved',
      resolution: 'local',
      resolved_at: new Date(now - 60 * 60 * 1000).toISOString(),
      created_at: new Date(now).toISOString(),
    })
    await db.put('conflicts', {
      id: 'resolved-expired',
      entity: 'vehicle',
      entity_id: VEHICLE_ID,
      vehicle_id: VEHICLE_ID,
      action: 'update',
      base_revision: 1,
      server_revision: 2,
      server_deleted: false,
      incoming_deleted: false,
      server_payload: null,
      incoming_payload: null,
      status: 'resolved',
      resolution: 'server',
      resolved_at: new Date(now - 10 * day).toISOString(),
      created_at: new Date(now).toISOString(),
    })

    renderPage()

    expect(
      await screen.findByText('Recently resolved (1)'),
    ).toBeInTheDocument()
    expect(screen.getByText(/Kept this device/)).toBeInTheDocument()
    expect(screen.queryByText(/Kept server/)).toBeNull()
    await waitFor(async () => {
      expect(await db.get('conflicts', 'resolved-expired')).toBeUndefined()
    })
  })

  it('links a quarantined fill-up to the normal edit form', async () => {
    renderPage()

    const group = await screen.findByRole('group', {
      name: 'Quarantined fill-ups (1)',
    })
    const correct = within(group).getByRole('link', { name: 'Correct' })
    expect(correct).toHaveAttribute(
      'href',
      `/vehicles/${VEHICLE_ID}/fill-ups/${FILL_UP_ID}/edit?from=sync`,
    )
  })

  it('shows the conflict-first note instead of quarantine actions', async () => {
    const db = await openLocalDatabase(DB_NAME)
    const row = await db.get('fill_ups', FILL_UP_ID)
    await db.put('fill_ups', { ...row!, sync_state: 'conflict' })

    renderPage()

    const group = await screen.findByRole('group', {
      name: 'Quarantined fill-ups (1)',
    })
    expect(
      within(group).getByText(/Resolve this record.s conflict first\./),
    ).toBeInTheDocument()
    expect(within(group).queryByRole('link', { name: 'Correct' })).toBeNull()
    expect(
      within(group).queryByRole('button', { name: 'Discard' }),
    ).toBeNull()
  })

  it('discards a quarantined fill-up locally and queues a delete', async () => {
    renderPage()

    const group = await screen.findByRole('group', {
      name: 'Quarantined fill-ups (1)',
    })
    fireEvent.click(within(group).getByRole('button', { name: 'Discard' }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Discard this fill-up?')).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Discard' }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(
      await screen.findByText('Quarantined fill-ups (0)'),
    ).toBeInTheDocument()

    const db = await openLocalDatabase(DB_NAME)
    expect(await db.get('fill_ups', FILL_UP_ID)).toBeUndefined()
    const deletes = (await db.getAll('outbox')).filter(
      (record) => record.entity === 'fill_up' && record.action === 'delete',
    )
    expect(deletes).toHaveLength(1)
    expect(deletes[0].op.kind).toBe('delete-fill-up')
  })

  it('discards a quarantined fill-up offline after sync is ready', async () => {
    window.dispatchEvent(new Event('offline'))
    renderPage()

    const group = await screen.findByRole('group', {
      name: 'Quarantined fill-ups (1)',
    })
    fireEvent.click(within(group).getByRole('button', { name: 'Discard' }))
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Discard',
      }),
    )

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    const db = await openLocalDatabase(DB_NAME)
    expect(await db.get('fill_ups', FILL_UP_ID)).toBeUndefined()
    expect(
      (await db.getAll('outbox')).filter(
        (record) => record.entity === 'fill_up' && record.action === 'delete',
      ),
    ).toHaveLength(1)
  })

  it('keeps a quarantined row when the bootstrap DELETE fails', async () => {
    await deleteSyncMeta(SYNC_READY_KEY, DB_NAME)
    resetSyncReadyCache()
    const db = await openLocalDatabase(DB_NAME)
    const vehicle = await db.get('vehicles', VEHICLE_ID)
    vi.stubGlobal(
      'fetch',
      vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        if (init?.method === 'DELETE') {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                detail: 'You do not have permission to change this vehicle.',
              }),
              {
                status: 403,
                headers: { 'Content-Type': 'application/json' },
              },
            ),
          )
        }
        return Promise.resolve(
          new Response(JSON.stringify({ items: vehicle ? [vehicle] : [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        )
      }),
    )

    renderPage()

    const group = await screen.findByRole('group', {
      name: 'Quarantined fill-ups (1)',
    })
    fireEvent.click(within(group).getByRole('button', { name: 'Discard' }))
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', {
        name: 'Discard',
      }),
    )

    expect(
      await screen.findByText(
        /You do not have permission to change this vehicle\./,
      ),
    ).toBeInTheDocument()
    await waitFor(async () => {
      expect(await db.get('fill_ups', FILL_UP_ID)).toBeDefined()
    })
  })

  it('shows iOS Home Screen install steps in storage & backup', async () => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
    })
    Object.defineProperty(navigator, 'maxTouchPoints', {
      configurable: true,
      value: 5,
    })
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockReturnValue({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    )

    renderPage()

    expect(
      await screen.findByRole('heading', { name: 'Sync & review' }),
    ).toBeInTheDocument()
    const storage = screen.getByRole('group', { name: 'Storage & backup' })
    expect(storage).toHaveTextContent(/seven days/i)
    expect(storage).toHaveTextContent(/own empty storage/i)
    const steps = within(storage).getByRole('list')
    expect(within(steps).getAllByRole('listitem')).toHaveLength(3)
    expect(steps).toHaveTextContent(/Add to Home Screen/)
  })
})
