import { ApiError } from '../api/client'
import * as fillUpApi from '../api/fill-ups'
import * as maintenanceApi from '../api/maintenance'
import * as reminderApi from '../api/reminders'
import * as vehicleApi from '../api/vehicles'
import type { FillUp, FillUpInput, FillUpUpdate } from '../api/fill-ups'
import type {
  MaintenanceInput,
  MaintenanceRecord,
  MaintenanceUpdate,
} from '../api/maintenance'
import type {
  MaintenanceReminder,
  ReminderInput,
  ReminderUpdate,
} from '../api/reminders'
import type {
  Vehicle,
  VehicleInput,
  VehicleStatus,
  VehicleUpdate,
} from '../api/vehicles'
import { todayISO } from '../dates'
import { applyVehicleOrder } from '../vehicle-order'
import { openLocalDatabase } from '../local/db'
import {
  isSyncReady,
  readSyncMeta,
  SYNC_RETENTION_CUTOFF_KEY,
} from '../local/sync-meta'
import type {
  LocalFillUp,
  LocalMaintenanceRecord,
  LocalReminder,
  LocalVehicle,
  OutboxRecord,
  SyncConflict,
  SyncEntity,
  SyncState,
} from '../local/types'
import { isLocalWorkspace } from '../local/workspace'
import { publishLocalWriteSignal } from '../local/write-signal'
import { orderedServiceTypes, recordServiceTypes } from '../maintenance-types'
import { newId } from '../offline/id'
import {
  deleteAttachmentsForEntity,
  deleteAttachmentsForVehicle,
} from './attachments'
import { isOnline } from '../offline/connectivity'
import { enqueueOp, listOutbox, removeOp, setOutboxStatus } from '../offline/queue'
import { noteMeaningfulWrite } from '../pwa/storage'
import {
  isTutorialDrafting,
  recordTutorialDraft,
} from '../walkthrough/drafts'

/**
 * The repository is the one data entry point for queries and mutations.
 *
 * - Local workspace: every read and write stays in IndexedDB. No API call is
 *   made, and writes append to the outbox for a future account link.
 * - Account workspace, online: reads and writes use the existing REST API so
 *   signed-in behaviour and server validation are unchanged; successful
 *   responses are mirrored into the local store.
 * - Account workspace, offline: reads fall back to the local mirror and writes
 *   update the mirror and outbox immediately for replay.
 *
 * Fill-up quantities stay canonical (km, litres, price per litre) in every
 * path, so the existing statistics derivation is unaffected.
 */

function nowISO(): string {
  return new Date().toISOString()
}

function definedOnly<T extends object>(value: T): Partial<T> {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined),
  ) as Partial<T>
}

function stripId<T extends object>(value: T): T {
  const copy = { ...value } as T & { id?: unknown }
  delete copy.id
  return copy
}

function localNotFound(entity: string): ApiError {
  return new ApiError(404, `This ${entity} no longer exists.`)
}

function localState(): SyncState {
  return isLocalWorkspace() ? 'local' : 'pending'
}

/** True when reads and writes should use the local working copy. */
async function localFirst(): Promise<boolean> {
  return isLocalWorkspace() || (await isSyncReady())
}

/**
 * Use the REST API only for account workspaces that are online and have not
 * finished their first complete pull. That bootstrap path is also the page
 * test seam; once `sync_ready` is set everything goes through IndexedDB.
 */
async function apiEnabled(): Promise<boolean> {
  if (isLocalWorkspace() || !isOnline()) {
    return false
  }
  return !(await isSyncReady())
}

function assertEditable(
  entity: { sync_state?: SyncState },
  what: string,
): void {
  if (entity.sync_state === 'conflict') {
    throw new ApiError(
      409,
      `This ${what} has an unresolved sync conflict. Review it in Sync before editing.`,
    )
  }
}

function afterLocalWrite(): void {
  noteMeaningfulWrite()
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('odojournal:local-write'))
  }
  publishLocalWriteSignal()
}

/* -------------------------------------------------------------------------- */
/* Reading                                                                     */
/* -------------------------------------------------------------------------- */

export async function readLocalVehicles(
  status: VehicleStatus = 'active',
): Promise<LocalVehicle[]> {
  const db = await openLocalDatabase()
  const vehicles = await db.getAll('vehicles')
  const sorted = vehicles
    .filter((vehicle) =>
      status === 'all'
        ? true
        : status === 'archived'
          ? vehicle.archived_at !== null
          : vehicle.archived_at === null,
    )
    .sort((a, b) =>
      a.updated_at === b.updated_at
        ? a.name.localeCompare(b.name)
        : a.updated_at < b.updated_at
          ? 1
          : -1,
    )
  return applyVehicleOrder(sorted)
}

export async function readLocalVehicle(
  vehicleId: string,
): Promise<LocalVehicle | undefined> {
  const db = await openLocalDatabase()
  return db.get('vehicles', vehicleId)
}

export type ListFillUpsOptions = {
  /** Include entries awaiting out-of-order review (edit form and /sync). */
  includeQuarantined?: boolean
}

