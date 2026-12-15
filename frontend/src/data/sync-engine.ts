import { ApiError, errorMessage } from '../api/client'
import {
  pullChanges,
  pushOperations,
  type PushOperation,
  type PushResult,
  type SyncPullResponse,
} from '../api/sync'
import { accountDatabaseName, openLocalDatabase } from '../local/db'
import {
  isSyncReady,
  LEGACY_OUTBOX_KEY,
  LAST_SYNC_ERROR_KEY,
  LAST_SYNCED_AT_KEY,
  SYNC_ACCESS_VERSION_KEY,
  SYNC_CURSOR_KEY,
  SYNC_READY_KEY,
  SYNC_RETENTION_CUTOFF_KEY,
  SYNC_SCOPE_KEY,
  resetSyncReadyCache,
  setSyncReadyCache,
  writeSyncMeta,
} from '../local/sync-meta'
import type {
  LocalFillUp,
  LocalMaintenanceRecord,
  LocalReminder,
  LocalVehicle,
  OutboxRecord,
  SyncConflict,
  SyncEntity,
} from '../local/types'
import { isLocalWorkspace } from '../local/workspace'
import { recordServiceTypes } from '../maintenance-types'
import { retryFailedOperationsForVehicles } from './repository'
import {
  describeOp,
  listOutbox,
  mergeDecision,
  notifyQueue,
  resetSendingOps,
  setOutboxStatus,
} from '../offline/queue'
import { queryClient } from '../query-client'
import {
  getSyncStatus,
  updateSyncStatus,
  resetSyncStatus,
  type SyncDisplayState,
  type SyncStatusSnapshot,
} from './sync-status'

const PULL_LIMIT = 200
const PUSH_BATCH = 50
const SYNC_INTERVAL_MS = 15_000
const WRITE_DEBOUNCE_MS = 800
const MAX_BACKOFF_MS = 60_000
const RETENTION_FALLBACK_MS = 30 * 24 * 60 * 60 * 1000

type StoreName = 'vehicles' | 'fill_ups' | 'maintenance' | 'reminders'

const ENTITY_STORE: Record<SyncEntity, StoreName> = {
  vehicle: 'vehicles',
  fill_up: 'fill_ups',
  maintenance: 'maintenance',
  reminder: 'reminders',
}

const ALL_ENTITY_STORES: StoreName[] = [
  'vehicles',
  'fill_ups',
  'maintenance',
  'reminders',
]

type SyncStoreName = StoreName | 'outbox' | 'conflicts' | 'meta'

const SYNC_STORES: SyncStoreName[] = [
  ...ALL_ENTITY_STORES,
  'outbox',
  'conflicts',
  'meta',
]

type LocalRow = LocalVehicle | LocalFillUp | LocalMaintenanceRecord | LocalReminder

type AnyStore = {
  put(value: unknown): Promise<unknown>
  add(value: unknown): Promise<unknown>
  delete(key: string | number): Promise<void>
  clear(): Promise<void>
  get(key: string): Promise<unknown>
  getAll(): Promise<unknown[]>
  getAllKeys(): Promise<string[]>
}

type TransactionLike = { objectStore(name: string): unknown }

function storeOf(transaction: TransactionLike, name: string): AnyStore {
  return transaction.objectStore(name) as unknown as AnyStore
}

function entityKey(entity: SyncEntity, entityId: string): string {
  return `${entity}:${entityId}`
}

/** Metadata for a new record, or derived from a pre-phase-3 op. */
function recordMeta(record: OutboxRecord): {
  entity: SyncEntity
  entity_id: string
  vehicle_id: string | null
  action: OutboxRecord['action']
} {
  if (record.entity && record.action) {
    return record
  }
  return describeOp(record.op)
}

