import {
  createFillUp,
  createMaintenance,
  createReminder,
  createVehicle,
  listFillUps,
  listMaintenance,
  listReminders,
  listVehicles,
  restoreVehicle,
  updateFillUp,
  updateMaintenance,
  updateReminder,
  updateVehicle,
  archiveVehicle,
} from '../data/repository'
import { saveAttachment } from '../data/attachments'
import { openLocalDatabase } from '../local/db'
import type {
  LocalAttachment,
  LocalFillUp,
  LocalMaintenanceRecord,
  LocalReminder,
  LocalVehicle,
} from '../local/types'
import { serializeFullCsv } from '../import-export/csv'
import {
  canShareBlob,
  downloadBlob,
  shareBlob,
} from '../import-export/download'
import { recordBackupExport } from '../data/backup-status'
import { todayISO } from '../dates'
import { IN_MEMORY_BACKUP_LIMIT_BYTES } from './constants'
import { readBlobBytes } from './blob'
import { isIos } from '../pwa/install'

type RecordsSnapshot = {
  version: 1
  exported_at: string
  vehicles: LocalVehicle[]
  fillUps: LocalFillUp[]
  maintenance: LocalMaintenanceRecord[]
  reminders: LocalReminder[]
}

type ManifestAttachment = Omit<
  LocalAttachment,
  'thumbnail_data' | 'thumbnail_type'
> & {
  file: string
  thumbnail: string | null
  thumbnail_type: string | null
}

type AttachmentManifest = {
  version: 1
  exported_at: string
  attachments: ManifestAttachment[]
}

export type BackupProgress = (message: string) => void

export type BackupResult = {
  filename: string
  bytes: number
  attachments: number
  vehicles: number
  destination: 'saved' | 'downloaded' | 'shared'
}

export class BackupTooLargeError extends Error {
  readonly totalBytes: number
  constructor(totalBytes: number) {
    super(
      'This backup is larger than 250 MB and this browser cannot save directly to disk. Choose one vehicle to export instead.',
    )
    this.name = 'BackupTooLargeError'
    this.totalBytes = totalBytes
  }
}

type BackupWritable = {
  write: (data: Blob) => Promise<void>
  close: () => Promise<void>
}

type PickerWindow = Window & {
  showSaveFilePicker?: (options: {
    suggestedName?: string
    types?: { description?: string; accept: Record<string, string[]> }[]
  }) => Promise<{
    createWritable: () => Promise<BackupWritable>
  }>
}

function extensionFor(mime: string): string {
  switch (mime) {
    case 'image/png':
      return 'png'
    case 'image/webp':
      return 'webp'
    case 'application/pdf':
      return 'pdf'
    default:
      return 'jpg'
  }
}

function filenameFor(vehicleName: string | null): string {
  const suffix = vehicleName
    ? `-${vehicleName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`
    : ''
  return `odojournal-archive-${todayISO()}${suffix}.zip`
}

async function readSnapshot(vehicleId: string | null): Promise<{
  records: RecordsSnapshot
  attachments: LocalAttachment[]
  files: Map<string, { data: ArrayBuffer; type: string }>
  csv: string
  vehicleName: string | null
}> {
  const db = await openLocalDatabase()
  const [vehicles, fillUps, maintenance, reminders, allAttachments, allFiles] =
    await Promise.all([
      db.getAll('vehicles'),
      db.getAll('fill_ups'),
      db.getAll('maintenance'),
      db.getAll('reminders'),
      db.getAll('attachments'),
      db.getAll('attachment_files'),
    ])

  const selectedVehicles = vehicleId
    ? vehicles.filter((vehicle) => vehicle.id === vehicleId)
    : vehicles
  const vehicleIds = new Set(selectedVehicles.map((vehicle) => vehicle.id))
  const selectedFillUps = fillUps.filter((fillUp) =>
    vehicleIds.has(fillUp.vehicle_id),
  )
  const selectedMaintenance = maintenance.filter((record) =>
    vehicleIds.has(record.vehicle_id),
  )
  const selectedReminders = reminders.filter((reminder) =>
    vehicleIds.has(reminder.vehicle_id),
  )
  const selectedAttachments = allAttachments.filter(
    (attachment) =>
      !attachment.deleted_at && vehicleIds.has(attachment.vehicle_id),
  )
  const selectedHashes = new Set(
    selectedAttachments.map((attachment) => attachment.sha256),
  )
  const files = new Map(
    allFiles
      .filter((file) => selectedHashes.has(file.sha256))
      .map((file) => [
        file.sha256,
        { data: file.data, type: file.type },
      ]),
  )

  return {
    records: {
      version: 1,
      exported_at: new Date().toISOString(),
      vehicles: selectedVehicles,
      fillUps: selectedFillUps,
      maintenance: selectedMaintenance,
      reminders: selectedReminders,
    },
    attachments: selectedAttachments,
    files,
    csv: serializeFullCsv(
      selectedVehicles.map((vehicle) => ({
        vehicle,
        fillUps: selectedFillUps.filter(
          (fillUp) => fillUp.vehicle_id === vehicle.id,
        ),
      })),
    ),
    vehicleName:
      vehicleId !== null ? (selectedVehicles[0]?.name ?? null) : null,
  }
}