export async function readLocalFillUps(
  vehicleId: string,
  options: ListFillUpsOptions = {},
): Promise<LocalFillUp[]> {
  const db = await openLocalDatabase()
  const fillUps = await db.getAllFromIndex('fill_ups', 'by_vehicle', vehicleId)
  return fillUps
    .filter(
      (fillUp) =>
        options.includeQuarantined || !fillUp.quarantined_at,
    )
    .sort((a, b) =>
      a.filled_at === b.filled_at
        ? a.odometer_km - b.odometer_km
        : a.filled_at < b.filled_at
          ? -1
          : 1,
    )
}

export async function readLocalMaintenance(
  vehicleId: string,
): Promise<LocalMaintenanceRecord[]> {
  const db = await openLocalDatabase()
  const records = await db.getAllFromIndex('maintenance', 'by_vehicle', vehicleId)
  return records.sort((a, b) =>
    a.performed_at === b.performed_at
      ? a.odometer_km === b.odometer_km
        ? a.created_at < b.created_at
          ? 1
          : -1
        : b.odometer_km - a.odometer_km
      : a.performed_at < b.performed_at
        ? 1
        : -1,
  )
}

export async function readLocalReminders(
  vehicleId: string,
): Promise<LocalReminder[]> {
  const db = await openLocalDatabase()
  const reminders = await db.getAllFromIndex(
    'reminders',
    'by_vehicle',
    vehicleId,
  )
  return reminders.sort((a, b) => a.service_type.localeCompare(b.service_type))
}

export async function listVehicles(
  status: VehicleStatus = 'active',
): Promise<Vehicle[]> {
  if (await localFirst()) {
    return readLocalVehicles(status)
  }
  try {
    const items = await vehicleApi.listVehicles(status)
    await mirrorVehicles(items)
    return applyVehicleOrder(items)
  } catch (error) {
    const local = await readLocalVehicles(status).catch(() => [])
    if (local.length > 0) {
      return local
    }
    throw error
  }
}

export async function getVehicle(vehicleId: string): Promise<Vehicle> {
  if (await localFirst()) {
    const local = await readLocalVehicle(vehicleId)
    if (!local) {
      throw localNotFound('vehicle')
    }
    return local
  }
  try {
    const vehicle = await vehicleApi.getVehicle(vehicleId)
    await mirrorVehicle(vehicle)
    return vehicle
  } catch (error) {
    const local = await readLocalVehicle(vehicleId).catch(() => undefined)
    if (local) {
      return local
    }
    throw error
  }
}

export async function listFillUps(
  vehicleId: string,
  options: ListFillUpsOptions = {},
): Promise<FillUp[]> {
  if (await localFirst()) {
    return readLocalFillUps(vehicleId, options)
  }
  try {
    const items = await fillUpApi.listFillUps(
      vehicleId,
      options.includeQuarantined ?? false,
    )
    await mirrorFillUps(items)
    return items
  } catch (error) {
    const local = await readLocalFillUps(vehicleId, options).catch(() => [])
    if (local.length > 0) {
      return local
    }
    throw error
  }
}

export async function listMaintenance(
  vehicleId: string,
): Promise<MaintenanceRecord[]> {
  if (await localFirst()) {
    return readLocalMaintenance(vehicleId)
  }
  try {
    const items = await maintenanceApi.listMaintenance(vehicleId)
    await mirrorMaintenance(items)
    return items
  } catch (error) {
    const local = await readLocalMaintenance(vehicleId).catch(() => [])
    if (local.length > 0) {
      return local
    }
    throw error
  }
}

export async function listReminders(
  vehicleId: string,
): Promise<MaintenanceReminder[]> {
  if (await localFirst()) {
    return readLocalReminders(vehicleId)
  }
  try {
    const items = await reminderApi.listReminders(vehicleId)
    await mirrorReminder(items)
    return items
  } catch (error) {
    const local = await readLocalReminders(vehicleId).catch(() => [])
    if (local.length > 0) {
      return local
    }
    throw error
  }
}

/** Whether this workspace has records (used to retry storage persistence). */
export async function hasLocalData(): Promise<boolean> {
  const db = await openLocalDatabase()
  return (
    (await db.count('vehicles')) +
      (await db.count('fill_ups')) +
      (await db.count('maintenance')) +
      (await db.count('reminders')) >
    0
  )
}

/* -------------------------------------------------------------------------- */
/* Mirroring server responses                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Mirroring is a cache for account mode. A blocked or full IndexedDB must not
 * turn a successful API read or write into a failure.
 */
async function bestEffort(work: () => Promise<void>): Promise<void> {
  try {
    await work()
  } catch {
    // Account mode still works from the server response.
  }
}

/** Entities with an outbox record or a non-synced local row are not mirrors. */
async function mirrorProtectedIds(entity: SyncEntity): Promise<Set<string>> {
  const db = await openLocalDatabase()
  const outbox = await db.getAll('outbox')
  return new Set(
    outbox
      .filter((record) => record.entity === entity)
      .map((record) => record.entity_id),
  )
}

function skipMirror(
  protectedIds: Set<string>,
  id: string,
  row: { sync_state?: SyncState } | undefined,
): boolean {
  return (
    protectedIds.has(id) ||
    (row !== undefined &&
      row.sync_state !== undefined &&
      row.sync_state !== 'synced')
  )
}

