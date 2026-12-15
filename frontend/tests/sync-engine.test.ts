import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '../src/api/client'
import type {
  PullParams,
  PushOperation,
  SyncPullResponse,
  SyncPushResponse,
} from '../src/api/sync'
import { setCurrentUserId } from '../src/auth/session'
import * as repo from '../src/data/repository'
import {
  createSyncEngine,
  type SyncEngine,
  type SyncEngineApi,
} from '../src/data/sync-engine'
import {
  accountDatabaseName,
  deleteAllLocalDatabases,
  openLocalDatabase,
} from '../src/local/db'
import {
  isSyncReady,
  resetSyncReadyCache,
  SYNC_READY_KEY,
  writeSyncMeta,
} from '../src/local/sync-meta'
import type {
  LocalFillUp,
  LocalVehicle,
  OutboxRecord,
} from '../src/local/types'
import {
  clearWorkspaceMode,
  saveWorkspaceMode,
} from '../src/local/workspace'
import { enqueueOp } from '../src/offline/queue'

const USER_ID = 'user-1'
const DB_NAME = accountDatabaseName(USER_ID)
const VEHICLE_ID = '11111111-1111-1111-1111-111111111111'
const FILL_UP_ID = '22222222-2222-2222-2222-222222222222'

function nowISO(): string {
  return new Date().toISOString()
}

function vehiclePayload(
  id: string,
  revision: number,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    name: 'Car',
    make: 'Honda',
    model: 'Civic',
    year: 2020,
    license_plate: null,
    starting_odometer_km: 1000,
    notes: null,
    archived_at: null,
    created_at: nowISO(),
    updated_at: nowISO(),
    server_revision: revision,
    ...overrides,
  }
}

function fillUpPayload(
  id: string,
  revision: number,
  odometerKm: number,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    vehicle_id: VEHICLE_ID,
    filled_at: '2026-12-01T10:00:00',
    odometer_km: odometerKm,
    volume_l: 40,
    price_per_liter: 1.5,
    is_partial: false,
    station: null,
    notes: null,
    created_at: nowISO(),
    updated_at: nowISO(),
    server_revision: revision,
    quarantined_at: null,
    quarantine_reason: null,
    ...overrides,
  }
}

function page(overrides: Partial<SyncPullResponse> = {}): SyncPullResponse {
  return {
    changes: [],
    next_cursor: 0,
    has_more: false,
    access_version: 1,
    scope: [VEHICLE_ID],
    reset_required: false,
    conflicts: [],
    resolved_conflicts: [],
    retention_cutoff: new Date(Date.now() + 86_400_000).toISOString(),
    ...overrides,
  }
}