/** A canonical mutable-field snapshot for push, or null when unavailable. */
export function entitySnapshot(
  entity: SyncEntity,
  row: LocalRow,
): Record<string, unknown> | null {
  if (entity === 'vehicle') {
    const vehicle = row as LocalVehicle
    return {
      name: vehicle.name,
      make: vehicle.make,
      model: vehicle.model,
      year: vehicle.year,
      license_plate: vehicle.license_plate,
      starting_odometer_km: vehicle.starting_odometer_km,
      notes: vehicle.notes,
    }
  }
  if (entity === 'fill_up') {
    const fillUp = row as LocalFillUp
    return {
      filled_at: fillUp.filled_at,
      odometer_km: fillUp.odometer_km,
      volume_l: fillUp.volume_l,
      price_per_liter: fillUp.price_per_liter,
      is_partial: fillUp.is_partial,
      station: fillUp.station,
      notes: fillUp.notes,
    }
  }
  if (entity === 'maintenance') {
    const record = row as LocalMaintenanceRecord
    return {
      service_type: record.service_type,
      service_types: recordServiceTypes(record),
      performed_at: record.performed_at,
      odometer_km: record.odometer_km,
      cost: record.cost,
      vendor: record.vendor,
      notes: record.notes,
      items: (record.items ?? []).map((item) => ({
        name: item.name,
        cost: item.cost,
      })),
    }
  }
  const reminder = row as LocalReminder
  return {
    service_type: reminder.service_type,
    interval_days: reminder.interval_days,
    interval_km: reminder.interval_km,
    due_on: reminder.due_on,
    baseline_at: reminder.baseline_at,
    baseline_odometer_km: reminder.baseline_odometer_km,
  }
}

function canonicalRow(
  entity: SyncEntity,
  record: Record<string, unknown>,
): LocalRow {
  const synced = {
    ...record,
    sync_state:
      entity === 'fill_up' && record.quarantined_at ? 'quarantined' : 'synced',
  }
  return synced as unknown as LocalRow
}

function deriveState(snapshot: {
  syncing: boolean
  pending: number
  failed: number
  conflicts: number
  ready: boolean
}): SyncDisplayState {
  if (snapshot.conflicts > 0) {
    return 'conflicted'
  }
  if (snapshot.failed > 0) {
    return 'failed'
  }
  if (snapshot.syncing) {
    return 'syncing'
  }
  if (snapshot.pending > 0) {
    return 'pending'
  }
  return snapshot.ready ? 'synced' : 'pending'
}

class SyncAbort extends Error {}

export type SyncEngineApi = {
  pull: typeof pullChanges
  push: typeof pushOperations
}

export type SyncEngineOptions = {
  userId: string
  databaseName?: string
  api?: SyncEngineApi
  localMode?: () => boolean
  publishStatus?: boolean
  intervalMs?: number
  debounceMs?: number
}

export type SyncResult = { handled: boolean; error?: unknown }

export type SyncEngine = {
  readonly databaseName: string
  readonly userId: string
  syncNow: (reason?: string) => Promise<SyncResult>
  start: () => void
  stop: () => void
  refreshStatus: () => Promise<SyncStatusSnapshot>
  getStatus: () => SyncStatusSnapshot
  /** Test seam: forget in-memory backoff/single-flight state. */
  reset: () => void
}