export async function mirrorVehicle(vehicle: Vehicle): Promise<void> {
  if (!vehicle || typeof vehicle.id !== 'string') {
    return
  }
  await bestEffort(async () => {
    const db = await openLocalDatabase()
    const protectedIds = await mirrorProtectedIds('vehicle')
    const existing = await db.get('vehicles', vehicle.id)
    if (skipMirror(protectedIds, vehicle.id, existing)) {
      return
    }
    await db.put('vehicles', { ...vehicle, sync_state: 'synced' })
  })
}

export async function mirrorVehicles(vehicles: Vehicle[]): Promise<void> {
  const valid = vehicles.filter(
    (vehicle) => vehicle && typeof vehicle.id === 'string',
  )
  if (valid.length === 0) {
    return
  }
  await bestEffort(async () => {
    const db = await openLocalDatabase()
    const protectedIds = await mirrorProtectedIds('vehicle')
    const existing = new Map(
      (await db.getAll('vehicles')).map((vehicle) => [vehicle.id, vehicle]),
    )
    const transaction = db.transaction('vehicles', 'readwrite')
    await Promise.all(
      valid
        .filter(
          (vehicle) => !skipMirror(protectedIds, vehicle.id, existing.get(vehicle.id)),
        )
        .map((vehicle) =>
          transaction.store.put({ ...vehicle, sync_state: 'synced' }),
        ),
    )
    await transaction.done
  })
}

export async function mirrorFillUp(fillUp: FillUp): Promise<void> {
  if (!fillUp || typeof fillUp.id !== 'string') {
    return
  }
  await bestEffort(async () => {
    const db = await openLocalDatabase()
    const protectedIds = await mirrorProtectedIds('fill_up')
    const existing = await db.get('fill_ups', fillUp.id)
    if (skipMirror(protectedIds, fillUp.id, existing)) {
      return
    }
    await db.put('fill_ups', { ...fillUp, sync_state: 'synced' })
  })
}

export async function mirrorFillUps(fillUps: FillUp[]): Promise<void> {
  const valid = fillUps.filter((fillUp) => fillUp && typeof fillUp.id === 'string')
  if (valid.length === 0) {
    return
  }
  await bestEffort(async () => {
    const db = await openLocalDatabase()
    const protectedIds = await mirrorProtectedIds('fill_up')
    const existing = new Map(
      (await db.getAll('fill_ups')).map((fillUp) => [fillUp.id, fillUp]),
    )
    const transaction = db.transaction('fill_ups', 'readwrite')
    await Promise.all(
      valid
        .filter(
          (fillUp) => !skipMirror(protectedIds, fillUp.id, existing.get(fillUp.id)),
        )
        .map((fillUp) =>
          transaction.store.put({ ...fillUp, sync_state: 'synced' }),
        ),
    )
    await transaction.done
  })
}

export async function mirrorMaintenance(
  record: MaintenanceRecord | MaintenanceRecord[],
): Promise<void> {
  const records = (Array.isArray(record) ? record : [record]).filter(
    (entry) => entry && typeof entry.id === 'string',
  )
  if (records.length === 0) {
    return
  }
  await bestEffort(async () => {
    const db = await openLocalDatabase()
    const protectedIds = await mirrorProtectedIds('maintenance')
    const existing = new Map(
      (await db.getAll('maintenance')).map((entry) => [entry.id, entry]),
    )
    const transaction = db.transaction('maintenance', 'readwrite')
    await Promise.all(
      records
        .filter(
          (entry) => !skipMirror(protectedIds, entry.id, existing.get(entry.id)),
        )
        .map((entry) =>
          transaction.store.put({ ...entry, sync_state: 'synced' }),
        ),
    )
    await transaction.done
  })
}

export async function mirrorReminder(
  reminder: MaintenanceReminder | MaintenanceReminder[],
): Promise<void> {
  const reminders = (Array.isArray(reminder) ? reminder : [reminder]).filter(
    (entry) => entry && typeof entry.id === 'string',
  )
  if (reminders.length === 0) {
    return
  }
  await bestEffort(async () => {
    const db = await openLocalDatabase()
    const protectedIds = await mirrorProtectedIds('reminder')
    const existing = new Map(
      (await db.getAll('reminders')).map((entry) => [entry.id, entry]),
    )
    const transaction = db.transaction('reminders', 'readwrite')
    await Promise.all(
      reminders
        .filter(
          (entry) => !skipMirror(protectedIds, entry.id, existing.get(entry.id)),
        )
        .map((entry) =>
          transaction.store.put({ ...entry, sync_state: 'synced' }),
        ),
    )
    await transaction.done
  })
}

/* -------------------------------------------------------------------------- */
/* Vehicles                                                                    */
/* -------------------------------------------------------------------------- */

function vehicleFromInput(input: VehicleInput & { id: string }): LocalVehicle {
  const now = nowISO()
  return {
    id: input.id,
    name: input.name,
    make: input.make,
    model: input.model,
    year: input.year,
    license_plate: input.license_plate ?? null,
    starting_odometer_km: input.starting_odometer_km ?? null,
    notes: input.notes ?? null,
    archived_at: null,
    created_at: now,
    updated_at: now,
    sync_state: localState(),
  }
}

async function putLocalVehicle(vehicle: LocalVehicle): Promise<void> {
  const db = await openLocalDatabase()
  await db.put('vehicles', vehicle)
}

