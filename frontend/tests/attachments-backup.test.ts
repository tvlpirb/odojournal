import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { unzipSync, strFromU8 } from 'fflate'

import {
  buildBackupFile,
  exportBackup,
  inspectBackup,
  restoreBackup,
} from '../src/attachments/backup'
import { readBlobBytes } from '../src/attachments/blob'
import { sha256Hex } from '../src/attachments/hash'
import {
  createFillUp,
  createMaintenance,
  createReminder,
  createVehicle,
  listFillUps,
  listMaintenance,
  listReminders,
  listVehicles,
} from '../src/data/repository'
import {
  getAttachmentFile,
  listAttachmentsForVehicle,
  saveAttachment,
} from '../src/data/attachments'
import { readBackupConfidence } from '../src/data/backup-status'
import { deleteAllLocalDatabases } from '../src/local/db'
import {
  clearWorkspaceMode,
  saveWorkspaceMode,
} from '../src/local/workspace'

function bytes(...values: number[]): ArrayBuffer {
  return new Uint8Array(values).buffer
}

function receipt(): Blob {
  return new Blob([bytes(0xff, 0xd8, 0xff, 0xe0, 10, 20, 30, 40, 50)])
}

async function seed() {
  const vehicle = await createVehicle({
    id: 'v1',
    name: 'Civic',
    make: 'Honda',
    model: 'Civic',
    year: 2021,
    license_plate: null,
    starting_odometer_km: 1000,
    notes: null,
  })
  await createFillUp(vehicle.id, {
    id: 'f1',
    filled_at: '2026-12-01T10:00:00',
    odometer_km: 1200,
    volume_l: 40,
    price_per_liter: 1.5,
    is_partial: false,
    station: null,
    notes: null,
  })
  await createMaintenance(vehicle.id, {
    id: 'm1',
    service_type: 'oil_change',
    service_types: ['oil_change'],
    performed_at: '2026-11-20',
    odometer_km: 1150,
    cost: 120,
    vendor: null,
    notes: null,
    items: [{ name: 'Oil', cost: 120 }],
  })
  await createReminder(vehicle.id, {
    id: 'r1',
    service_type: 'oil_change',
    interval_days: 365,
    interval_km: null,
    due_on: null,
    baseline_at: '2026-11-20',
    baseline_odometer_km: 1150,
  })
  const blob = receipt()
  const sha256 = await sha256Hex(blob)
  await saveAttachment({
    vehicleId: vehicle.id,
    entityType: 'fill_up',
    entityId: 'f1',
    kind: 'receipt',
    filename: 'receipt.jpg',
    caption: 'Fuel receipt',
    mimeType: 'image/jpeg',
    blob,
    sha256,
    width: 800,
    height: 1200,
    thumbnail: new Blob([bytes(1, 2, 3)], { type: 'image/webp' }),
  })
  return { vehicle, blob, sha256 }
}

const originalUserAgent = navigator.userAgent
const originalCreateObjectURL = URL.createObjectURL
const originalRevokeObjectURL = URL.revokeObjectURL

beforeEach(async () => {
  localStorage.clear()
  saveWorkspaceMode('local')
  await deleteAllLocalDatabases()
})

afterEach(async () => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    value: originalUserAgent,
  })
  Reflect.deleteProperty(navigator, 'canShare')
  Reflect.deleteProperty(navigator, 'share')
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: originalCreateObjectURL,
  })
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: originalRevokeObjectURL,
  })
  clearWorkspaceMode()
  localStorage.clear()
  await deleteAllLocalDatabases()
})

