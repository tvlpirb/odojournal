import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { setCurrentUserId } from '../src/auth/session'
import { retryFailedOperations } from '../src/data/repository'
import {
  accountDatabaseName,
  deleteAllLocalDatabases,
  openLocalDatabase,
} from '../src/local/db'
import {
  resetSyncReadyCache,
  SYNC_READY_KEY,
  writeSyncMeta,
} from '../src/local/sync-meta'
import type { LocalVehicle } from '../src/local/types'
import { clearWorkspaceMode, saveWorkspaceMode } from '../src/local/workspace'
import {
  enqueueOp,
  listOutbox,
  setOutboxStatus,
} from '../src/offline/queue'

const USER_ID = 'user-retry'
const DB_NAME = accountDatabaseName(USER_ID)
const VEHICLE_ID = '11111111-1111-1111-1111-111111111111'
const REMINDER_ID = '22222222-2222-2222-2222-222222222222'
const NOW = '2026-12-11T09:00:00Z'

function vehicle(): LocalVehicle {
  return {
    id: VEHICLE_ID,
    name: 'Re-imported car',
    make: 'Honda',
    model: 'Civic',
    year: 2020,
    license_plate: null,
    starting_odometer_km: 1000,
    notes: null,
    archived_at: null,
    created_at: NOW,
    updated_at: NOW,
    server_revision: 0,
    sync_state: 'pending',
  }
}

async function failedReminder(): Promise<void> {
  await enqueueOp(
    {
      id: 'op-reminder',
      kind: 'create-reminder',
      vehicleId: VEHICLE_ID,
      body: {
        id: REMINDER_ID,
        service_type: 'oil_change',
        interval_days: 365,
        interval_km: null,
        due_on: null,
        baseline_at: '2026-01-01',
        baseline_odometer_km: 1000,
      },
    },
    { databaseName: DB_NAME },
  )
  await setOutboxStatus(
    'op-reminder',
    'failed',
    { attempts: 1, last_error: 'access_revoked' },
    DB_NAME,
  )
}

beforeEach(async () => {
  await deleteAllLocalDatabases()
  resetSyncReadyCache()
  localStorage.clear()
  sessionStorage.clear()
  saveWorkspaceMode('account')
  setCurrentUserId(USER_ID)
  await writeSyncMeta(SYNC_READY_KEY, true, DB_NAME)
  const db = await openLocalDatabase(DB_NAME)
  await db.put('vehicles', vehicle())
})

afterEach(async () => {
  clearWorkspaceMode()
  setCurrentUserId(null)
  resetSyncReadyCache()
  localStorage.clear()
  sessionStorage.clear()
  await deleteAllLocalDatabases()
})

describe('retryFailedOperations', () => {
  it('re-queues a missing parent vehicle before retrying a blocked child', async () => {
    await failedReminder()

    await retryFailedOperations()

    const outbox = await listOutbox(DB_NAME)
    expect(
      outbox.filter(
        (record) =>
          record.entity === 'vehicle' &&
          record.action === 'create' &&
          record.entity_id === VEHICLE_ID &&
          record.status === 'pending',
      ),
    ).toHaveLength(1)
    expect(
      outbox.find((record) => record.id === 'op-reminder')?.status,
    ).toBe('pending')
  })

  it('repairs imported vehicle fields before retrying its blocked children', async () => {
    const db = await openLocalDatabase(DB_NAME)
    const raw = vehicle()
    await db.put('vehicles', {
      ...raw,
      name: '',
      make: '',
      model: '',
      year: 0,
    })
    await failedReminder()

    await retryFailedOperations()

    const repaired = await db.get('vehicles', VEHICLE_ID)
    expect(repaired).toMatchObject({
      name: 'Imported vehicle',
      make: 'Unknown',
      model: 'Unknown',
      year: new Date().getFullYear(),
    })
    const outbox = await listOutbox(DB_NAME)
    const create = outbox.find(
      (record) =>
        record.entity === 'vehicle' && record.action === 'create',
    )
    expect(create?.op.kind).toBe('create-vehicle')
    if (create?.op.kind === 'create-vehicle') {
      expect(create.op.body).toMatchObject({
        name: 'Imported vehicle',
        make: 'Unknown',
        model: 'Unknown',
        year: new Date().getFullYear(),
      })
    }
    expect(
      outbox.find((record) => record.id === 'op-reminder')?.status,
    ).toBe('pending')
  })

  it('does not duplicate an existing vehicle create', async () => {
    await enqueueOp(
      {
        id: 'op-vehicle',
        kind: 'create-vehicle',
        body: {
          id: VEHICLE_ID,
          name: 'Re-imported car',
          make: 'Honda',
          model: 'Civic',
          year: 2020,
          license_plate: null,
          starting_odometer_km: 1000,
          notes: null,
        },
      },
      { databaseName: DB_NAME },
    )
    await failedReminder()

    await retryFailedOperations()

    const outbox = await listOutbox(DB_NAME)
    expect(
      outbox.filter(
        (record) =>
          record.entity === 'vehicle' &&
          record.action === 'create' &&
          record.entity_id === VEHICLE_ID,
      ),
    ).toHaveLength(1)
  })
})