export async function createVehicle(input: VehicleInput): Promise<Vehicle> {
  const id = input.id ?? newId()
  const body: VehicleInput & { id: string } = { ...input, id }
  const drafting = isTutorialDrafting()
  if (!drafting && (await apiEnabled())) {
    const created = await vehicleApi.createVehicle(body)
    await mirrorVehicle(created)
    return created
  }

  const vehicle = vehicleFromInput(body)
  await putLocalVehicle(vehicle)
  if (drafting) {
    recordTutorialDraft({ entity: 'vehicle', id, vehicleId: id })
  } else {
    await enqueueOp({ id: newId(), kind: 'create-vehicle', body })
  }
  afterLocalWrite()
  return vehicle
}

export async function updateVehicle(
  vehicleId: string,
  input: VehicleUpdate,
): Promise<Vehicle> {
  if (await apiEnabled()) {
    const updated = await vehicleApi.updateVehicle(vehicleId, input)
    await mirrorVehicle(updated)
    return updated
  }

  const current = await readLocalVehicle(vehicleId)
  if (!current) {
    throw localNotFound('vehicle')
  }
  assertEditable(current, 'vehicle')
  const patch = definedOnly(stripId(input))
  const updated: LocalVehicle = {
    ...current,
    ...patch,
    updated_at: nowISO(),
    sync_state: localState(),
  }
  await putLocalVehicle(updated)
  await enqueueOp(
    {
      id: newId(),
      kind: 'update-vehicle',
      vehicleId,
      body: patch,
    },
    { baseRevision: current.server_revision ?? null },
  )
  afterLocalWrite()
  return updated
}

export async function archiveVehicle(vehicleId: string): Promise<Vehicle> {
  if (await apiEnabled()) {
    const updated = await vehicleApi.archiveVehicle(vehicleId)
    await mirrorVehicle(updated)
    return updated
  }
  const current = await readLocalVehicle(vehicleId)
  if (!current) {
    throw localNotFound('vehicle')
  }
  assertEditable(current, 'vehicle')
  const updated: LocalVehicle = {
    ...current,
    archived_at: nowISO(),
    updated_at: nowISO(),
    sync_state: localState(),
  }
  await putLocalVehicle(updated)
  await enqueueOp(
    { id: newId(), kind: 'archive-vehicle', vehicleId },
    {
      baseRevision: current.server_revision ?? null,
      // The delete that may follow removes the local row, so keep the vehicle
      // snapshot with the archive operation.
      snapshot: updated,
    },
  )
  afterLocalWrite()
  return updated
}

export async function restoreVehicle(vehicleId: string): Promise<Vehicle> {
  if (await apiEnabled()) {
    const updated = await vehicleApi.restoreVehicle(vehicleId)
    await mirrorVehicle(updated)
    return updated
  }
  const current = await readLocalVehicle(vehicleId)
  if (!current) {
    throw localNotFound('vehicle')
  }
  assertEditable(current, 'vehicle')
  const updated: LocalVehicle = {
    ...current,
    archived_at: null,
    updated_at: nowISO(),
    sync_state: localState(),
  }
  await putLocalVehicle(updated)
  await enqueueOp(
    { id: newId(), kind: 'restore-vehicle', vehicleId },
    { baseRevision: current.server_revision ?? null },
  )
  afterLocalWrite()
  return updated
}

/**
 * Remove a vehicle and its child records locally. This mirrors the server's
 * cascade without making an API call.
 */
export async function removeLocalVehicle(vehicleId: string): Promise<void> {
  const db = await openLocalDatabase()
  const [fillUpKeys, maintenanceKeys, reminderKeys] = await Promise.all([
    db.getAllKeysFromIndex('fill_ups', 'by_vehicle', vehicleId),
    db.getAllKeysFromIndex('maintenance', 'by_vehicle', vehicleId),
    db.getAllKeysFromIndex('reminders', 'by_vehicle', vehicleId),
  ])
  const transaction = db.transaction(
    ['vehicles', 'fill_ups', 'maintenance', 'reminders'],
    'readwrite',
  )
  await Promise.all([
    transaction.objectStore('vehicles').delete(vehicleId),
    ...fillUpKeys.map((key) => transaction.objectStore('fill_ups').delete(key)),
    ...maintenanceKeys.map((key) =>
      transaction.objectStore('maintenance').delete(key),
    ),
    ...reminderKeys.map((key) =>
      transaction.objectStore('reminders').delete(key),
    ),
  ])
  await transaction.done
}

export async function deleteVehicle(vehicleId: string): Promise<void> {
  if (await apiEnabled()) {
    await vehicleApi.deleteVehicle(vehicleId)
    await removeLocalVehicle(vehicleId)
    await deleteAttachmentsForVehicle(vehicleId).catch(() => {})
    return
  }
  const current = await readLocalVehicle(vehicleId)
  if (!current) {
    throw localNotFound('vehicle')
  }
  assertEditable(current, 'vehicle')
  await removeLocalVehicle(vehicleId)
  await enqueueOp(
    { id: newId(), kind: 'delete-vehicle', vehicleId },
    { baseRevision: current.server_revision ?? null },
  )
  await deleteAttachmentsForVehicle(vehicleId).catch(() => {})
  afterLocalWrite()
}

/* -------------------------------------------------------------------------- */
/* Fill-ups                                                                    */
/* -------------------------------------------------------------------------- */

