import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

import { MemoryRouter } from 'react-router-dom'

import * as repo from '../src/data/repository'
import { todayISO } from '../src/dates'
import { deleteAllLocalDatabases, openLocalDatabase } from '../src/local/db'
import { clearWorkspaceMode, saveWorkspaceMode } from '../src/local/workspace'
import { LocalReminderAlert } from '../src/components/LocalReminderAlert'
import {
  collectUrgentLocalReminders,
  localAlertDismissed,
} from '../src/pwa/local-reminders'
import { addDays } from '../src/reminders'

const vehicleInput = {
  name: 'Local car',
  make: 'Honda',
  model: 'Civic',
  year: 2020,
  license_plate: null,
  starting_odometer_km: 1000,
  notes: null,
}

function renderAlert() {
  return render(
    <MemoryRouter initialEntries={['/']}>
      <LocalReminderAlert />
    </MemoryRouter>,
  )
}

async function waitForSettled() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30))
  })
}

beforeEach(async () => {
  localStorage.clear()
  saveWorkspaceMode('local')
  await deleteAllLocalDatabases()
})

afterEach(async () => {
  cleanup()
  vi.unstubAllGlobals()
  clearWorkspaceMode()
  localStorage.clear()
  await deleteAllLocalDatabases()
})

describe('LocalReminderAlert', () => {
  it('shows urgent reminder counts, the next item, and a Service link', async () => {
    const vehicle = await repo.createVehicle(vehicleInput)
    await repo.createReminder(vehicle.id, {
      service_type: 'oil_change',
      interval_days: null,
      interval_km: null,
      due_on: addDays(todayISO(), -2),
    })
    await repo.createReminder(vehicle.id, {
      service_type: 'tires',
      interval_days: null,
      interval_km: null,
      due_on: addDays(todayISO(), 5),
    })

    renderAlert()

    expect(
      await screen.findByText(/2 service reminders need attention/i),
    ).toBeInTheDocument()
    expect(screen.getByText(/1 overdue · 1 due soon/)).toBeInTheDocument()
    expect(
      screen.getByText(/Next: Oil change · Local car/),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Review reminders' }),
    ).toHaveAttribute('href', '/service')
  })

  it('dismisses the current reminder state for the day', async () => {
    const vehicle = await repo.createVehicle(vehicleInput)
    await repo.createReminder(vehicle.id, {
      service_type: 'oil_change',
      interval_days: null,
      interval_km: null,
      due_on: addDays(todayISO(), -2),
    })

    const first = renderAlert()
    await screen.findByText(/1 service reminder needs attention/i)
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))

    expect(
      screen.queryByText(/needs attention/i),
    ).not.toBeInTheDocument()
    const state = await collectUrgentLocalReminders()
    expect(state).not.toBeNull()
    expect(localAlertDismissed(state?.signature ?? '')).toBe(true)

    first.unmount()
    renderAlert()
    await waitForSettled()
    expect(
      screen.queryByText(/needs attention/i),
    ).not.toBeInTheDocument()
  })

  it('reloads and hides after local reminder writes', async () => {
    const vehicle = await repo.createVehicle(vehicleInput)
    const reminder = await repo.createReminder(vehicle.id, {
      service_type: 'oil_change',
      interval_days: null,
      interval_km: null,
      due_on: addDays(todayISO(), -2),
    })

    renderAlert()
    await screen.findByText(/1 service reminder needs attention/i)

    await repo.deleteReminder(vehicle.id, reminder.id)

    await waitFor(() => {
      expect(
        screen.queryByText(/needs attention/i),
      ).not.toBeInTheDocument()
    })
  })

  it('checks again on focus after reminders change', async () => {
    const vehicle = await repo.createVehicle(vehicleInput)
    renderAlert()
    await waitForSettled()
    expect(
      screen.queryByText(/needs attention/i),
    ).not.toBeInTheDocument()

    const db = await openLocalDatabase()
    const now = new Date().toISOString()
    await db.put('reminders', {
      id: 'r-focus',
      vehicle_id: vehicle.id,
      service_type: 'oil_change',
      interval_days: null,
      interval_km: null,
      due_on: addDays(todayISO(), -1),
      baseline_at: todayISO(),
      baseline_odometer_km: null,
      created_at: now,
      updated_at: now,
      sync_state: 'local',
    })

    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })

    expect(
      await screen.findByText(/1 service reminder needs attention/i),
    ).toBeInTheDocument()
  })

  it('stays hidden in account workspaces', async () => {
    const vehicle = await repo.createVehicle(vehicleInput)
    await repo.createReminder(vehicle.id, {
      service_type: 'oil_change',
      interval_days: null,
      interval_km: null,
      due_on: addDays(todayISO(), -2),
    })
    saveWorkspaceMode('account')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    renderAlert()
    await waitForSettled()

    expect(
      screen.queryByText(/needs attention/i),
    ).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
