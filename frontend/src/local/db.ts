import {
  deleteDB,
  openDB,
  type DBSchema,
  type IDBPDatabase,
} from 'idb'

import { getCurrentUserId } from '../auth/session'
import {
  LocalStorageError,
  STORAGE_UNAVAILABLE_MESSAGE,
  toLocalStorageError,
} from './storage-error'
import type {
  AttachmentFile,
  LocalAttachment,
  LocalFillUp,
  LocalMaintenanceRecord,
  LocalReminder,
  LocalVehicle,
  OutboxRecord,
  QuarantinedRecord,
  SyncConflict,
} from './types'
import { loadWorkspaceMode } from './workspace'

/** Bump when an object store or index changes; add a migration below. */
export const LOCAL_DB_VERSION = 2

export const LOCAL_DB_PREFIX = 'odojournal.workspace'

/** Former database namespaces, copied forward on first open. */
const LEGACY_DB_PREFIXES = ['mawter.workspace', 'driveiq.workspace']

export type LocalStoreName =
  | 'vehicles'
  | 'fill_ups'
  | 'maintenance'
  | 'reminders'
  | 'outbox'
  | 'meta'
  | 'conflicts'
  | 'quarantine'
  | 'attachments'
  | 'attachment_files'

export type MetaRecord = {
  key: string
  value: unknown
}

export interface OdoJournalDB extends DBSchema {
  vehicles: {
    key: string
    value: LocalVehicle
    indexes: { 'by_updated': string }
  }
  fill_ups: {
    key: string
    value: LocalFillUp
    indexes: { 'by_vehicle': string }
  }
  maintenance: {
    key: string
    value: LocalMaintenanceRecord
    indexes: { 'by_vehicle': string }
  }
  reminders: {
    key: string
    value: LocalReminder
    indexes: { 'by_vehicle': string }
  }
  outbox: {
    key: number
    value: OutboxRecord
    indexes: { 'by_created': string }
  }
  meta: {
    key: string
    value: MetaRecord
  }
  conflicts: {
    key: string
    value: SyncConflict
  }
  quarantine: {
    key: string
    value: QuarantinedRecord
  }
  attachments: {
    key: string
    value: LocalAttachment
    indexes: {
      by_vehicle: string
      by_entity: [string, string]
      by_sha: string
      by_created: string
    }
  }
  attachment_files: {
    key: string
    value: AttachmentFile
  }
}

export const ENTITY_STORES = [
  'vehicles',
  'fill_ups',
  'maintenance',
  'reminders',
] as const

export const ALL_STORES: LocalStoreName[] = [
  ...ENTITY_STORES,
  'outbox',
  'meta',
  'conflicts',
  'quarantine',
  'attachments',
  'attachment_files',
]

type Upgrade = (db: IDBPDatabase<OdoJournalDB>, oldVersion: number) => void

/**
 * Explicit, ordered migrations. Version 1 creates every store the local
 * workspace needs, including the sync-facing stores that stay empty until the
 * server sync phases land.
 */
const MIGRATIONS: Upgrade[] = [
  (db, oldVersion) => {
    if (oldVersion >= 1) {
      return
    }
    const vehicles = db.createObjectStore('vehicles', { keyPath: 'id' })
    vehicles.createIndex('by_updated', 'updated_at')

    const fillUps = db.createObjectStore('fill_ups', { keyPath: 'id' })
    fillUps.createIndex('by_vehicle', 'vehicle_id')

    const maintenance = db.createObjectStore('maintenance', { keyPath: 'id' })
    maintenance.createIndex('by_vehicle', 'vehicle_id')

    const reminders = db.createObjectStore('reminders', { keyPath: 'id' })
    reminders.createIndex('by_vehicle', 'vehicle_id')

    const outbox = db.createObjectStore('outbox', {
      keyPath: 'seq',
      autoIncrement: true,
    })
    outbox.createIndex('by_created', 'created_at')

    db.createObjectStore('meta', { keyPath: 'key' })
    db.createObjectStore('conflicts', { keyPath: 'id' })
    db.createObjectStore('quarantine', { keyPath: 'id' })
  },
  (db, oldVersion) => {
    if (oldVersion >= 2) {
      return
    }
    const attachments = db.createObjectStore('attachments', { keyPath: 'id' })
    attachments.createIndex('by_vehicle', 'vehicle_id')
    attachments.createIndex('by_entity', ['entity_type', 'entity_id'])
    attachments.createIndex('by_sha', 'sha256')
    attachments.createIndex('by_created', 'created_at')
    db.createObjectStore('attachment_files', { keyPath: 'sha256' })
  },
]