async function buildZip(
  vehicleId: string | null,
  onProgress?: BackupProgress,
): Promise<{
  blob: Blob
  filename: string
  records: RecordsSnapshot
  attachments: LocalAttachment[]
}> {
  onProgress?.('Reading records and attachments…')
  const snapshot = await readSnapshot(vehicleId)
  const totalBytes = Array.from(snapshot.files.values()).reduce(
    (sum, file) => sum + file.data.byteLength,
    0,
  )
  // The archive is assembled in memory in stage 1, so a very large full
  // workspace needs the per-vehicle fallback even when direct saving exists.
  if (totalBytes > IN_MEMORY_BACKUP_LIMIT_BYTES && vehicleId === null) {
    throw new BackupTooLargeError(totalBytes)
  }

  const fflate = await import('fflate')
  const data: Record<string, Uint8Array> = {
    'odojournal-export.csv': fflate.strToU8(snapshot.csv),
    'records.json': fflate.strToU8(
      JSON.stringify(snapshot.records, null, 2),
    ),
  }

  const manifest: AttachmentManifest = {
    version: 1,
    exported_at: snapshot.records.exported_at,
    attachments: snapshot.attachments.map((attachment) => {
      const { thumbnail_data, thumbnail_type, ...metadata } = attachment
      const ext = extensionFor(attachment.mime_type)
      return {
        ...metadata,
        file: `attachments/${attachment.sha256}.${ext}`,
        thumbnail: thumbnail_data
          ? `thumbnails/${attachment.id}.${extensionFor(thumbnail_type ?? 'image/webp')}`
          : null,
        thumbnail_type: thumbnail_data ? (thumbnail_type ?? 'image/webp') : null,
      }
    }),
  }
  data['attachments.json'] = fflate.strToU8(JSON.stringify(manifest, null, 2))

  for (const [sha256, file] of Array.from(snapshot.files.entries())) {
    data[`attachments/${sha256}.${extensionFor(file.type)}`] = new Uint8Array(
      file.data,
    )
  }
  for (const attachment of snapshot.attachments) {
    if (!attachment.thumbnail_data) {
      continue
    }
    data[
      `thumbnails/${attachment.id}.${extensionFor(attachment.thumbnail_type ?? 'image/webp')}`
    ] = new Uint8Array(attachment.thumbnail_data)
  }

  onProgress?.('Compressing backup…')
  const zipped = await new Promise<Uint8Array>((resolve, reject) => {
    fflate.zip(data, { level: 1 }, (error, output) => {
      if (error) {
        reject(error)
      } else {
        resolve(output)
      }
    })
  })

  return {
    // fflate returns a typed array backed by a plain ArrayBuffer; the DOM
    // typing widens it to ArrayBufferLike, so assert the valid BlobPart.
    blob: new Blob([zipped as unknown as BlobPart], {
      type: 'application/zip',
    }),
    filename: filenameFor(snapshot.vehicleName),
    records: snapshot.records,
    attachments: snapshot.attachments,
  }
}

/** Build the backup archive without saving or downloading it. */
export async function buildBackupFile(
  vehicleId: string | null = null,
  onProgress?: BackupProgress,
): Promise<{
  blob: Blob
  filename: string
  records: RecordsSnapshot
  attachments: LocalAttachment[]
}> {
  return buildZip(vehicleId, onProgress)
}