describe('backup export', () => {
  it('includes the CSV, records, manifest, files, and thumbnails', async () => {
    const { sha256 } = await seed()
    const built = await buildBackupFile()
    const entries = unzipSync(await readBlobBytes(built.blob))

    expect(built.filename).toMatch(/^odojournal-archive-\d{4}-\d{2}-\d{2}\.zip$/)
    expect(Object.keys(entries)).toEqual(
      expect.arrayContaining([
        'odojournal-export.csv',
        'records.json',
        'attachments.json',
        `attachments/${sha256}.jpg`,
      ]),
    )
    expect(
      Object.keys(entries).some((key) => key.startsWith('thumbnails/')),
    ).toBe(true)

    const records = JSON.parse(strFromU8(entries['records.json']!)) as {
      vehicles: { id: string }[]
      maintenance: { id: string }[]
      reminders: { id: string }[]
    }
    expect(records.vehicles[0]?.id).toBe('v1')
    expect(records.maintenance[0]?.id).toBe('m1')
    expect(records.reminders[0]?.id).toBe('r1')

    const manifest = JSON.parse(strFromU8(entries['attachments.json']!)) as {
      version: number
      attachments: {
        caption: string
        file: string
        sha256: string
        thumbnail: string | null
      }[]
    }
    expect(manifest.version).toBe(1)
    expect(manifest.attachments[0]).toMatchObject({
      caption: 'Fuel receipt',
      sha256,
      file: `attachments/${sha256}.jpg`,
    })
    expect(manifest.attachments[0]?.thumbnail).toMatch(/^thumbnails\//)

    const csv = strFromU8(entries['odojournal-export.csv']!)
    expect(csv).toContain('## Vehicle')
    expect(csv).toContain('Civic')
  })

  it('can scope a backup to one vehicle', async () => {
    await seed()
    const second = await createVehicle({
      name: 'Corolla',
      make: 'Toyota',
      model: 'Corolla',
      year: 2020,
      license_plate: null,
      starting_odometer_km: null,
      notes: null,
    })
    const built = await buildBackupFile(second.id)
    const entries = unzipSync(await readBlobBytes(built.blob))
    const records = JSON.parse(strFromU8(entries['records.json']!)) as {
      vehicles: { id: string }[]
      fillUps: { id: string }[]
    }
    expect(records.vehicles.map((vehicle) => vehicle.id)).toEqual([second.id])
    expect(records.fillUps).toHaveLength(0)
    expect(built.attachments).toHaveLength(0)
  })
})

describe('archive inspection', () => {
  it('reports the archive contents without changing local data', async () => {
    await seed()
    const built = await buildBackupFile()
    const file = new File(
      [await readBlobBytes(built.blob) as unknown as BlobPart],
      'odojournal-archive.zip',
      { type: 'application/zip' },
    )

    await deleteAllLocalDatabases()
    const inspection = await inspectBackup(file)

    expect(inspection).toMatchObject({
      vehicles: 1,
      fillUps: 1,
      maintenance: 1,
      reminders: 1,
      attachments: 1,
    })
    expect(inspection.exportedAt).toEqual(expect.any(String))
    expect(await listVehicles('all')).toEqual([])
  })

  it('rejects invalid and unsupported archives', async () => {
    await expect(
      inspectBackup(new File(['not a zip'], 'broken.zip')),
    ).rejects.toThrow(/not a readable OdoJournal archive/)

    const { zipSync, strToU8 } = await import('fflate')
    const unsupported = zipSync({
      'records.json': strToU8(JSON.stringify({ version: 99 })),
    })
    await expect(
      inspectBackup(
        new File([unsupported as unknown as BlobPart], 'future.zip'),
      ),
    ).rejects.toThrow(/unsupported version/)
  })
})

describe('backup restore', () => {
  it('restores records and attachments into an empty workspace', async () => {
    const { sha256, blob } = await seed()
    const built = await buildBackupFile()
    const bytes = await readBlobBytes(built.blob)

    await deleteAllLocalDatabases()

    const summary = await restoreBackup(
      new File([bytes as unknown as BlobPart], 'odojournal-backup.zip', {
        type: 'application/zip',
      }),
    )
    expect(summary.failures).toEqual([])
    expect(summary.vehicles).toBe(1)
    expect(summary.fillUps).toBe(1)
    expect(summary.maintenance).toBe(1)
    expect(summary.reminders).toBe(1)
    expect(summary.attachments).toBe(1)

    expect((await listVehicles('all')).map((vehicle) => vehicle.id)).toEqual([
      'v1',
    ])
    expect((await listFillUps('v1')).map((fillUp) => fillUp.id)).toEqual(['f1'])
    expect((await listMaintenance('v1')).map((record) => record.id)).toEqual([
      'm1',
    ])
    expect((await listReminders('v1')).map((reminder) => reminder.id)).toEqual([
      'r1',
    ])

    const attachments = await listAttachmentsForVehicle('v1')
    expect(attachments).toHaveLength(1)
    expect(attachments[0]).toMatchObject({
      caption: 'Fuel receipt',
      kind: 'receipt',
      sha256,
      filename: 'receipt.jpg',
    })
    const restored = await getAttachmentFile(sha256)
    expect(restored).not.toBeNull()
    expect(await restored!.text()).toBe(await blob.text())
  })

  it('reports attachments whose parent is missing', async () => {
    const { blob, sha256 } = await seed()
    const built = await buildBackupFile()
    const entries = unzipSync(await readBlobBytes(built.blob))
    const records = JSON.parse(strFromU8(entries['records.json']!)) as {
      vehicles: unknown[]
      fillUps: unknown[]
      maintenance: unknown[]
      reminders: unknown[]
    }
    // Keep the attachment manifest but drop the parent records.
    const { zipSync, strToU8 } = await import('fflate')
    const stripped = zipSync({
      'records.json': strToU8(
        JSON.stringify({
          version: 1,
          exported_at: new Date().toISOString(),
          vehicles: [],
          fillUps: [],
          maintenance: [],
          reminders: [],
        }),
      ),
      'attachments.json': entries['attachments.json']!,
      [`attachments/${sha256}.jpg`]: await readBlobBytes(blob),
    })
    await deleteAllLocalDatabases()
    const summary = await restoreBackup(
      new File([stripped as unknown as BlobPart], 'stripped.zip', {
        type: 'application/zip',
      }),
    )
    expect(summary.attachments).toBe(0)
    expect(summary.failures[0]).toMatch(/record is not in this workspace/)
    expect(records.vehicles).toHaveLength(1)
  })
})

describe('backup export on iOS', () => {
  it('uses the native share sheet when files can be shared', async () => {
    await seed()
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
    })
    const share = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: vi.fn().mockReturnValue(true),
    })
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: share,
    })

    const result = await exportBackup()

    expect(result.destination).toBe('shared')
    expect(share).toHaveBeenCalledTimes(1)
    const shared = share.mock.calls[0]?.[0] as { files: File[] }
    expect(shared.files[0]?.name).toMatch(/^odojournal-archive-.*\.zip$/)
    const confidence = await readBackupConfidence()
    expect(confidence.state).toBe('current')
    expect(confidence.lastBackup?.bytes).toBe(result.bytes)
  })

  it('falls back to a download when sharing is rejected', async () => {
    await seed()
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
    })
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: vi.fn().mockReturnValue(true),
    })
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: vi.fn().mockRejectedValue(new Error('share unavailable')),
    })
    const create = vi.fn().mockReturnValue('blob:backup')
    const revoke = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: create,
    })
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: revoke,
    })
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined)

    const result = await exportBackup()
    await new Promise((resolve) => setTimeout(resolve, 1050))

    expect(result.destination).toBe('downloaded')
    expect(click).toHaveBeenCalledTimes(1)
    expect(create).toHaveBeenCalledTimes(1)
    expect(revoke).toHaveBeenCalledWith('blob:backup')
  })
})