function fillUpFromInput(
  vehicleId: string,
  input: FillUpInput & { id: string },
): LocalFillUp {
  const now = nowISO()
  return {
    id: input.id,
    vehicle_id: vehicleId,
    filled_at: input.filled_at,
    odometer_km: input.odometer_km,
    volume_l: input.volume_l,
    price_per_liter: input.price_per_liter,
    is_partial: input.is_partial,
    station: input.station ?? null,
    notes: input.notes ?? null,
    created_at: now,
    updated_at: now,
    sync_state: localState(),
  }
}

export async function createFillUp(
  vehicleId: string,
  input: FillUpInput,
): Promise<FillUp> {
  const id = input.id ?? newId()
  const body: FillUpInput & { id: string } = { ...input, id }
  const drafting = isTutorialDrafting()
  if (!drafting && (await apiEnabled())) {
    const created = await fillUpApi.createFillUp(vehicleId, body)
    await mirrorFillUp(created)
    return created
  }
  const fillUp = fillUpFromInput(vehicleId, body)
  const db = await openLocalDatabase()
  await db.put('fill_ups', fillUp)
  if (drafting) {
    recordTutorialDraft({ entity: 'fill_up', id, vehicleId })
  } else {
    await enqueueOp({ id: newId(), kind: 'create-fill-up', vehicleId, body })
  }
  afterLocalWrite()
  return fillUp
}

export async function updateFillUp(
  vehicleId: string,
  fillUpId: string,
  input: FillUpUpdate,
): Promise<FillUp> {
  if (await apiEnabled()) {
    const updated = await fillUpApi.updateFillUp(vehicleId, fillUpId, input)
    await mirrorFillUp(updated)
    return updated
  }
  const db = await openLocalDatabase()
  const current = await db.get('fill_ups', fillUpId)
  if (!current || current.vehicle_id !== vehicleId) {
    throw localNotFound('fill-up')
  }
  assertEditable(current, 'fill-up')
  const patch = definedOnly(stripId(input))
  const updated: LocalFillUp = {
    ...current,
    ...patch,
    updated_at: nowISO(),
    sync_state: localState(),
  }
  await db.put('fill_ups', updated)
  await enqueueOp(
    {
      id: newId(),
      kind: 'update-fill-up',
      vehicleId,
      fillUpId,
      body: patch,
    },
    { baseRevision: current.server_revision ?? null },
  )
  afterLocalWrite()
  return updated
}

export async function removeLocalFillUp(fillUpId: string): Promise<void> {
  const db = await openLocalDatabase()
  await db.delete('fill_ups', fillUpId)
}

export async function deleteFillUp(
  vehicleId: string,
  fillUpId: string,
): Promise<void> {
  if (await apiEnabled()) {
    await fillUpApi.deleteFillUp(vehicleId, fillUpId)
    await removeLocalFillUp(fillUpId)
    await deleteAttachmentsForEntity('fill_up', fillUpId).catch(() => {})
    return
  }
  const db = await openLocalDatabase()
  const current = await db.get('fill_ups', fillUpId)
  if (!current || current.vehicle_id !== vehicleId) {
    throw localNotFound('fill-up')
  }
  assertEditable(current, 'fill-up')
  await removeLocalFillUp(fillUpId)
  await enqueueOp(
    {
      id: newId(),
      kind: 'delete-fill-up',
      vehicleId,
      fillUpId,
    },
    { baseRevision: current.server_revision ?? null },
  )
  await deleteAttachmentsForEntity('fill_up', fillUpId).catch(() => {})
  afterLocalWrite()
}

/* -------------------------------------------------------------------------- */
/* Maintenance                                                                 */
/* -------------------------------------------------------------------------- */

function maintenanceItems(
  recordId: string,
  items: MaintenanceInput['items'],
): MaintenanceRecord['items'] {
  return (items ?? []).map((item, index) => ({
    id: `${recordId}-item-${index}`,
    name: item.name,
    cost: item.cost,
  }))
}

function maintenanceFromInput(
  vehicleId: string,
  input: MaintenanceInput & { id: string },
): LocalMaintenanceRecord {
  const now = nowISO()
  return {
    id: input.id,
    vehicle_id: vehicleId,
    service_type: input.service_type,
    service_types: orderedServiceTypes(input.service_type, input.service_types),
    performed_at: input.performed_at,
    odometer_km: input.odometer_km,
    cost: input.cost ?? null,
    vendor: input.vendor ?? null,
    notes: input.notes ?? null,
    items: maintenanceItems(input.id, input.items),
    created_at: now,
    updated_at: now,
    sync_state: localState(),
  }
}

export async function createMaintenance(
  vehicleId: string,
  input: MaintenanceInput,
): Promise<MaintenanceRecord> {
  const id = input.id ?? newId()
  const body: MaintenanceInput & { id: string } = { ...input, id }
  const drafting = isTutorialDrafting()
  if (!drafting && (await apiEnabled())) {
    const created = await maintenanceApi.createMaintenance(vehicleId, body)
    await mirrorMaintenance(created)
    return created
  }
  const record = maintenanceFromInput(vehicleId, body)
  const db = await openLocalDatabase()
  await db.put('maintenance', record)
  if (drafting) {
    recordTutorialDraft({ entity: 'maintenance', id, vehicleId })
  } else {
    await enqueueOp({
      id: newId(),
      kind: 'create-maintenance',
      vehicleId,
      body,
    })
  }
  afterLocalWrite()
  return record
}