/**
 * Build and save a backup. Where the browser exposes the File System Access
 * API the user is asked where to save and the zip is written there; otherwise
 * a normal download is used. A full backup above the in-memory limit needs
 * direct-to-disk saving or a per-vehicle export.
 */
export async function exportBackup(options: {
  vehicleId?: string | null
  onProgress?: BackupProgress
} = {}): Promise<BackupResult> {
  const vehicleId = options.vehicleId ?? null
  const filename = filenameFor(null)

  // Ask for the destination first, while the click still counts as a user
  // gesture. The archive itself is built afterwards.
  const picker = (window as PickerWindow).showSaveFilePicker
  let destination: 'saved' | 'downloaded' | 'shared' = 'downloaded'
  let writable: BackupWritable | null = null

  if (typeof picker === 'function') {
    try {
      const handle = await picker({
        suggestedName: filename,
        types: [
          {
            description: 'OdoJournal backup',
            accept: { 'application/zip': ['.zip'] },
          },
        ],
      })
      writable = await handle.createWritable()
      destination = 'saved'
    } catch (error) {
      if ((error as { name?: string } | null)?.name === 'AbortError') {
        throw error
      }
      // A denied or unavailable picker falls back to a normal download.
      destination = 'downloaded'
    }
  }

  const built = await buildZip(vehicleId, options.onProgress)

  if (destination === 'saved' && writable) {
    options.onProgress?.('Saving backup…')
    await writable.write(built.blob)
    await writable.close()
  } else if (isIos() && canShareBlob(built.blob, built.filename)) {
    options.onProgress?.('Opening share sheet…')
    try {
      await shareBlob(built.blob, built.filename)
      destination = 'shared'
    } catch (error) {
      if ((error as { name?: string } | null)?.name === 'AbortError') {
        throw error
      }
      options.onProgress?.('Downloading backup…')
      downloadBlob(built.blob, built.filename)
    }
  } else {
    options.onProgress?.('Downloading backup…')
    downloadBlob(built.blob, built.filename)
  }

  if (vehicleId === null) {
    await recordBackupExport({
      filename: built.filename,
      bytes: built.blob.size,
    })
  }

  return {
    filename: built.filename,
    bytes: built.blob.size,
    attachments: built.attachments.length,
    vehicles: built.records.vehicles.length,
    destination,
  }
}

export type RestoreSummary = {
  vehicles: number
  fillUps: number
  maintenance: number
  reminders: number
  attachments: number
  failures: string[]
}

type RestoreRecords = {
  vehicles: LocalVehicle[]
  fillUps: LocalFillUp[]
  maintenance: LocalMaintenanceRecord[]
  reminders: LocalReminder[]
}