export function createSyncEngine(options: SyncEngineOptions): SyncEngine {
  const databaseName =
    options.databaseName ?? accountDatabaseName(options.userId)
  const api: SyncEngineApi = options.api ?? {
    pull: pullChanges,
    push: pushOperations,
  }
  const intervalMs = options.intervalMs ?? SYNC_INTERVAL_MS
  const debounceMs = options.debounceMs ?? WRITE_DEBOUNCE_MS
  const localMode = options.localMode ?? isLocalWorkspace
  const publish = options.publishStatus ?? false

  let status: SyncStatusSnapshot = { ...getSyncStatus(), state: 'pending' }
  let epoch = 0
  let stopped = false
  let started = false
  let inFlight: Promise<SyncResult> | null = null
  let interval: ReturnType<typeof setInterval> | null = null
  let writeTimer: ReturnType<typeof setTimeout> | null = null
  let nextAttemptAt = 0
  let consecutiveFailures = 0

  function emit(patch: Partial<SyncStatusSnapshot>): void {
    status = { ...status, ...patch }
    status.state = deriveState(status)
    if (publish) {
      updateSyncStatus({ ...patch, state: status.state })
    }
  }

  function assertActive(runEpoch: number): void {
    if (stopped || runEpoch !== epoch) {
      throw new SyncAbort()
    }
  }

  async function readMeta<T>(key: string): Promise<T | undefined> {
    try {
      const db = await openLocalDatabase(databaseName)
      const record = await db.get('meta', key)
      return record?.value as T | undefined
    } catch {
      return undefined
    }
  }

  async function refreshStatus(): Promise<SyncStatusSnapshot> {
    try {
      const db = await openLocalDatabase(databaseName)
      const [outbox, conflicts, fillUps, lastSynced, lastError] =
        await Promise.all([
          db.getAll('outbox'),
          db.getAll('conflicts'),
          db.getAll('fill_ups'),
          db.get('meta', LAST_SYNCED_AT_KEY),
          db.get('meta', LAST_SYNC_ERROR_KEY),
        ])
      const ready = await isSyncReady(databaseName)
      status = {
        ...status,
        ready,
        pending: outbox.filter(
          (record) =>
            record.status === 'pending' || record.status === 'sending',
        ).length,
        failed: outbox.filter((record) => record.status === 'failed').length,
        conflicts: conflicts.filter((conflict) => conflict.status === 'open')
          .length,
        quarantined: fillUps.filter((fillUp) => Boolean(fillUp.quarantined_at))
          .length,
        lastSyncedAt: (lastSynced?.value as string | undefined) ?? null,
        lastError: (lastError?.value as string | undefined) ?? null,
      }
      status.state = deriveState(status)
      if (publish) {
        updateSyncStatus(status)
      }
    } catch {
      // A blocked database leaves the last known status in place.
    }
    return status
  }

  async function applyPullPage(
    page: SyncPullResponse,
    runEpoch: number,
  ): Promise<Set<string>> {
    assertActive(runEpoch)
    const db = await openLocalDatabase(databaseName)
    const transaction = db.transaction(SYNC_STORES, 'readwrite')
    const changedVehicles = new Set<string>()
    try {
      const outbox = (await storeOf(transaction, 'outbox').getAll()) as OutboxRecord[]
      const protectedKeys = new Set(
        outbox.map((record) => {
          const meta = recordMeta(record)
          return entityKey(meta.entity, meta.entity_id)
        }),
      )
      const openConflictKeys = new Set(
        page.conflicts.map((conflict) =>
          entityKey(conflict.entity, conflict.entity_id),
        ),
      )

      for (const change of page.changes) {
        const key = entityKey(change.entity, change.id)
        if (protectedKeys.has(key)) {
          // Never overwrite an unsynced local edit; let push surface a
          // conflict instead.
          continue
        }
        const store = storeOf(transaction, ENTITY_STORE[change.entity])
        const localRow = (await store.get(change.id)) as LocalRow | undefined
        if (
          localRow?.sync_state === 'conflict' &&
          openConflictKeys.has(key)
        ) {
          // The conflicting outbox op has already been removed, but the
          // device version must survive while the server still lists the
          // conflict. If it was resolved elsewhere, accept server truth.
          continue
        }
        if (change.vehicle_id) {
          changedVehicles.add(change.vehicle_id)
        } else if (change.entity === 'vehicle') {
          changedVehicles.add(change.id)
        }
        if (change.deleted) {
          await store.delete(change.id)
        } else if (change.payload) {
          await store.put(canonicalRow(change.entity, change.payload))
        }
      }

      const conflicts = storeOf(transaction, 'conflicts')
      await conflicts.clear()
      for (const conflict of page.conflicts) {
        await conflicts.put(conflict)
      }
      const cutoff =
        Date.parse(page.retention_cutoff) ||
        Date.now() - RETENTION_FALLBACK_MS
      for (const summary of page.resolved_conflicts) {
        if (Date.parse(summary.resolved_at) < cutoff) {
          continue
        }
        await conflicts.put({
          id: summary.id,
          entity: summary.entity,
          entity_id: summary.entity_id,
          vehicle_id: null,
          action: summary.action,
          base_revision: null,
          server_revision: null,
          server_deleted: false,
          incoming_deleted: false,
          server_payload: null,
          incoming_payload: null,
          status: 'resolved',
          resolution: summary.choice,
          resolved_at: summary.resolved_at,
          created_at: summary.resolved_at,
        } satisfies SyncConflict)
      }

      const meta = storeOf(transaction, 'meta')
      await meta.put({ key: SYNC_CURSOR_KEY, value: page.next_cursor })
      await meta.put({
        key: SYNC_ACCESS_VERSION_KEY,
        value: page.access_version,
      })
      await meta.put({ key: SYNC_SCOPE_KEY, value: page.scope })
      await meta.put({
        key: SYNC_RETENTION_CUTOFF_KEY,
        value: page.retention_cutoff,
      })
      await transaction.done
    } catch (error) {
      try {
        transaction.abort()
      } catch {
        // Already finished or aborted.
      }
      throw error
    }
    return changedVehicles
  }

  async function pruneToScope(
    scope: string[],
    runEpoch: number,
  ): Promise<void> {
    assertActive(runEpoch)
    const db = await openLocalDatabase(databaseName)
    const transaction = db.transaction(SYNC_STORES, 'readwrite')
    const scopeSet = new Set(scope)
    try {
      const vehicles = storeOf(transaction, 'vehicles')
      for (const key of await vehicles.getAllKeys()) {
        if (!scopeSet.has(key)) {
          await vehicles.delete(key)
        }
      }
      for (const name of ALL_ENTITY_STORES) {
        if (name === 'vehicles') {
          continue
        }
        const store = storeOf(transaction, name)
        const rows = (await store.getAll()) as Array<{ id: string; vehicle_id: string }>
        for (const row of rows) {
          if (!scopeSet.has(row.vehicle_id)) {
            await store.delete(row.id)
          }
        }
      }
      const outbox = storeOf(transaction, 'outbox')
      const records = (await outbox.getAll()) as OutboxRecord[]
      for (const record of records) {
        const meta = recordMeta(record)
        const vehicleId =
          meta.vehicle_id ??
          (meta.entity === 'vehicle' ? meta.entity_id : null)
        if (!vehicleId || !scopeSet.has(vehicleId)) {
          await outbox.put({
            ...record,
            ...meta,
            status: 'failed',
            attempts: (record.attempts ?? 0) + 1,
            last_error: 'access_revoked',
          })
        }
      }
      await storeOf(transaction, 'conflicts').clear()
      await storeOf(transaction, 'meta').put({
        key: SYNC_CURSOR_KEY,
        value: 0,
      })
      await transaction.done
    } catch (error) {
      try {
        transaction.abort()
      } catch {
        // Already finished or aborted.
      }
      throw error
    }
  }

  async function normalizeLegacyOutbox(runEpoch: number): Promise<void> {
    const migrated = await readMeta<boolean>(LEGACY_OUTBOX_KEY)
    if (migrated) {
      return
    }
    assertActive(runEpoch)
    const db = await openLocalDatabase(databaseName)
    const transaction = db.transaction(SYNC_STORES, 'readwrite')
    try {
      const store = storeOf(transaction, 'outbox')
      const raw = (await store.getAll()) as OutboxRecord[]
      const records = raw.map((record, index) => {
        if (record.entity && record.action) {
          return {
            ...record,
            attempts: record.attempts ?? 0,
            last_error: record.last_error ?? null,
            status: record.status ?? 'pending',
            base_revision: record.base_revision ?? null,
          }
        }
        const meta = describeOp(record.op)
        return {
          ...record,
          ...meta,
          seq: record.seq ?? index + 1,
          attempts: 0,
          last_error: null,
          status: 'pending' as const,
          base_revision: null,
        }
      })

      // Collapse legacy consecutive edits with the same rules as enqueue.
      const byEntity = new Map<string, OutboxRecord[]>()
      for (const record of records) {
        const key = entityKey(record.entity, record.entity_id)
        const group = byEntity.get(key) ?? []
        group.push(record)
        byEntity.set(key, group)
      }
      const collapsed: OutboxRecord[] = []
      for (const group of Array.from(byEntity.values())) {
        group.sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))
        const result: OutboxRecord[] = []
        for (const record of group) {
          const last = result[result.length - 1]
          if (!last || last.status !== 'pending' || record.status !== 'pending') {
            result.push(record)
            continue
          }
          const decision = mergeDecision(last, record)
          if (decision.kind === 'add') {
            result.push(record)
          } else if (decision.kind === 'replace') {
            result[result.length - 1] = decision.record
          }
        }
        collapsed.push(...result)
      }

      await store.clear()
      for (const record of collapsed) {
        if (record.action === 'create') {
          await store.put(record)
          continue
        }
        if (record.status !== 'pending') {
          // A reset may already have marked this op failed (for example
          // access_revoked); do not overwrite that reason.
          await store.put(record)
          continue
        }
        const row = (await storeOf(transaction, ENTITY_STORE[record.entity]).get(
          record.entity_id,
        )) as LocalRow | undefined
        if (!row) {
          if (record.action === 'delete' || record.snapshot) {
            // Deletes need no row, and an archive/restore with a captured
            // snapshot can outlive a following local delete.
            await store.put(record)
            continue
          }
          await store.put({
            ...record,
            status: 'failed',
            last_error: 'missing_record',
            attempts: (record.attempts ?? 0) + 1,
          })
          continue
        }
        await store.put({
          ...record,
          base_revision: row.server_revision ?? record.base_revision ?? null,
        })
      }
      await storeOf(transaction, 'meta').put({
        key: LEGACY_OUTBOX_KEY,
        value: true,
      })
      await transaction.done
    } catch (error) {
      try {
        transaction.abort()
      } catch {
        // Already finished or aborted.
      }
      throw error
    }
  }

  async function pullAll(
    runEpoch: number,
    startCursor: number,
    accessVersion: number | null,
    bootstrap: boolean,
  ): Promise<{ cursor: number; changed: Set<string> }> {
    let cursor = startCursor
    let version = accessVersion
    const changed = new Set<string>()
    for (;;) {
      assertActive(runEpoch)
      const page = await api.pull({
        cursor,
        accessVersion: version,
        limit: PULL_LIMIT,
      })
      assertActive(runEpoch)
      if (page.reset_required) {
        await pruneToScope(page.scope, runEpoch)
        cursor = 0
        version = page.access_version
        continue
      }
      const pageChanged = await applyPullPage(page, runEpoch)
      pageChanged.forEach((id) => changed.add(id))
      cursor = page.next_cursor
      version = page.access_version
      if (!page.has_more) {
        break
      }
    }
    await writeSyncMeta(SYNC_READY_KEY, true, databaseName)
    setSyncReadyCache(databaseName, true)
    if (bootstrap) {
      await normalizeLegacyOutbox(runEpoch)
    }
    return { cursor, changed }
  }

  async function markMissingRecordsFailed(
    records: OutboxRecord[],
  ): Promise<OutboxRecord[]> {
    const db = await openLocalDatabase(databaseName)
    const transaction = db.transaction(SYNC_STORES, 'readwrite')
    const sendable: OutboxRecord[] = []
    try {
      for (const record of records) {
        if (
          record.action === 'create' ||
          record.action === 'delete' ||
          record.snapshot
        ) {
          sendable.push(record)
          continue
        }
        const row = (await storeOf(
          transaction,
          ENTITY_STORE[record.entity],
        ).get(record.entity_id)) as LocalRow | undefined
        if (!row) {
          await storeOf(transaction, 'outbox').put({
            ...record,
            status: 'failed',
            attempts: (record.attempts ?? 0) + 1,
            last_error: 'missing_record',
          })
          continue
        }
        sendable.push(record)
      }
      await transaction.done
    } catch (error) {
      try {
        transaction.abort()
      } catch {
        // Already finished or aborted.
      }
      throw error
    }
    return sendable
  }

  async function buildOperation(
    record: OutboxRecord,
  ): Promise<PushOperation | null> {
    const db = await openLocalDatabase(databaseName)
    const row = (await db.get(
      ENTITY_STORE[record.entity],
      record.entity_id,
    )) as LocalRow | undefined
    const snapshot = (record.snapshot ?? row) as LocalRow | undefined
    const payload =
      record.action === 'delete' || !snapshot
        ? null
        : entitySnapshot(record.entity, snapshot)
    if (record.action !== 'delete' && !payload) {
      return null
    }
    return {
      operation_id: record.id,
      entity: record.entity,
      action: record.action,
      entity_id: record.entity_id,
      vehicle_id: record.vehicle_id,
      base_revision: record.base_revision,
      payload,
    }
  }

  async function applyPushResults(
    batch: OutboxRecord[],
    results: PushResult[],
    runEpoch: number,
  ): Promise<Set<string>> {
    assertActive(runEpoch)
    const db = await openLocalDatabase(databaseName)
    const transaction = db.transaction(SYNC_STORES, 'readwrite')
    const changedVehicles = new Set<string>()
    try {
      const outboxStore = storeOf(transaction, 'outbox')
      const records = (await outboxStore.getAll()) as OutboxRecord[]
      const byOperation = new Map(results.map((result) => [result.operation_id, result]))
      const removed = new Set<string>()
      const rebased = new Map<string, number>()

      for (const record of batch) {
        const result = byOperation.get(record.id)
        if (!result) {
          await outboxStore.put({
            ...record,
            status: 'failed',
            attempts: (record.attempts ?? 0) + 1,
            last_error: 'No result returned for this operation.',
          })
          continue
        }

        if (result.status === 'rejected') {
          await outboxStore.put({
            ...record,
            status: 'failed',
            attempts: (record.attempts ?? 0) + 1,
            last_error: result.code ?? result.message ?? 'rejected',
          })
          continue
        }

        removed.add(record.id)
        if (record.vehicle_id) {
          changedVehicles.add(record.vehicle_id)
        } else if (record.entity === 'vehicle') {
          changedVehicles.add(record.entity_id)
        }

        const newer = records.filter(
          (entry) =>
            entry.entity === record.entity &&
            entry.entity_id === record.entity_id &&
            entry.id !== record.id &&
            !removed.has(entry.id) &&
            entry.status !== 'failed',
        )

        if (result.status === 'conflict') {
          if (result.conflict) {
            await storeOf(transaction, 'conflicts').put(result.conflict)
          }
          if (newer.length === 0) {
            const row = (await storeOf(
              transaction,
              ENTITY_STORE[record.entity],
            ).get(record.entity_id)) as LocalRow | undefined
            if (row) {
              await storeOf(transaction, ENTITY_STORE[record.entity]).put({
                ...row,
                sync_state: 'conflict',
              })
            }
          }
          continue
        }

        // applied / duplicate / quarantined
        if (newer.length > 0 && result.revision !== null) {
          for (const entry of newer) {
            if (entry.action === 'create') {
              continue
            }
            const nextBase = Math.max(
              entry.base_revision ?? 0,
              result.revision,
            )
            if (rebased.get(entry.id) !== nextBase) {
              rebased.set(entry.id, nextBase)
              await outboxStore.put({ ...entry, base_revision: nextBase })
            }
          }
          continue
        }

        const store = storeOf(transaction, ENTITY_STORE[record.entity])
        if (result.record) {
          await store.put(canonicalRow(record.entity, result.record))
        } else if (record.action === 'delete') {
          await store.delete(record.entity_id)
        }
      }

      for (const id of Array.from(removed)) {
        const index = records.findIndex((record) => record.id === id)
        if (index >= 0 && typeof records[index].seq === 'number') {
          await outboxStore.delete(records[index].seq as number)
        }
      }
      await transaction.done
    } catch (error) {
      try {
        transaction.abort()
      } catch {
        // Already finished or aborted.
      }
      throw error
    }
    return changedVehicles
  }

  async function pushAll(runEpoch: number): Promise<{
    applied: boolean
    changed: Set<string>
  }> {
    const changed = new Set<string>()
    let applied = false
    for (;;) {
      assertActive(runEpoch)
      const allRecords = await listOutbox(databaseName)
      const records = allRecords.filter(
        (record) => record.syncable && record.status === 'pending',
      )
      if (records.length === 0) {
        break
      }
      const db = await openLocalDatabase(databaseName)
      const localVehicles = (await db.getAll('vehicles')) as LocalVehicle[]
      // Child writes can only apply once their vehicle exists on the server.
      // Keep them pending while a vehicle create is queued, failed, or in
      // conflict instead of letting the server reject them as access_revoked.
      const blockedVehicleIds = new Set(
        localVehicles
          .filter((vehicle) => vehicle.sync_state === 'conflict')
          .map((vehicle) => vehicle.id),
      )
      for (const record of allRecords) {
        if (
          record.entity === 'vehicle' &&
          record.action === 'create' &&
          (record.status === 'pending' || record.status === 'failed')
        ) {
          blockedVehicleIds.add(record.entity_id)
        }
      }
      const eligible = records.filter(
        (record) =>
          record.entity === 'vehicle' ||
          record.vehicle_id === null ||
          !blockedVehicleIds.has(record.vehicle_id),
      )
      if (eligible.length === 0) {
        break
      }
      const sendable = await markMissingRecordsFailed(
        eligible.slice(0, PUSH_BATCH),
      )
      if (sendable.length === 0) {
        continue
      }
      const operations: PushOperation[] = []
      const batch: OutboxRecord[] = []
      const seenEntities = new Set<string>()
      for (const record of sendable) {
        // Send one operation per entity per batch. The server applies them
        // sequentially, so a later op with a stale base revision would
        // conflict; leave it pending and rebase it from this result.
        const key = entityKey(record.entity, record.entity_id)
        if (seenEntities.has(key)) {
          continue
        }
        seenEntities.add(key)
        const operation = await buildOperation(record)
        if (!operation) {
          await setOutboxStatus(
            record.id,
            'failed',
            {
              attempts: (record.attempts ?? 0) + 1,
              last_error: 'missing_record',
            },
            databaseName,
          )
          continue
        }
        operations.push(operation)
        batch.push(record)
      }
      if (operations.length === 0) {
        continue
      }

      const sending = db.transaction('outbox', 'readwrite')
      await Promise.all(
        batch.map((record) =>
          storeOf(sending, 'outbox').put({ ...record, status: 'sending' }),
        ),
      )
      await sending.done

      let response: Awaited<ReturnType<SyncEngineApi['push']>>
      try {
        response = await api.push(operations)
      } catch (error) {
        await resetSendingOps(databaseName)
        throw error
      }
      assertActive(runEpoch)
      const resultChanged = await applyPushResults(
        batch,
        response.results,
        runEpoch,
      )
      resultChanged.forEach((id) => changed.add(id))

      // A vehicle that now exists can unblock child creates that failed with
      // access_revoked while it was missing or tombstoned. Requeue them so the
      // next loop iteration pushes them instead of leaving them failed.
      const appliedVehicles = new Set(
        response.results
          .filter(
            (result) =>
              result.entity === 'vehicle' &&
              (result.status === 'applied' || result.status === 'duplicate'),
          )
          .map((result) => result.entity_id),
      )
      if (appliedVehicles.size > 0) {
        await retryFailedOperationsForVehicles(appliedVehicles)
      }

      if (
        response.results.some(
          (result) =>
            result.status === 'applied' ||
            result.status === 'duplicate' ||
            result.status === 'quarantined',
        )
      ) {
        applied = true
      }
    }
    return { applied, changed }
  }

  async function invalidate(changed: Set<string>): Promise<void> {
    if (changed.size === 0) {
      return
    }
    await queryClient.invalidateQueries({ queryKey: ['vehicles'] })
    for (const vehicleId of Array.from(changed)) {
      await queryClient.invalidateQueries({
        queryKey: ['fill-ups', 'list', vehicleId],
      })
      await queryClient.invalidateQueries({
        queryKey: ['maintenance', 'list', vehicleId],
      })
      await queryClient.invalidateQueries({
        queryKey: ['reminders', 'list', vehicleId],
      })
    }
  }

  async function doSync(runEpoch: number): Promise<SyncResult> {
    emit({ syncing: true, lastError: null })
    try {
      await resetSendingOps(databaseName)
      assertActive(runEpoch)

      const cursor = (await readMeta<number>(SYNC_CURSOR_KEY)) ?? 0
      const accessVersion =
        (await readMeta<number>(SYNC_ACCESS_VERSION_KEY)) ?? null
      const ready = await isSyncReady(databaseName)

      const pull = await pullAll(runEpoch, cursor, accessVersion, !ready)
      assertActive(runEpoch)
      const pushed = await pushAll(runEpoch)
      assertActive(runEpoch)

      if (pushed.applied) {
        await pullAll(runEpoch, pull.cursor, null, false)
      }

      await writeSyncMeta(
        LAST_SYNCED_AT_KEY,
        new Date().toISOString(),
        databaseName,
      )
      await writeSyncMeta(LAST_SYNC_ERROR_KEY, null, databaseName)
      nextAttemptAt = 0
      consecutiveFailures = 0
      await invalidate(
        new Set(Array.from(pull.changed).concat(Array.from(pushed.changed))),
      )
      await refreshStatus()
      notifyQueue()
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('odojournal:sync-complete'))
      }
      return { handled: true }
    } catch (error) {
      if (error instanceof SyncAbort) {
        return { handled: true }
      }
      const message = errorMessage(error)
      try {
        await writeSyncMeta(LAST_SYNC_ERROR_KEY, message, databaseName)
      } catch {
        // The database is blocked or gone; keep the in-memory error instead.
      }
      emit({ lastError: message })
      if (error instanceof ApiError && error.status === 401) {
        stop()
      } else if (
        !(error instanceof ApiError) ||
        error.status === 0 ||
        error.status >= 500
      ) {
        consecutiveFailures += 1
        nextAttemptAt =
          Date.now() +
          Math.min(
            MAX_BACKOFF_MS,
            2_000 * 2 ** Math.min(consecutiveFailures - 1, 5),
          )
      }
      return { handled: true, error }
    } finally {
      if (!stopped && runEpoch === epoch) {
        emit({ syncing: false })
        await refreshStatus()
      }
    }
  }

  async function syncNow(reason = 'manual'): Promise<SyncResult> {
    if (localMode() || !options.userId) {
      return { handled: false }
    }
    if (inFlight) {
      return inFlight
    }
    if (reason !== 'manual' && Date.now() < nextAttemptAt) {
      return { handled: true }
    }
    const runEpoch = epoch
    const run = doSync(runEpoch)
    inFlight = run.finally(() => {
      if (runEpoch === epoch) {
        inFlight = null
      }
    })
    return inFlight
  }

  const onOnline = () => {
    nextAttemptAt = 0
    void syncNow('online')
  }
  /**
   * Focus and the background interval only matter while there is queued work.
   * Local-first reads come from IndexedDB, so merely looking at the window is
   * not a reason to contact the server; an explicit change to push is.
   */
  const syncIfPending = (reason: string) => {
    void (async () => {
      const current = await refreshStatus()
      if (current.pending > 0 && Date.now() >= nextAttemptAt) {
        void syncNow(reason)
      }
    })()
  }
  const onFocus = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return
    }
    syncIfPending('focus')
  }
  const onLocalWrite = () => {
    if (writeTimer) {
      clearTimeout(writeTimer)
    }
    writeTimer = setTimeout(() => {
      writeTimer = null
      void refreshStatus()
      void syncNow('write')
    }, debounceMs)
  }
  const onInterval = () => {
    syncIfPending('interval')
  }

  function start(): void {
    if (started || localMode() || !options.userId) {
      return
    }
    started = true
    stopped = false
    if (typeof window !== 'undefined') {
      window.addEventListener('online', onOnline)
      window.addEventListener('focus', onFocus)
      window.addEventListener('odojournal:local-write', onLocalWrite)
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onFocus)
    }
    interval = setInterval(onInterval, intervalMs)
    void refreshStatus()
    void syncNow('startup')
  }

  function stop(): void {
    stopped = true
    started = false
    epoch += 1
    inFlight = null
    if (interval) {
      clearInterval(interval)
      interval = null
    }
    if (writeTimer) {
      clearTimeout(writeTimer)
      writeTimer = null
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('odojournal:local-write', onLocalWrite)
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onFocus)
    }
  }

  function reset(): void {
    nextAttemptAt = 0
    consecutiveFailures = 0
    inFlight = null
  }

  return {
    databaseName,
    userId: options.userId,
    syncNow,
    start,
    stop,
    refreshStatus,
    getStatus: () => status,
    reset,
  }
}

