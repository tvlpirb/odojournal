import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  BACKUP_ALERT_SNOOZE_MS,
  activeBackupAlertSnooze,
  backupStatusCopy,
  readBackupConfidence,
  recordBackupExport,
  snoozeBackupAlert,
} from '../src/data/backup-status'
import * as repo from '../src/data/repository'
import { deleteAllLocalDatabases } from '../src/local/db'
import { clearWorkspaceMode, saveWorkspaceMode } from '../src/local/workspace'

const DAY_MS = 24 * 60 * 60 * 1000

const vehicleInput = {
  name: 'Local car',
  make: 'Honda',
  model: 'Civic',
  year: 2020,
  license_plate: null,
  starting_odometer_km: 1000,
  notes: null,
}

async function seedRecords(): Promise<void> {
  const vehicle = await repo.createVehicle(vehicleInput)
  await repo.createFillUp(vehicle.id, {
    filled_at: '2026-12-01T10:00:00',
    odometer_km: 1100,
    volume_l: 40,
    price_per_liter: 1.5,
    is_partial: false,
    station: 'Shell',
    notes: null,
  })
  await repo.createFillUp(vehicle.id, {
    filled_at: '2026-12-05T10:00:00',
    odometer_km: 1200,
    volume_l: 38,
    price_per_liter: 1.6,
    is_partial: false,
    station: 'Shell',
    notes: null,
  })
}

beforeEach(async () => {
  localStorage.clear()
  saveWorkspaceMode('local')
  await deleteAllLocalDatabases()
})

afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  clearWorkspaceMode()
  localStorage.clear()
  await deleteAllLocalDatabases()
})

describe('backup confidence', () => {
  it('moves from empty to never to current and changed', async () => {
    const empty = await readBackupConfidence()
    expect(empty).toMatchObject({
      state: 'empty',
      totalRecords: 0,
      changedRecords: 0,
      nudge: false,
    })

    await seedRecords()
    const never = await readBackupConfidence()
    expect(never).toMatchObject({
      state: 'never',
      totalRecords: 3,
      changedRecords: 3,
      nudge: true,
    })
    expect(backupStatusCopy(never).headline).toBe('No backup yet.')

    const recorded = await recordBackupExport({
      filename: 'odojournal-archive.zip',
      bytes: 1234,
      at: new Date().toISOString(),
    })
    expect(recorded.bytes).toBe(1234)
    const current = await readBackupConfidence()
    expect(current).toMatchObject({
      state: 'current',
      changedRecords: 0,
      nudge: false,
    })
    expect(current.lastBackup?.filename).toBe('odojournal-archive.zip')
    expect(backupStatusCopy(current).headline).toMatch(/^Backed up/)

    const vehicle = await repo.createVehicle({
      ...vehicleInput,
      name: 'Second car',
    })
    await repo.createFillUp(vehicle.id, {
      filled_at: '2026-12-10T10:00:00',
      odometer_km: 2000,
      volume_l: 35,
      price_per_liter: 1.7,
      is_partial: false,
      station: null,
      notes: null,
    })
    const changed = await readBackupConfidence()
    expect(changed).toMatchObject({
      state: 'changed',
      totalRecords: 5,
      changedRecords: 2,
      nudge: false,
    })
    expect(backupStatusCopy(changed).detail).toMatch(/2 records changed/)
  })

  it('marks old backups as stale and nudges', async () => {
    await seedRecords()
    await recordBackupExport({
      filename: 'odojournal-archive.zip',
      bytes: 1234,
      at: new Date(Date.now() - 8 * DAY_MS).toISOString(),
    })

    const stale = await readBackupConfidence()

    expect(stale.state).toBe('stale')
    expect(stale.daysSinceBackup).toBe(8)
    expect(stale.nudge).toBe(true)
    expect(backupStatusCopy(stale).headline).toBe(
      'Time for a fresh backup.',
    )
  })

  it('snoozes the backup alert for seven days', () => {
    const now = 1_000_000
    const until = snoozeBackupAlert(now)

    expect(until).toBe(now + BACKUP_ALERT_SNOOZE_MS)
    expect(activeBackupAlertSnooze(now)).toBe(until)
    expect(activeBackupAlertSnooze(until + 1)).toBeNull()
  })
})