export async function updateMaintenance(
  vehicleId: string,
  recordId: string,
  input: MaintenanceUpdate,
): Promise<MaintenanceRecord> {
  if (await apiEnabled()) {
    const updated = await maintenanceApi.updateMaintenance(
      vehicleId,
      recordId,
      input,
    )
    await mirrorMaintenance(updated)
    return updated
  }
  const db = await openLocalDatabase()
  const current = await db.get('maintenance', recordId)
  if (!current || current.vehicle_id !== vehicleId) {
    throw localNotFound('maintenance record')
  }
  assertEditable(current, 'maintenance record')
  const patch = definedOnly(stripId(input))
  const serviceType = patch.service_type ?? current.service_type
  const serviceTypes =
    patch.service_type !== undefined || patch.service_types !== undefined
      ? orderedServiceTypes(
          serviceType,
          patch.service_types ?? recordServiceTypes(current),
        )
      : current.service_types
  const updated: LocalMaintenanceRecord = {
    ...current,
    ...patch,
    service_type: serviceType,
    service_types: serviceTypes,
    items:
      patch.items !== undefined
        ? maintenanceItems(current.id, patch.items)
        : current.items,
    updated_at: nowISO(),
    sync_state: localState(),
  }
  await db.put('maintenance', updated)
  await enqueueOp(
    {
      id: newId(),
      kind: 'update-maintenance',
      vehicleId,
      recordId,
      body: patch,
    },
    { baseRevision: current.server_revision ?? null },
  )
  afterLocalWrite()
  return updated
}

export async function removeLocalMaintenance(recordId: string): Promise<void> {
  const db = await openLocalDatabase()
  await db.delete('maintenance', recordId)
}

export async function deleteMaintenance(
  vehicleId: string,
  recordId: string,
): Promise<void> {
  if (await apiEnabled()) {
    await maintenanceApi.deleteMaintenance(vehicleId, recordId)
    await removeLocalMaintenance(recordId)
    await deleteAttachmentsForEntity('maintenance', recordId).catch(() => {})
    return
  }
  const db = await openLocalDatabase()
  const current = await db.get('maintenance', recordId)
  if (!current || current.vehicle_id !== vehicleId) {
    throw localNotFound('maintenance record')
  }
  assertEditable(current, 'maintenance record')
  await removeLocalMaintenance(recordId)
  await enqueueOp(
    {
      id: newId(),
      kind: 'delete-maintenance',
      vehicleId,
      recordId,
    },
    { baseRevision: current.server_revision ?? null },
  )
  await deleteAttachmentsForEntity('maintenance', recordId).catch(() => {})
  afterLocalWrite()
}

/* -------------------------------------------------------------------------- */
/* Reminders                                                                   */
/* -------------------------------------------------------------------------- */

function reminderFromInput(
  vehicleId: string,
  input: ReminderInput & { id: string },
): LocalReminder {
  const now = nowISO()
  return {
    id: input.id,
    vehicle_id: vehicleId,
    service_type: input.service_type,
    interval_days: input.interval_days ?? null,
    interval_km: input.interval_km ?? null,
    due_on: input.due_on ?? null,
    baseline_at: input.baseline_at ?? todayISO(),
    baseline_odometer_km: input.baseline_odometer_km ?? null,
    created_at: now,
    updated_at: now,
    sync_state: localState(),
  }
}

export async function createReminder(
  vehicleId: string,
  input: ReminderInput,
): Promise<MaintenanceReminder> {
  const id = input.id ?? newId()
  const body: ReminderInput & { id: string } = { ...input, id }
  const drafting = isTutorialDrafting()
  if (!drafting && (await apiEnabled())) {
    const created = await reminderApi.createReminder(vehicleId, body)
    await mirrorReminder(created)
    return created
  }
  const reminder = reminderFromInput(vehicleId, body)
  const db = await openLocalDatabase()
  await db.put('reminders', reminder)
  if (drafting) {
    recordTutorialDraft({ entity: 'reminder', id, vehicleId })
  } else {
    await enqueueOp({ id: newId(), kind: 'create-reminder', vehicleId, body })
  }
  afterLocalWrite()
  return reminder
}

export async function updateReminder(
  vehicleId: string,
  reminderId: string,
  input: ReminderUpdate,
): Promise<MaintenanceReminder> {
  if (await apiEnabled()) {
    const updated = await reminderApi.updateReminder(
      vehicleId,
      reminderId,
      input,
    )
    await mirrorReminder(updated)
    return updated
  }
  const db = await openLocalDatabase()
  const current = await db.get('reminders', reminderId)
  if (!current || current.vehicle_id !== vehicleId) {
    throw localNotFound('reminder')
  }
  assertEditable(current, 'reminder')
  const patch = definedOnly(stripId(input))
  const updated: LocalReminder = {
    ...current,
    ...patch,
    baseline_at: patch.baseline_at ?? current.baseline_at,
    updated_at: nowISO(),
    sync_state: localState(),
  }
  await db.put('reminders', updated)
  await enqueueOp(
    {
      id: newId(),
      kind: 'update-reminder',
      vehicleId,
      reminderId,
      body: patch,
    },
    { baseRevision: current.server_revision ?? null },
  )
  afterLocalWrite()
  return updated
}

export async function removeLocalReminder(reminderId: string): Promise<void> {
  const db = await openLocalDatabase()
  await db.delete('reminders', reminderId)
}