/* -------------------------------------------------------------------------- */
/* Default engine used by the app                                              */
/* -------------------------------------------------------------------------- */

let defaultEngine: SyncEngine | null = null
let defaultUserId: string | null = null

export function startDefaultSyncEngine(userId: string): SyncEngine {
  if (!defaultEngine || defaultUserId !== userId) {
    defaultEngine?.stop()
    resetSyncStatus()
    defaultUserId = userId
    defaultEngine = createSyncEngine({
      userId,
      publishStatus: true,
    })
  }
  defaultEngine.start()
  return defaultEngine
}

export function getDefaultSyncEngine(): SyncEngine | null {
  return defaultEngine
}

export function stopDefaultSyncEngine(): void {
  defaultEngine?.stop()
}

/** Stop the engine and forget its status (sign-out, DB delete, account switch). */
export function resetSyncEngine(): void {
  defaultEngine?.stop()
  defaultEngine = null
  defaultUserId = null
  resetSyncReadyCache()
  resetSyncStatus()
}

export function syncNow(reason = 'manual'): Promise<SyncResult> {
  if (!defaultEngine) {
    return Promise.resolve({ handled: false })
  }
  return defaultEngine.syncNow(reason)
}

export async function refreshDefaultSyncStatus(): Promise<SyncStatusSnapshot> {
  if (!defaultEngine) {
    return getSyncStatus()
  }
  return defaultEngine.refreshStatus()
}

export function quarantineCount(rows: LocalFillUp[]): number {
  return rows.filter((row) => Boolean(row.quarantined_at)).length
}

/** Fetch a conflict by id from the mirrored queue (milestone 2 review UI). */
export async function readLocalConflict(
  conflictId: string,
  databaseName?: string,
): Promise<SyncConflict | undefined> {
  const db = await openLocalDatabase(databaseName)
  return db.get('conflicts', conflictId) as Promise<SyncConflict | undefined>
}

export { entityKey }
