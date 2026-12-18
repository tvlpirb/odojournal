import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('../src/attachments/backup', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../src/attachments/backup')>()
  return { ...actual, exportBackup: vi.fn() }
})

import { exportBackup } from '../src/attachments/backup'
import { LocalBackupAlert } from '../src/components/LocalBackupAlert'
import {
  BACKUP_ALERT_SNOOZE_KEY,
  readBackupConfidence,
  recordBackupExport,
} from '../src/data/backup-status'
import * as repo from '../src/data/repository'
import { deleteAllLocalDatabases } from '../src/local/db'
import { clearWorkspaceMode, saveWorkspaceMode } from '../src/local/workspace'

const vehicleInput = {
  name: 'Local car',
  make: 'Honda',
  model: 'Civic',
  year: 2020,
  license_plate: null,
  starting_odometer_km: 1000,
  notes: null,
}

async function seedThreeRecords(): Promise<void> {
  const vehicle = await repo.createVehicle(vehicleInput)
  await repo.createFillUp(vehicle.id, {
    filled_at: '2026-12-01T10:00:00',
    odometer_km: 1100,
    volume_l: 40,
    price_per_liter: 1.5,
    is_partial: false,
    station: null,
    notes: null,
  })
  await repo.createReminder(vehicle.id, {
    service_type: 'oil_change',
    interval_days: 365,
    interval_km: null,
  })
}

function renderAlert(path = '/') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <LocalBackupAlert />
    </MemoryRouter>,
  )
}

beforeEach(async () => {
  localStorage.clear()
  saveWorkspaceMode('local')
  await deleteAllLocalDatabases()
  vi.mocked(exportBackup).mockReset()
})

afterEach(async () => {
  cleanup()
  vi.mocked(exportBackup).mockReset()
  vi.unstubAllGlobals()
  clearWorkspaceMode()
  localStorage.clear()
  await deleteAllLocalDatabases()
})

describe('LocalBackupAlert', () => {
  it('nudges when records have never been backed up and snoozes', async () => {
    await seedThreeRecords()

    const first = renderAlert()

    expect(
      await screen.findByText(/No backup yet/i),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/3 records stored only in this browser/i),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))

    expect(screen.queryByText(/No backup yet/i)).not.toBeInTheDocument()
    expect(localStorage.getItem(BACKUP_ALERT_SNOOZE_KEY)).not.toBeNull()

    first.unmount()
    renderAlert()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(screen.queryByText(/No backup yet/i)).not.toBeInTheDocument()
  })

  it('backs up from the alert and then hides', async () => {
    await seedThreeRecords()
    vi.mocked(exportBackup).mockImplementation(async () => {
      await recordBackupExport({
        filename: 'odojournal-archive.zip',
        bytes: 2048,
      })
      return {
        filename: 'odojournal-archive.zip',
        bytes: 2048,
        attachments: 0,
        vehicles: 1,
        destination: 'downloaded',
      }
    })

    renderAlert()
    await screen.findByText(/No backup yet/i)
    fireEvent.click(screen.getByRole('button', { name: 'Back up now' }))

    await waitFor(() => {
      expect(screen.queryByText(/No backup yet/i)).not.toBeInTheDocument()
    })
    expect(exportBackup).toHaveBeenCalledTimes(1)
    expect((await readBackupConfidence()).state).toBe('current')
  })

  it('stays hidden on Settings and with fewer than three records', async () => {
    const vehicle = await repo.createVehicle(vehicleInput)
    expect(vehicle.name).toBe('Local car')
    await repo.createFillUp(vehicle.id, {
      filled_at: '2026-12-01T10:00:00',
      odometer_km: 1100,
      volume_l: 40,
      price_per_liter: 1.5,
      is_partial: false,
      station: null,
      notes: null,
    })
    const small = renderAlert()
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(screen.queryByText(/No backup yet/i)).not.toBeInTheDocument()
    small.unmount()

    await seedThreeRecords()
    renderAlert('/settings')
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(screen.queryByText(/No backup yet/i)).not.toBeInTheDocument()
  })
})