export async function deleteReminder(
  vehicleId: string,
  reminderId: string,
): Promise<void> {
  if (await apiEnabled()) {
    await reminderApi.deleteReminder(vehicleId, reminderId)
    await removeLocalReminder(reminderId)
    return
  }
  const db = await openLocalDatabase()
  const current = await db.get('reminders', reminderId)
  if (!current || current.vehicle_id !== vehicleId) {
    throw localNotFound('reminder')
  }
  assertEditable(current, 'reminder')
  await removeLocalReminder(reminderId)
  await enqueueOp(
    {
      id: newId(),
      kind: 'delete-reminder',
      vehicleId,
      reminderId,
    },
    { baseRevision: current.server_revision ?? null },
  )
  afterLocalWrite()
}

/* -------------------------------------------------------------------------- */
/* Sync review data                                                            */
/* -------------------------------------------------------------------------- */

/** Every mirrored conflict, newest first (the /sync review queue). */
export async function readLocalConflicts(): Promise<SyncConflict[]> {
  try {
    const db = await openLocalDatabase()
    const conflicts = await db.getAll('conflicts')
    return conflicts.sort((a, b) =>
      a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0,
    )
  } catch {
    return []
  }
}

/**
 * Resolved conflicts still inside the server's 30-day retention window,
 * newest first. Rows older than the persisted `retention_cutoff` are pruned so
 * the local mirror stays bounded between pulls.
 */
export async function readResolvedConflicts(
  databaseName?: string,
): Promise<SyncConflict[]> {
  try {
    const db = await openLocalDatabase(databaseName)
    const cutoffValue = await readSyncMeta<string>(
      SYNC_RETENTION_CUTOFF_KEY,
      databaseName,
    )
    const cutoff = cutoffValue ? Date.parse(cutoffValue) : Number.NaN
    const conflicts = await db.getAll('conflicts')
    const resolved = conflicts.filter(
      (conflict) =>
        conflict.status === 'resolved' && Boolean(conflict.resolved_at),
    )
    const inside = (conflict: SyncConflict): boolean =>
      Number.isNaN(cutoff) ||
      Date.parse(conflict.resolved_at ?? '') >= cutoff

    const kept = resolved.filter(inside)
    const expired = resolved.filter((conflict) => !inside(conflict))
    if (expired.length > 0) {
      const transaction = db.transaction('conflicts', 'readwrite')
      await Promise.all(
        expired.map((conflict) => transaction.store.delete(conflict.id)),
      )
      await transaction.done
    }
    return kept.sort((a, b) =>
      (a.resolved_at ?? '') < (b.resolved_at ?? '')
        ? 1
        : (a.resolved_at ?? '') > (b.resolved_at ?? '')
          ? -1
          : 0,
    )
  } catch {
    return []
  }
}

export type ReviewCounts = {
  conflicts: number
  quarantined: number
  failed: number
  total: number
}

const ZERO_REVIEW_COUNTS: ReviewCounts = {
  conflicts: 0,
  quarantined: 0,
  failed: 0,
  total: 0,
}

/**
 * Records the user can review on `/sync`: open conflicts, quarantined
 * fill-ups, and failed outbox operations. Pass a vehicle id to scope every
 * count to one vehicle (including a vehicle conflict, whose `vehicle_id` is
 * the vehicle itself).
 */
export async function readReviewCounts(
  vehicleId?: string,
  databaseName?: string,
): Promise<ReviewCounts> {
  try {
    const db = await openLocalDatabase(databaseName)
    const [conflicts, outbox] = await Promise.all([
      db.getAll('conflicts'),
      db.getAll('outbox'),
    ])
    const fillUps = vehicleId
      ? await db.getAllFromIndex('fill_ups', 'by_vehicle', vehicleId)
      : await db.getAll('fill_ups')

    const openConflicts = conflicts.filter(
      (conflict) =>
        conflict.status === 'open' &&
        (!vehicleId || conflict.vehicle_id === vehicleId),
    ).length
    const quarantined = fillUps.filter((fillUp) =>
      Boolean(fillUp.quarantined_at),
    ).length
    const failed = outbox.filter(
      (record) =>
        record.status === 'failed' &&
        (!vehicleId || record.vehicle_id === vehicleId),
    ).length

    return {
      conflicts: openConflicts,
      quarantined,
      failed,
      total: openConflicts + quarantined + failed,
    }
  } catch {
    return { ...ZERO_REVIEW_COUNTS }
  }
}

export function readVehicleReviewCounts(
  vehicleId: string,
  databaseName?: string,
): Promise<ReviewCounts> {
  return readReviewCounts(vehicleId, databaseName)
}

/** Fill-ups awaiting out-of-order review across every vehicle. */
export async function readAllQuarantinedFillUps(): Promise<LocalFillUp[]> {
  try {
    const db = await openLocalDatabase()
    const fillUps = await db.getAll('fill_ups')
    return fillUps
      .filter((fillUp) => Boolean(fillUp.quarantined_at))
      .sort((a, b) =>
        a.filled_at === b.filled_at
          ? a.odometer_km - b.odometer_km
          : a.filled_at < b.filled_at
            ? -1
            : 1,
      )
  } catch {
    return []
  }
}

export async function readOutboxRecords(): Promise<OutboxRecord[]> {
  return listOutbox()
}