async function waitUntil(
  check: () => boolean,
  timeoutMs = 2000,
): Promise<void> {
  const started = Date.now()
  while (!check()) {
    if (Date.now() - started > timeoutMs) {
      throw new Error('Timed out waiting for the sync engine')
    }
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

type Scripted = {
  pulls: Array<(params: PullParams) => SyncPullResponse | Promise<SyncPullResponse>>
  push?: (operations: PushOperation[]) => SyncPushResponse | Promise<SyncPushResponse>
}

function scriptedApi(script: Scripted): {
  api: SyncEngineApi
  pullCalls: PullParams[]
  pushCalls: PushOperation[][]
} {
  const pullCalls: PullParams[] = []
  const pushCalls: PushOperation[][] = []
  const api: SyncEngineApi = {
    pull: async (params = {}) => {
      pullCalls.push(params)
      const next = script.pulls.shift()
      if (!next) {
        return page({ next_cursor: params.cursor ?? 0 })
      }
      return next(params)
    },
    push: async (operations) => {
      pushCalls.push(operations)
      if (!script.push) {
        return { results: [] }
      }
      return script.push(operations)
    },
  }
  return { api, pullCalls, pushCalls }
}

function makeEngine(script: Scripted): {
  engine: SyncEngine
  pullCalls: PullParams[]
  pushCalls: PushOperation[][]
} {
  const fake = scriptedApi(script)
  const engine = createSyncEngine({
    userId: USER_ID,
    api: fake.api,
    intervalMs: 60_000,
    debounceMs: 10,
  })
  return { engine, pullCalls: fake.pullCalls, pushCalls: fake.pushCalls }
}

async function putRow(
  store: 'vehicles' | 'fill_ups',
  row: LocalVehicle | LocalFillUp,
): Promise<void> {
  const db = await openLocalDatabase(DB_NAME)
  await db.put(store, row)
}

async function getRow(
  store: 'vehicles' | 'fill_ups',
  id: string,
): Promise<unknown> {
  const db = await openLocalDatabase(DB_NAME)
  return db.get(store, id)
}

async function putLegacyOutbox(
  record: Record<string, unknown>,
): Promise<void> {
  const db = await openLocalDatabase(DB_NAME)
  await db.put('outbox', record as unknown as OutboxRecord)
}

function vehicleRow(id: string, revision?: number): LocalVehicle {
  return {
    ...(vehiclePayload(id, revision ?? 1) as unknown as LocalVehicle),
    sync_state: revision ? 'synced' : 'pending',
  }
}

function fillUpRow(
  id: string,
  odometerKm: number,
  revision?: number,
): LocalFillUp {
  return {
    ...(fillUpPayload(id, revision ?? 1, odometerKm) as unknown as LocalFillUp),
    sync_state: revision ? 'synced' : 'pending',
  }
}

beforeEach(async () => {
  await deleteAllLocalDatabases()
  resetSyncReadyCache()
  saveWorkspaceMode('account')
  setCurrentUserId(USER_ID)
})

afterEach(async () => {
  vi.unstubAllGlobals()
  clearWorkspaceMode()
  setCurrentUserId(null)
  resetSyncReadyCache()
  await deleteAllLocalDatabases()
})

describe('sync engine bootstrap', () => {
  it('pulls, sets sync_ready, and the second sync resumes from the cursor', async () => {
    const { engine, pullCalls } = makeEngine({
      pulls: [
        () =>
          page({
            changes: [
              {
                entity: 'vehicle',
                id: VEHICLE_ID,
                vehicle_id: VEHICLE_ID,
                revision: 5,
                deleted: false,
                payload: vehiclePayload(VEHICLE_ID, 5),
              },
            ],
            next_cursor: 5,
            access_version: 3,
          }),
        () => page({ next_cursor: 5, access_version: 3 }),
      ],
    })

    await engine.syncNow()
    expect(pullCalls[0]).toMatchObject({ cursor: 0, accessVersion: null })
    expect(await getRow('vehicles', VEHICLE_ID)).toMatchObject({
      id: VEHICLE_ID,
      server_revision: 5,
      sync_state: 'synced',
    })
    expect(await isSyncReady(DB_NAME)).toBe(true)

    await engine.syncNow()
    expect(pullCalls[1]).toMatchObject({ cursor: 5, accessVersion: 3 })

    // Account reads now come from IndexedDB; the REST API is untouched.
    const fetchMock = vi.fn(() => Promise.reject(new Error('network should not be used')))
    vi.stubGlobal('fetch', fetchMock)
    const vehicles = await repo.listVehicles('all')
    expect(vehicles.map((vehicle) => vehicle.id)).toEqual([VEHICLE_ID])
    expect(fetchMock).not.toHaveBeenCalled()
    engine.stop()
  })

  it('applies child tombstones', async () => {
    const { engine } = makeEngine({
      pulls: [
        () =>
          page({
            changes: [
              {
                entity: 'vehicle',
                id: VEHICLE_ID,
                vehicle_id: VEHICLE_ID,
                revision: 1,
                deleted: false,
                payload: vehiclePayload(VEHICLE_ID, 1),
              },
              {
                entity: 'fill_up',
                id: FILL_UP_ID,
                vehicle_id: VEHICLE_ID,
                revision: 2,
                deleted: false,
                payload: fillUpPayload(FILL_UP_ID, 2, 1200),
              },
            ],
            next_cursor: 2,
          }),
        () =>
          page({
            changes: [
              {
                entity: 'fill_up',
                id: FILL_UP_ID,
                vehicle_id: VEHICLE_ID,
                revision: 3,
                deleted: true,
                payload: null,
              },
            ],
            next_cursor: 3,
          }),
      ],
    })

    await engine.syncNow()
    expect(await getRow('fill_ups', FILL_UP_ID)).toBeDefined()

    await engine.syncNow()
    expect(await getRow('fill_ups', FILL_UP_ID)).toBeUndefined()
    engine.stop()
  })

  it('does not overwrite a record with a pending local edit', async () => {
    await putRow('vehicles', vehicleRow(VEHICLE_ID, 1))
    await putRow('fill_ups', fillUpRow(FILL_UP_ID, 1250, 2))
    await enqueueOp(
      {
        id: 'op-edit',
        kind: 'update-fill-up',
        vehicleId: VEHICLE_ID,
        fillUpId: FILL_UP_ID,
        body: { odometer_km: 1250 },
      },
      { baseRevision: 2 },
    )

    const { engine, pushCalls } = makeEngine({
      pulls: [
        () =>
          page({
            changes: [
              {
                entity: 'vehicle',
                id: VEHICLE_ID,
                vehicle_id: VEHICLE_ID,
                revision: 1,
                deleted: false,
                payload: vehiclePayload(VEHICLE_ID, 1),
              },
              {
                entity: 'fill_up',
                id: FILL_UP_ID,
                vehicle_id: VEHICLE_ID,
                revision: 4,
                deleted: false,
                payload: fillUpPayload(FILL_UP_ID, 4, 1400),
              },
            ],
            next_cursor: 4,
          }),
      ],
      push: (operations) => ({
        results: operations.map((operation) => ({
          operation_id: operation.operation_id,
          entity: operation.entity,
          entity_id: operation.entity_id,
          status: 'conflict',
          code: null,
          message: null,
          record: null,
          revision: 4,
          conflict: {
            id: 'conflict-1',
            entity: 'fill_up',
            entity_id: FILL_UP_ID,
            vehicle_id: VEHICLE_ID,
            action: 'update',
            base_revision: 2,
            server_revision: 4,
            server_deleted: false,
            incoming_deleted: false,
            server_payload: fillUpPayload(FILL_UP_ID, 4, 1400),
            incoming_payload: fillUpPayload(FILL_UP_ID, 2, 1250),
            status: 'open',
            resolution: null,
            resolved_at: null,
            created_at: nowISO(),
          },
        })),
      }),
    })

    await engine.syncNow()
    expect(pushCalls).toHaveLength(1)
    expect(pushCalls[0][0].payload).toMatchObject({ odometer_km: 1250 })

    const row = (await getRow('fill_ups', FILL_UP_ID)) as LocalFillUp
    expect(row.odometer_km).toBe(1250)
    expect(row.sync_state).toBe('conflict')

    const db = await openLocalDatabase(DB_NAME)
    expect(await db.get('conflicts', 'conflict-1')).toMatchObject({
      status: 'open',
      server_revision: 4,
    })
    engine.stop()
  })

  it('rebases a newer edit made while the first was in flight', async () => {
    await putRow('vehicles', vehicleRow(VEHICLE_ID, 1))
    await enqueueOp(
      {
        id: 'op-one',
        kind: 'update-vehicle',
        vehicleId: VEHICLE_ID,
        body: { name: 'First' },
      },
      { baseRevision: 1 },
    )

    let releaseFirst: (value: SyncPushResponse) => void = () => {}
    const firstPush = new Promise<SyncPushResponse>((resolve) => {
      releaseFirst = resolve
    })
    let pushStartedResolve: () => void = () => {}
    const pushStarted = new Promise<void>((resolve) => {
      pushStartedResolve = resolve
    })
    let pushIndex = 0

    const { engine, pushCalls } = makeEngine({
      pulls: [
        () => page({ next_cursor: 0 }),
        () => page({ next_cursor: 0 }),
      ],
      push: (operations) => {
        pushIndex += 1
        if (pushIndex === 1) {
          pushStartedResolve()
          return firstPush
        }
        return {
          results: operations.map((operation) => ({
            operation_id: operation.operation_id,
            entity: 'vehicle',
            entity_id: VEHICLE_ID,
            status: 'applied',
            code: null,
            message: null,
            record: vehiclePayload(VEHICLE_ID, 5, { name: 'Second' }),
            revision: 5,
            conflict: null,
          })),
        }
      },
    })

    const run = engine.syncNow()
    await pushStarted
    // The first op is already marked sending, so this is a separate pending
    // op that must be rebased from the first result.
    const localDb = await openLocalDatabase(DB_NAME)
    const localRow = (await localDb.get('vehicles', VEHICLE_ID)) as LocalVehicle
    await localDb.put('vehicles', { ...localRow, name: 'Second' })
    await enqueueOp(
      {
        id: 'op-two',
        kind: 'update-vehicle',
        vehicleId: VEHICLE_ID,
        body: { name: 'Second' },
      },
      { baseRevision: 1 },
    )
    releaseFirst({
      results: [
        {
          operation_id: 'op-one',
          entity: 'vehicle',
          entity_id: VEHICLE_ID,
          status: 'applied',
          code: null,
          message: null,
          record: vehiclePayload(VEHICLE_ID, 4, { name: 'First' }),
          revision: 4,
          conflict: null,
        },
      ],
    })
    await run

    expect(pushCalls).toHaveLength(2)
    expect(pushCalls[1][0]).toMatchObject({
      operation_id: 'op-two',
      base_revision: 4,
      payload: { name: 'Second' },
    })
    const row = (await getRow('vehicles', VEHICLE_ID)) as LocalVehicle
    expect(row.name).toBe('Second')
    expect(row.server_revision).toBe(5)
    engine.stop()
  })
})

describe('sync engine access resets', () => {
  it('prunes out-of-scope records and fails their pending writes', async () => {
    await putRow('vehicles', vehicleRow(VEHICLE_ID, 1))
    await enqueueOp(
      {
        id: 'op-edit',
        kind: 'update-vehicle',
        vehicleId: VEHICLE_ID,
        body: { name: 'Nope' },
      },
      { baseRevision: 1 },
    )

    const { engine, pushCalls } = makeEngine({
      pulls: [
        () =>
          page({
            reset_required: true,
            scope: [],
            access_version: 7,
            next_cursor: 0,
          }),
        () => page({ scope: [], access_version: 7, next_cursor: 0 }),
      ],
    })

    await engine.syncNow()
    expect(await getRow('vehicles', VEHICLE_ID)).toBeUndefined()
    const db = await openLocalDatabase(DB_NAME)
    const records = (await db.getAll('outbox')) as OutboxRecord[]
    expect(records[0]).toMatchObject({
      status: 'failed',
      last_error: 'access_revoked',
    })
    expect(pushCalls).toHaveLength(0)
    engine.stop()
  })
})

describe('sync engine push outcomes', () => {
  it('applies a create, removes the op, and runs a final pull', async () => {
    await putRow('vehicles', vehicleRow(VEHICLE_ID))
    await enqueueOp({
      id: 'op-create',
      kind: 'create-vehicle',
      body: {
        id: VEHICLE_ID,
        name: 'Car',
        make: 'Honda',
        model: 'Civic',
        year: 2020,
        license_plate: null,
        starting_odometer_km: 1000,
        notes: null,
      },
    })

    const { engine, pullCalls, pushCalls } = makeEngine({
      pulls: [() => page({ next_cursor: 0 }), () => page({ next_cursor: 0 })],
      push: (operations) => ({
        results: operations.map((operation) => ({
          operation_id: operation.operation_id,
          entity: 'vehicle',
          entity_id: VEHICLE_ID,
          status: 'applied',
          code: null,
          message: null,
          record: vehiclePayload(VEHICLE_ID, 9),
          revision: 9,
          conflict: null,
        })),
      }),
    })

    await engine.syncNow()
    expect(pushCalls).toHaveLength(1)
    expect(pullCalls.length).toBeGreaterThanOrEqual(2)
    const db = await openLocalDatabase(DB_NAME)
    expect(await db.count('outbox')).toBe(0)
    expect(await getRow('vehicles', VEHICLE_ID)).toMatchObject({
      server_revision: 9,
      sync_state: 'synced',
    })
    engine.stop()
  })

  it('marks a rejected operation failed and keeps it for review', async () => {
    await putRow('vehicles', vehicleRow(VEHICLE_ID, 1))
    await enqueueOp(
      {
        id: 'op-edit',
        kind: 'update-vehicle',
        vehicleId: VEHICLE_ID,
        body: { name: 'Nope' },
      },
      { baseRevision: 1 },
    )

    const { engine } = makeEngine({
      pulls: [() => page({ next_cursor: 0 })],
      push: (operations) => ({
        results: operations.map((operation) => ({
          operation_id: operation.operation_id,
          entity: 'vehicle',
          entity_id: VEHICLE_ID,
          status: 'rejected',
          code: 'access_revoked',
          message: 'No access',
          record: null,
          revision: null,
          conflict: null,
        })),
      }),
    })

    await engine.syncNow()
    const db = await openLocalDatabase(DB_NAME)
    const records = (await db.getAll('outbox')) as OutboxRecord[]
    expect(records[0]).toMatchObject({
      status: 'failed',
      last_error: 'access_revoked',
      attempts: 1,
    })
    engine.stop()
  })
})

describe('sync engine parent-child ordering', () => {
  it('sends a vehicle create before its child creates', async () => {
    await putRow('vehicles', vehicleRow(VEHICLE_ID))
    await putRow('fill_ups', fillUpRow(FILL_UP_ID, 1200))
    await enqueueOp({
      id: 'op-vehicle',
      kind: 'create-vehicle',
      body: {
        id: VEHICLE_ID,
        name: 'Car',
        make: 'Honda',
        model: 'Civic',
        year: 2020,
        license_plate: null,
        starting_odometer_km: 1000,
        notes: null,
      },
    })
    await enqueueOp({
      id: 'op-fill-up',
      kind: 'create-fill-up',
      vehicleId: VEHICLE_ID,
      body: {
        id: FILL_UP_ID,
        filled_at: '2026-12-01T10:00:00',
        odometer_km: 1200,
        volume_l: 40,
        price_per_liter: 1.5,
        is_partial: false,
        station: null,
        notes: null,
      },
    })

    const { engine, pushCalls } = makeEngine({
      pulls: [() => page({ next_cursor: 0 })],
      push: (operations) => ({
        results: operations.map((operation) => ({
          operation_id: operation.operation_id,
          entity: operation.entity,
          entity_id: operation.entity_id,
          status: 'applied' as const,
          code: null,
          message: null,
          record:
            operation.entity === 'vehicle'
              ? vehiclePayload(VEHICLE_ID, 9)
              : {
                  ...fillUpPayload(FILL_UP_ID, 10, 1200),
                  ...operation.payload,
                },
          revision: operation.entity === 'vehicle' ? 9 : 10,
          conflict: null,
        })),
      }),
    })

    await engine.syncNow()

    expect(
      pushCalls.map((batch) => batch.map((operation) => operation.entity)),
    ).toEqual([['vehicle'], ['fill_up']])
    const db = await openLocalDatabase(DB_NAME)
    expect(await db.count('outbox')).toBe(0)
    engine.stop()
  })

  it('keeps child creates pending when the vehicle create is rejected', async () => {
    await putRow('vehicles', vehicleRow(VEHICLE_ID))
    await putRow('fill_ups', fillUpRow(FILL_UP_ID, 1200))
    await enqueueOp({
      id: 'op-vehicle',
      kind: 'create-vehicle',
      body: {
        id: VEHICLE_ID,
        name: 'Car',
        make: 'Honda',
        model: 'Civic',
        year: 2020,
        license_plate: null,
        starting_odometer_km: 1000,
        notes: null,
      },
    })
    await enqueueOp({
      id: 'op-fill-up',
      kind: 'create-fill-up',
      vehicleId: VEHICLE_ID,
      body: {
        id: FILL_UP_ID,
        filled_at: '2026-12-01T10:00:00',
        odometer_km: 1200,
        volume_l: 40,
        price_per_liter: 1.5,
        is_partial: false,
        station: null,
        notes: null,
      },
    })

    const { engine, pushCalls } = makeEngine({
      pulls: [() => page({ next_cursor: 0 })],
      push: (operations) => ({
        results: operations.map((operation) => ({
          operation_id: operation.operation_id,
          entity: operation.entity,
          entity_id: operation.entity_id,
          status: 'rejected' as const,
          code: 'validation_failed',
          message: 'Invalid vehicle',
          record: null,
          revision: null,
          conflict: null,
        })),
      }),
    })

    await engine.syncNow()

    expect(pushCalls).toHaveLength(1)
    expect(pushCalls[0]).toHaveLength(1)
    const db = await openLocalDatabase(DB_NAME)
    const outbox = (await db.getAll('outbox')) as OutboxRecord[]
    expect(
      outbox.find((record) => record.id === 'op-vehicle'),
    ).toMatchObject({ status: 'failed', last_error: 'validation_failed' })
    expect(
      outbox.find((record) => record.id === 'op-fill-up'),
    ).toMatchObject({ status: 'pending' })
    engine.stop()
  })
})

describe('sync engine legacy outbox migration', () => {
  it('rebases phase-2 updates from the pulled revision', async () => {
    await putRow('vehicles', vehicleRow(VEHICLE_ID, 7))
    await putLegacyOutbox({
      id: 'legacy-op',
      op: {
        id: 'legacy-op',
        kind: 'update-vehicle',
        vehicleId: VEHICLE_ID,
        body: { name: 'From phase 2' },
      },
      created_at: nowISO(),
      syncable: true,
    })

    const { engine, pushCalls } = makeEngine({
      pulls: [
        () =>
          page({
            changes: [
              {
                entity: 'vehicle',
                id: VEHICLE_ID,
                vehicle_id: VEHICLE_ID,
                revision: 7,
                deleted: false,
                payload: vehiclePayload(VEHICLE_ID, 7),
              },
            ],
            next_cursor: 7,
          }),
      ],
      push: (operations) => ({
        results: operations.map((operation) => ({
          operation_id: operation.operation_id,
          entity: 'vehicle',
          entity_id: VEHICLE_ID,
          status: 'applied',
          code: null,
          message: null,
          record: vehiclePayload(VEHICLE_ID, 8, { name: 'From phase 2' }),
          revision: 8,
          conflict: null,
        })),
      }),
    })

    await engine.syncNow()
    expect(pushCalls).toHaveLength(1)
    expect(pushCalls[0][0]).toMatchObject({
      entity: 'vehicle',
      action: 'update',
      base_revision: 7,
      payload: { name: 'Car' },
    })
    engine.stop()
  })
})

describe('sync engine guards', () => {
  it('is a hard no-op in local mode', async () => {
    const { engine, pullCalls } = makeEngine({ pulls: [] })
    const localEngine = createSyncEngine({
      userId: USER_ID,
      api: {
        pull: async () => page(),
        push: async () => ({ results: [] }),
      },
      localMode: () => true,
    })
    const result = await localEngine.syncNow()
    expect(result.handled).toBe(false)
    await engine.syncNow()
    expect(pullCalls).toHaveLength(1)
    engine.stop()
    localEngine.stop()
  })

  it('is single-flight', async () => {
    let release: (value: SyncPullResponse) => void = () => {}
    const pending = new Promise<SyncPullResponse>((resolve) => {
      release = resolve
    })
    let startedResolve: () => void = () => {}
    const started = new Promise<void>((resolve) => {
      startedResolve = resolve
    })
    const { engine, pullCalls } = makeEngine({
      pulls: [
        () => {
          startedResolve()
          return pending
        },
      ],
    })
    const first = engine.syncNow()
    const second = engine.syncNow()
    await started
    expect(pullCalls).toHaveLength(1)
    release(page({ next_cursor: 0 }))
    const [a, b] = await Promise.all([first, second])
    expect(a.handled).toBe(true)
    expect(b.handled).toBe(true)
    expect(pullCalls).toHaveLength(1)
    engine.stop()
  })

  it('stops after a 401 and does not call the API again', async () => {
    const { engine, pullCalls } = makeEngine({
      pulls: [
        () => {
          throw new ApiError(401, 'Unauthorized')
        },
      ],
    })
    await engine.syncNow()
    expect(engine.getStatus().lastError).toContain('Unauthorized')
    await engine.syncNow()
    expect(pullCalls).toHaveLength(1)
  })

  it('backs off after a network failure', async () => {
    const { engine, pullCalls } = makeEngine({
      pulls: [
        () => {
          throw new ApiError(0, 'Offline')
        },
      ],
    })
    await engine.syncNow('startup')
    await engine.syncNow('interval')
    expect(pullCalls).toHaveLength(1)
    engine.stop()
  })

  it('cancels a pull that finishes after stop, without writing', async () => {
    let release: (value: SyncPullResponse) => void = () => {}
    const pending = new Promise<SyncPullResponse>((resolve) => {
      release = resolve
    })
    const { engine } = makeEngine({ pulls: [() => pending] })
    const run = engine.syncNow()
    engine.stop()
    release(
      page({
        changes: [
          {
            entity: 'vehicle',
            id: VEHICLE_ID,
            vehicle_id: VEHICLE_ID,
            revision: 5,
            deleted: false,
            payload: vehiclePayload(VEHICLE_ID, 5),
          },
        ],
        next_cursor: 5,
      }),
    )
    await run
    expect(await getRow('vehicles', VEHICLE_ID)).toBeUndefined()
    const db = await openLocalDatabase(DB_NAME)
    expect(await db.get('meta', SYNC_READY_KEY)).toBeUndefined()
  })
})

describe('sync engine triggers', () => {
  it('does not sync on focus when the outbox is empty', async () => {
    const { engine, pullCalls, pushCalls } = makeEngine({
      pulls: [() => page({ next_cursor: 0 })],
    })
    try {
      engine.start()
      await waitUntil(() => engine.getStatus().ready)
      const pullsAfterStartup = pullCalls.length

      window.dispatchEvent(new Event('focus'))
      await new Promise((resolve) => setTimeout(resolve, 60))

      expect(pullCalls).toHaveLength(pullsAfterStartup)
      expect(pushCalls).toHaveLength(0)
    } finally {
      engine.stop()
    }
  })

  it('resumes a queued push on focus', async () => {
    await putRow('vehicles', vehicleRow(VEHICLE_ID, 1))
    const { engine, pullCalls, pushCalls } = makeEngine({
      pulls: [() => page({ next_cursor: 0 }), () => page({ next_cursor: 0 })],
      push: (operations) => ({
        results: operations.map((operation) => ({
          operation_id: operation.operation_id,
          entity: 'vehicle',
          entity_id: VEHICLE_ID,
          status: 'applied',
          code: null,
          message: null,
          record: vehiclePayload(VEHICLE_ID, 2),
          revision: 2,
          conflict: null,
        })),
      }),
    })
    try {
      engine.start()
      await waitUntil(() => engine.getStatus().ready)
      expect(pushCalls).toHaveLength(0)

      await enqueueOp(
        {
          id: 'op-focus',
          kind: 'update-vehicle',
          vehicleId: VEHICLE_ID,
          body: { name: 'Renamed' },
        },
        { baseRevision: 1 },
      )
      window.dispatchEvent(new Event('focus'))

      await waitUntil(() => pushCalls.length > 0)
      expect(pullCalls.length).toBeGreaterThan(1)
    } finally {
      engine.stop()
    }
  })
})

describe('quarantine-aware local reads', () => {
  it('excludes quarantined fill-ups unless asked', async () => {
    const db = await openLocalDatabase(DB_NAME)
    await db.put('vehicles', vehicleRow(VEHICLE_ID, 1))
    await db.put('fill_ups', {
      ...fillUpRow(FILL_UP_ID, 1200, 2),
      quarantined_at: nowISO(),
      quarantine_reason: 'Out of order',
      sync_state: 'quarantined',
    })
    await writeSyncMeta(SYNC_READY_KEY, true, DB_NAME)

    const active = await repo.listFillUps(VEHICLE_ID)
    expect(active).toEqual([])
    const all = await repo.listFillUps(VEHICLE_ID, {
      includeQuarantined: true,
    })
    expect(all.map((fillUp) => fillUp.id)).toEqual([FILL_UP_ID])
  })

  it('blocks edits to a conflicted record', async () => {
    const db = await openLocalDatabase(DB_NAME)
    await db.put('vehicles', {
      ...vehicleRow(VEHICLE_ID, 1),
      sync_state: 'conflict',
    })
    await writeSyncMeta(SYNC_READY_KEY, true, DB_NAME)

    await expect(
      repo.updateVehicle(VEHICLE_ID, { name: 'Blocked' }),
    ).rejects.toMatchObject({ status: 409 })
  })
})

describe('sync engine ordering and protection', () => {
  it('sends an archive before its queued delete and rebases the delete', async () => {
    await putRow('vehicles', vehicleRow(VEHICLE_ID, 1))
    await enqueueOp(
      { id: 'op-archive', kind: 'archive-vehicle', vehicleId: VEHICLE_ID },
      { baseRevision: 1, snapshot: vehicleRow(VEHICLE_ID, 1) },
    )
    await enqueueOp(
      { id: 'op-delete', kind: 'delete-vehicle', vehicleId: VEHICLE_ID },
      { baseRevision: 1 },
    )

    const { engine, pushCalls } = makeEngine({
      pulls: [() => page({ next_cursor: 0 }), () => page({ next_cursor: 0 })],
      push: (operations) => ({
        results: operations.map((operation, index) => ({
          operation_id: operation.operation_id,
          entity: operation.entity,
          entity_id: operation.entity_id,
          status: 'applied' as const,
          code: null,
          message: null,
          record:
            operation.action === 'archive'
              ? vehiclePayload(VEHICLE_ID, 2, { archived_at: nowISO() })
              : null,
          revision: 2 + index,
          conflict: null,
        })),
      }),
    })

    await engine.syncNow()

    expect(pushCalls.map((call) => call.map((op) => op.action))).toEqual([
      ['archive'],
      ['delete'],
    ])
    expect(pushCalls[1]?.[0]?.base_revision).toBe(2)
    expect(await getRow('vehicles', VEHICLE_ID)).toBeUndefined()
    const db = await openLocalDatabase(DB_NAME)
    expect(await db.getAll('outbox')).toEqual([])
    engine.stop()
  })

  it('keeps a legacy delete even when its local row is already gone', async () => {
    await putLegacyOutbox({
      id: 'legacy-delete',
      entity: 'vehicle',
      entity_id: VEHICLE_ID,
      vehicle_id: VEHICLE_ID,
      action: 'delete',
      base_revision: 1,
      syncable: true,
      status: 'pending',
      attempts: 0,
      last_error: null,
      created_at: nowISO(),
    })

    const { engine, pushCalls } = makeEngine({
      pulls: [() => page({ next_cursor: 0 })],
      push: (operations) => ({
        results: operations.map((operation) => ({
          operation_id: operation.operation_id,
          entity: operation.entity,
          entity_id: operation.entity_id,
          status: 'applied' as const,
          code: null,
          message: null,
          record: null,
          revision: 2,
          conflict: null,
        })),
      }),
    })

    await engine.syncNow()

    expect(pushCalls.flat().map((op) => op.action)).toContain('delete')
    const db = await openLocalDatabase(DB_NAME)
    expect(await db.getAll('outbox')).toEqual([])
    engine.stop()
  })

  it('does not overwrite a conflicted row on a later pull', async () => {
    await putRow('vehicles', {
      ...vehicleRow(VEHICLE_ID, 2),
      name: 'Device version',
      sync_state: 'conflict',
    })

    const { engine } = makeEngine({
      pulls: [
        () =>
          page({
            changes: [
              {
                entity: 'vehicle',
                id: VEHICLE_ID,
                vehicle_id: VEHICLE_ID,
                revision: 3,
                deleted: false,
                payload: vehiclePayload(VEHICLE_ID, 3, {
                  name: 'Server version',
                }),
              },
            ],
            conflicts: [
              {
                id: 'conflict-open',
                entity: 'vehicle',
                entity_id: VEHICLE_ID,
                vehicle_id: VEHICLE_ID,
                action: 'update',
                base_revision: 2,
                server_revision: 3,
                server_deleted: false,
                incoming_deleted: false,
                server_payload: vehiclePayload(VEHICLE_ID, 3, {
                  name: 'Server version',
                }),
                incoming_payload: vehiclePayload(VEHICLE_ID, 2, {
                  name: 'Device version',
                }),
                status: 'open',
                resolution: null,
                resolved_at: null,
                created_at: nowISO(),
              },
            ],
            next_cursor: 3,
          }),
      ],
    })

    await engine.syncNow()

    expect(await getRow('vehicles', VEHICLE_ID)).toMatchObject({
      name: 'Device version',
      sync_state: 'conflict',
    })
    engine.stop()
  })
})