async function restoreRecords(
  records: RestoreRecords,
  summary: RestoreSummary,
  progress?: BackupProgress,
): Promise<void> {
  progress?.('Restoring vehicles…')
  const existingVehicles = new Map(
    (await listVehicles('all')).map((vehicle) => [vehicle.id, vehicle]),
  )
  const vehicleIds = new Set(existingVehicles.keys())

  for (const vehicle of records.vehicles) {
    try {
      const input = {
        name: vehicle.name,
        make: vehicle.make,
        model: vehicle.model,
        year: vehicle.year,
        license_plate: vehicle.license_plate,
        starting_odometer_km: vehicle.starting_odometer_km,
        notes: vehicle.notes,
      }
      const existing = existingVehicles.get(vehicle.id)
      if (existing) {
        await updateVehicle(vehicle.id, input)
        if (vehicle.archived_at && !existing.archived_at) {
          await archiveVehicle(vehicle.id)
        } else if (!vehicle.archived_at && existing.archived_at) {
          await restoreVehicle(vehicle.id)
        }
      } else {
        await createVehicle({ id: vehicle.id, ...input })
        if (vehicle.archived_at) {
          await archiveVehicle(vehicle.id)
        }
      }
      vehicleIds.add(vehicle.id)
      summary.vehicles += 1
    } catch (error) {
      summary.failures.push(
        `Vehicle ${vehicle.name}: ${error instanceof Error ? error.message : 'failed'}`,
      )
    }
  }

  progress?.('Restoring fill-ups…')
  for (const fillUp of records.fillUps) {
    if (!vehicleIds.has(fillUp.vehicle_id)) {
      continue
    }
    try {
      const existing = await listFillUps(fillUp.vehicle_id, {
        includeQuarantined: true,
      })
      const payload = {
        filled_at: fillUp.filled_at,
        odometer_km: fillUp.odometer_km,
        volume_l: fillUp.volume_l,
        price_per_liter: fillUp.price_per_liter,
        is_partial: fillUp.is_partial,
        station: fillUp.station,
        notes: fillUp.notes,
      }
      if (existing.some((entry) => entry.id === fillUp.id)) {
        await updateFillUp(fillUp.vehicle_id, fillUp.id, payload)
      } else {
        await createFillUp(fillUp.vehicle_id, { id: fillUp.id, ...payload })
      }
      summary.fillUps += 1
    } catch (error) {
      summary.failures.push(
        `Fill-up ${fillUp.filled_at}: ${error instanceof Error ? error.message : 'failed'}`,
      )
    }
  }

  progress?.('Restoring maintenance…')
  for (const record of records.maintenance) {
    if (!vehicleIds.has(record.vehicle_id)) {
      continue
    }
    try {
      const existing = await listMaintenance(record.vehicle_id)
      const payload = {
        service_type: record.service_type,
        service_types: record.service_types ?? [record.service_type],
        performed_at: record.performed_at,
        odometer_km: record.odometer_km,
        cost: record.cost,
        vendor: record.vendor,
        notes: record.notes,
        items: record.items.map((item) => ({
          name: item.name,
          cost: item.cost,
        })),
      }
      if (existing.some((entry) => entry.id === record.id)) {
        await updateMaintenance(record.vehicle_id, record.id, payload)
      } else {
        await createMaintenance(record.vehicle_id, {
          id: record.id,
          ...payload,
        })
      }
      summary.maintenance += 1
    } catch (error) {
      summary.failures.push(
        `Maintenance ${record.performed_at}: ${error instanceof Error ? error.message : 'failed'}`,
      )
    }
  }

  progress?.('Restoring reminders…')
  for (const reminder of records.reminders) {
    if (!vehicleIds.has(reminder.vehicle_id)) {
      continue
    }
    try {
      const existing = await listReminders(reminder.vehicle_id)
      const payload = {
        service_type: reminder.service_type,
        interval_days: reminder.interval_days,
        interval_km: reminder.interval_km,
        due_on: reminder.due_on,
        baseline_at: reminder.baseline_at,
        baseline_odometer_km: reminder.baseline_odometer_km,
      }
      if (existing.some((entry) => entry.id === reminder.id)) {
        await updateReminder(reminder.vehicle_id, reminder.id, payload)
      } else {
        await createReminder(reminder.vehicle_id, {
          id: reminder.id,
          ...payload,
        })
      }
      summary.reminders += 1
    } catch (error) {
      summary.failures.push(
        `Reminder ${reminder.service_type}: ${error instanceof Error ? error.message : 'failed'}`,
      )
    }
  }
}

export type BackupInspection = {
  exportedAt: string | null
  vehicles: number
  fillUps: number
  maintenance: number
  reminders: number
  attachments: number
}

type ArchiveRecords = {
  version?: number
  exported_at?: string
  vehicles?: LocalVehicle[]
  fillUps?: LocalFillUp[]
  maintenance?: LocalMaintenanceRecord[]
  reminders?: LocalReminder[]
}

async function readArchive(file: File): Promise<{
  fflate: typeof import('fflate')
  entries: import('fflate').Unzipped
  records: ArchiveRecords
}> {
  const fflate = await import('fflate')
  let entries: import('fflate').Unzipped
  try {
    entries = fflate.unzipSync(await readBlobBytes(file))
  } catch {
    throw new Error('This file is not a readable OdoJournal archive.')
  }
  const recordsBytes = entries['records.json']
  if (!recordsBytes) {
    throw new Error('This file is not an OdoJournal archive: records.json is missing.')
  }
  let records: ArchiveRecords
  try {
    records = JSON.parse(fflate.strFromU8(recordsBytes)) as ArchiveRecords
  } catch {
    throw new Error('This OdoJournal archive has unreadable records.')
  }
  if (records.version !== 1) {
    throw new Error('This archive was made by an unsupported version of OdoJournal.')
  }
  return { fflate, entries, records }
}