/** Discard a queued write the user no longer wants to send. */
export async function discardOutboxOperation(id: string): Promise<void> {
  await removeOp(id)
}

/** Put a failed operation back in the pending queue. */
export async function retryOutboxOperation(id: string): Promise<void> {
  await setOutboxStatus(id, 'pending', { attempts: 0, last_error: null })
}

function boundedVehicleText(
  value: string | null | undefined,
  maxLength: number,
): string | null {
  const trimmed = (value ?? '').trim()
  return trimmed ? trimmed.slice(0, maxLength) : null
}

/**
 * Repair legacy imports that created local vehicles the server will reject
 * (for example Fuelio rows with a blank make/model or year 0). Only called
 * before retrying failed writes, and leaves already-valid vehicles untouched.
 */
async function repairVehicleForSync(vehicleId: string): Promise<void> {
  const vehicle = await readLocalVehicle(vehicleId)
  if (!vehicle) {
    return
  }
  const make = boundedVehicleText(vehicle.make, 80)
  const model = boundedVehicleText(vehicle.model, 80)
  const name =
    boundedVehicleText(vehicle.name, 80) ??
    ([make, model].filter(Boolean).join(' ') || 'Imported vehicle')
  const currentYear = new Date().getFullYear()
  const year =
    Number.isInteger(vehicle.year) &&
    vehicle.year >= 1886 &&
    vehicle.year <= currentYear + 1
      ? vehicle.year
      : currentYear
  const startingOdometer =
    vehicle.starting_odometer_km !== null &&
    Number.isFinite(vehicle.starting_odometer_km) &&
    vehicle.starting_odometer_km >= 0
      ? vehicle.starting_odometer_km
      : null
  const repaired: LocalVehicle = {
    ...vehicle,
    name,
    make: make ?? 'Unknown',
    model: model ?? 'Unknown',
    year,
    license_plate: boundedVehicleText(vehicle.license_plate, 32),
    starting_odometer_km: startingOdometer,
    notes: boundedVehicleText(vehicle.notes, 2000),
  }
  if (
    repaired.name === vehicle.name &&
    repaired.make === vehicle.make &&
    repaired.model === vehicle.model &&
    repaired.year === vehicle.year &&
    repaired.license_plate === vehicle.license_plate &&
    repaired.starting_odometer_km === vehicle.starting_odometer_km &&
    repaired.notes === vehicle.notes
  ) {
    return
  }
  await putLocalVehicle({ ...repaired, updated_at: nowISO() })
}

export async function retryFailedOperations(): Promise<void> {
  const records = await listOutbox()
  const failed = records.filter((record) => record.status === 'failed')

  // A failed child usually means its vehicle is missing on the server. That
  // happens when the parent create was dismissed or lost from the queue, so
  // put the vehicle create back before retrying the child operations.
  const existingVehicleCreates = new Set(
    records
      .filter(
        (record) =>
          record.entity === 'vehicle' && record.action === 'create',
      )
      .map((record) => record.entity_id),
  )
  const parentIds = new Set(
    failed
      .filter(
        (record) =>
          record.entity !== 'vehicle' &&
          record.last_error === 'access_revoked',
      )
      .map((record) => record.vehicle_id)
      .filter((id): id is string => id !== null),
  )
  const vehiclesToRepair = new Set(parentIds)
  for (const record of failed) {
    if (record.entity === 'vehicle') {
      vehiclesToRepair.add(record.entity_id)
    }
  }
  for (const vehicleId of vehiclesToRepair) {
    await repairVehicleForSync(vehicleId)
  }
  for (const vehicleId of Array.from(parentIds)) {
    if (existingVehicleCreates.has(vehicleId)) {
      continue
    }
    const vehicle = await readLocalVehicle(vehicleId)
    if (!vehicle) {
      continue
    }
    await enqueueOp({
      id: newId(),
      kind: 'create-vehicle',
      body: {
        id: vehicle.id,
        name: vehicle.name,
        make: vehicle.make,
        model: vehicle.model,
        year: vehicle.year,
        license_plate: vehicle.license_plate,
        starting_odometer_km: vehicle.starting_odometer_km,
        notes: vehicle.notes,
      },
    })
  }

  await Promise.all(failed.map((record) => retryOutboxOperation(record.id)))
}

/** Remove every failed operation from the queue; local records stay put. */
export async function discardFailedOperations(): Promise<number> {
  const records = await listOutbox()
  const failed = records.filter((record) => record.status === 'failed')
  await Promise.all(failed.map((record) => removeOp(record.id)))
  return failed.length
}

/**
 * Retry operations that lost write access only because their vehicle was
 * tombstoned at push time. Used after a conflict review keeps the device's
 * vehicle version (resurrecting it), so the child creates can be replayed.
 */
export async function retryFailedOperationsForVehicles(
  vehicleIds: Iterable<string>,
): Promise<number> {
  const ids = new Set(vehicleIds)
  if (ids.size === 0) {
    return 0
  }
  const records = await listOutbox()
  const targets = records.filter(
    (record) =>
      record.status === 'failed' &&
      record.last_error === 'access_revoked' &&
      record.vehicle_id !== null &&
      ids.has(record.vehicle_id),
  )
  await Promise.all(targets.map((record) => retryOutboxOperation(record.id)))
  return targets.length
}