function upgrade(
  db: IDBPDatabase<OdoJournalDB>,
  oldVersion: number,
): void {
  for (const migrate of MIGRATIONS) {
    migrate(db, oldVersion)
  }
}

/** The account database for a user id, also used when clearing on sign-out. */
export function accountDatabaseName(userId: string | null): string {
  return userId
    ? `${LOCAL_DB_PREFIX}.account.${userId}`
    : `${LOCAL_DB_PREFIX}.account.anonymous`
}

/** The on-device workspace database, independent of the signed-in user. */
export function localDatabaseName(): string {
  return `${LOCAL_DB_PREFIX}.local`
}

/**
 * Local-only workspaces and account workspaces never share tables, so a
 * sign-out or account switch cannot expose another user's records. The
 * workspace mode is read at call time to follow the first-launch choice and
 * test setup.
 */
export function currentDatabaseName(): string {
  if (loadWorkspaceMode() === 'local') {
    return localDatabaseName()
  }
  return accountDatabaseName(getCurrentUserId())
}

const connections = new Map<string, Promise<IDBPDatabase<OdoJournalDB>>>()

type DatabaseFactory = IDBFactory & {
  databases?: () => Promise<IDBDatabaseInfo[]>
}

const legacyMigrations = new Map<string, Promise<void>>()

function legacyDatabaseNames(name: string): string[] {
  if (!name.startsWith(LOCAL_DB_PREFIX)) {
    return []
  }
  const suffix = name.slice(LOCAL_DB_PREFIX.length)
  return LEGACY_DB_PREFIXES.map((prefix) => `${prefix}${suffix}`)
}

async function listDatabaseNames(): Promise<Set<string> | null> {
  if (typeof indexedDB === 'undefined') {
    return null
  }
  const factory = indexedDB as DatabaseFactory
  if (typeof factory.databases !== 'function') {
    return null
  }
  try {
    const databases = await factory.databases()
    return new Set(
      databases
        .map((database) => database.name)
        .filter((name): name is string => Boolean(name)),
    )
  } catch {
    return null
  }
}

function isLocalStore(name: string): name is LocalStoreName {
  return (ALL_STORES as readonly string[]).includes(name)
}

/** Copy every known store from a legacy database, then remove the old one. */
async function copyLegacyDatabase(
  newName: string,
  oldName: string,
): Promise<void> {
  let oldDb: IDBPDatabase<OdoJournalDB> | undefined
  let newDb: IDBPDatabase<OdoJournalDB> | undefined
  let copied = false
  try {
    oldDb = await openDB<OdoJournalDB>(oldName)
    const storeNames = Array.from(oldDb.objectStoreNames).filter(isLocalStore)
    if (storeNames.length === 0) {
      return
    }
    copied = true
    newDb = await openDB<OdoJournalDB>(newName, LOCAL_DB_VERSION, { upgrade })
    for (const storeName of storeNames) {
      const rows = await oldDb.getAll(storeName)
      if (rows.length === 0) {
        continue
      }
      const transaction = newDb.transaction(storeName, 'readwrite')
      await Promise.all(
        rows.map((row) =>
          (
            transaction.store as unknown as {
              put(value: unknown): Promise<unknown>
            }
          ).put(row),
        ),
      )
      await transaction.done
    }
    oldDb.close()
    oldDb = undefined
    newDb.close()
    newDb = undefined
  } finally {
    oldDb?.close()
    newDb?.close()
  }
  if (copied) {
    try {
      await deleteDB(oldName)
    } catch {
      // The copy succeeded; a locked old database can be removed later.
    }
  }
}