/** Read an archive's manifest and counts without changing local data. */
export async function inspectBackup(file: File): Promise<BackupInspection> {
  const { fflate, entries, records } = await readArchive(file)
  let attachments = 0
  const manifestBytes = entries['attachments.json']
  if (manifestBytes) {
    let manifest: AttachmentManifest
    try {
      manifest = JSON.parse(fflate.strFromU8(manifestBytes)) as AttachmentManifest
    } catch {
      throw new Error('This OdoJournal archive has an unreadable attachment manifest.')
    }
    if (manifest.version !== 1) {
      throw new Error(
        'The attachment manifest was made by an unsupported version of OdoJournal.',
      )
    }
    attachments = manifest.attachments?.length ?? 0
  }
  return {
    exportedAt: records.exported_at ?? null,
    vehicles: records.vehicles?.length ?? 0,
    fillUps: records.fillUps?.length ?? 0,
    maintenance: records.maintenance?.length ?? 0,
    reminders: records.reminders?.length ?? 0,
    attachments,
  }
}

/** Restore records and attachments from a backup ZIP into this workspace. */
export async function restoreBackup(
  file: File,
  progress?: BackupProgress,
): Promise<RestoreSummary> {
  progress?.('Reading archive…')
  const { fflate, entries, records } = await readArchive(file)

  const summary: RestoreSummary = {
    vehicles: 0,
    fillUps: 0,
    maintenance: 0,
    reminders: 0,
    attachments: 0,
    failures: [],
  }
  await restoreRecords(
    {
      vehicles: records.vehicles ?? [],
      fillUps: records.fillUps ?? [],
      maintenance: records.maintenance ?? [],
      reminders: records.reminders ?? [],
    },
    summary,
    progress,
  )

  const manifestBytes = entries['attachments.json']
  if (manifestBytes) {
    const manifest = JSON.parse(fflate.strFromU8(manifestBytes)) as AttachmentManifest
    if (manifest.version !== 1) {
      throw new Error(
        'The attachment manifest was made by an unsupported version of OdoJournal.',
      )
    }
    progress?.('Restoring attachments…')
    const db = await openLocalDatabase()
    const [vehicles, fillUps, maintenance] = await Promise.all([
      db.getAll('vehicles'),
      db.getAll('fill_ups'),
      db.getAll('maintenance'),
    ])
    const parents = {
      vehicle: new Set(vehicles.map((vehicle) => vehicle.id)),
      fill_up: new Set(fillUps.map((fillUp) => fillUp.id)),
      maintenance: new Set(maintenance.map((record) => record.id)),
    }

    for (const entry of manifest.attachments) {
      if (!parents[entry.entity_type].has(entry.entity_id)) {
        summary.failures.push(
          `Attachment ${entry.filename}: its record is not in this workspace.`,
        )
        continue
      }
      const fileBytes = entries[entry.file]
      if (!fileBytes) {
        summary.failures.push(`Attachment ${entry.filename}: file is missing.`)
        continue
      }
      try {
        const blob = new Blob([fileBytes], { type: entry.mime_type })
        const thumbnailBytes = entry.thumbnail
          ? entries[entry.thumbnail]
          : undefined
        const thumbnail = thumbnailBytes
          ? new Blob([thumbnailBytes], {
              type: entry.thumbnail_type ?? 'image/webp',
            })
          : null
        await saveAttachment({
          vehicleId: entry.vehicle_id,
          entityType: entry.entity_type,
          entityId: entry.entity_id,
          kind: entry.kind,
          filename: entry.filename,
          caption: entry.caption,
          mimeType: entry.mime_type,
          blob,
          sha256: entry.sha256,
          width: entry.width,
          height: entry.height,
          thumbnail,
        })
        summary.attachments += 1
      } catch (error) {
        summary.failures.push(
          `Attachment ${entry.filename}: ${error instanceof Error ? error.message : 'failed'}`,
        )
      }
    }
  }

  return summary
}