function migrateLegacyDatabase(name: string): Promise<void> {
  const oldNames = legacyDatabaseNames(name)
  if (oldNames.length === 0) {
    return Promise.resolve()
  }
  const existing = legacyMigrations.get(name)
  if (existing) {
    return existing
  }
  const work = (async () => {
    const names = await listDatabaseNames()
    if (!names || names.has(name)) {
      return
    }
    // Prefer the most recent former name when more than one legacy DB exists.
    const oldName = oldNames.find((candidate) => names.has(candidate))
    if (!oldName) {
      return
    }
    try {
      await copyLegacyDatabase(name, oldName)
    } catch {
      // Leave the legacy database intact and start clean rather than serving
      // a partially copied store. A later launch retries.
      try {
        await deleteDB(name)
      } catch {
        // Nothing else to do.
      }
    }
  })()
  legacyMigrations.set(name, work)
  return work
}

/** Open (or reuse) the IndexedDB database for the current workspace. */
export function openLocalDatabase(
  name: string = currentDatabaseName(),
): Promise<IDBPDatabase<OdoJournalDB>> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new LocalStorageError(STORAGE_UNAVAILABLE_MESSAGE))
  }
  const existing = connections.get(name)
  if (existing) {
    return existing
  }
  const promise = migrateLegacyDatabase(name)
    .then(() =>
      openDB<OdoJournalDB>(name, LOCAL_DB_VERSION, {
        upgrade,
        blocked() {
          // A stale connection in another tab must not wedge writes here.
        },
        blocking() {
          // Close this connection so another tab's schema upgrade can proceed.
          void closeLocalDatabase(name)
        },
        terminated() {
          connections.delete(name)
        },
      }),
    )
    .catch((error: unknown) => {
      // Do not cache a failed open forever; a later retry may succeed after
      // the user leaves private browsing or allows site data.
      connections.delete(name)
      throw toLocalStorageError(error)
    })
  connections.set(name, promise)
  return promise
}

/** Close the cached connection for a database name. */
export async function closeLocalDatabase(
  name: string = currentDatabaseName(),
): Promise<void> {
  const promise = connections.get(name)
  if (!promise) {
    return
  }
  connections.delete(name)
  try {
    const db = await promise
    db.close()
  } catch {
    // A failed open has nothing to close.
  }
}

/** Delete one workspace database (used by the sign-out delete choice). */
export async function deleteLocalDatabase(
  name: string = currentDatabaseName(),
): Promise<void> {
  await closeLocalDatabase(name)
  const legacyNames = legacyDatabaseNames(name)
  try {
    await deleteDB(name)
  } catch {
    // Deleting a database that does not exist is a no-op.
  }
  for (const legacyName of legacyNames) {
    try {
      await deleteDB(legacyName)
    } catch {
      // A database that was already copied forward does not exist here.
    }
  }
}

/** Remove every record from a workspace without removing the schema. */
export async function clearLocalDatabase(
  name: string = currentDatabaseName(),
): Promise<void> {
  const db = await openLocalDatabase(name)
  const transaction = db.transaction(ALL_STORES, 'readwrite')
  await Promise.all(
    ALL_STORES.map((store) => transaction.objectStore(store).clear()),
  )
  await transaction.done
}

/**
 * Test helper: close and delete every OdoJournal workspace database. Browser
 * tests use fake-indexeddb, whose `databases()` support mirrors the web API.
 */
export async function deleteAllLocalDatabases(): Promise<void> {
  for (const promise of Array.from(connections.values())) {
    try {
      const db = await promise
      db.close()
    } catch {
      // Ignore databases that failed to open.
    }
  }
  connections.clear()
  legacyMigrations.clear()

  if (
    typeof indexedDB === 'undefined' ||
    typeof (indexedDB as IDBFactory & {
      databases?: () => Promise<IDBDatabaseInfo[]>
    }).databases !== 'function'
  ) {
    return
  }

  const databases = await (
    indexedDB as IDBFactory & {
      databases: () => Promise<IDBDatabaseInfo[]>
    }
  ).databases()
  await Promise.all(
    databases
      .filter((database) => {
        const name = database.name
        return (
          name?.startsWith(LOCAL_DB_PREFIX) ||
          LEGACY_DB_PREFIXES.some((prefix) => name?.startsWith(prefix))
        )
      })
      .map((database) => deleteDB(database.name as string)),
  )
}
