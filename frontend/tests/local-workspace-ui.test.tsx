import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryRouter,
  createRoutesFromElements,
  RouterProvider,
} from 'react-router-dom'

import * as repo from '../src/data/repository'
import { todayISO } from '../src/dates'
import { completeOnboarding } from '../src/onboarding/state'
import { addDays } from '../src/reminders'
import { deleteAllLocalDatabases } from '../src/local/db'
import {
  clearWorkspaceMode,
  saveWorkspaceMode,
} from '../src/local/workspace'
import { CurrencyProvider } from '../src/CurrencyProvider'
import { appRoutes } from '../src/routes'
import { UnitsProvider } from '../src/UnitsProvider'

const vehicleInput = {
  name: 'Local car',
  make: 'Honda',
  model: 'Civic',
  year: 2020,
  license_plate: null,
  starting_odometer_km: 1000,
  notes: null,
}

function renderRoute(path: string) {
  const router = createMemoryRouter(createRoutesFromElements(appRoutes), {
    initialEntries: [path],
  })
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(
    <QueryClientProvider client={queryClient}>
      <CurrencyProvider>
        <UnitsProvider>
          <RouterProvider router={router} />
        </UnitsProvider>
      </CurrencyProvider>
    </QueryClientProvider>,
  )
  return router
}

beforeEach(async () => {
  await deleteAllLocalDatabases()
  saveWorkspaceMode('local')
  completeOnboarding()
})

afterEach(async () => {
  cleanup()
  vi.unstubAllGlobals()
  clearWorkspaceMode()
  localStorage.clear()
  await deleteAllLocalDatabases()
})

describe('local workspace UI', () => {
  it('creates a vehicle through the form without an API request', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    renderRoute('/vehicles/new')
    fireEvent.change(await screen.findByLabelText(/^Name/), {
      target: { value: 'Local car' },
    })
    fireEvent.change(screen.getByLabelText(/^Make/), {
      target: { value: 'Honda' },
    })
    fireEvent.change(screen.getByLabelText(/^Model/), {
      target: { value: 'Civic' },
    })
    fireEvent.change(screen.getByLabelText(/^Year/), {
      target: { value: '2020' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save vehicle' }))

    expect(
      await screen.findByRole('heading', { name: 'Maintenance templates' }),
    ).toBeInTheDocument()
    expect(await repo.listVehicles()).toHaveLength(1)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('shows the local reminder alert in the app shell without an API request', async () => {
    const vehicle = await repo.createVehicle(vehicleInput)
    await repo.createReminder(vehicle.id, {
      service_type: 'oil_change',
      interval_days: null,
      interval_km: null,
      due_on: addDays(todayISO(), -2),
    })
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    renderRoute('/')

    expect(
      await screen.findByText(/1 service reminder needs attention/i),
    ).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('creates a fill-up through the form without an API request', async () => {
    const vehicle = await repo.createVehicle(vehicleInput)
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    renderRoute(`/vehicles/${vehicle.id}/fill-ups/new`)
    expect(
      await screen.findByRole('heading', { name: 'Add fill-up' }),
    ).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText(/^Odometer/), {
      target: { value: '1200' },
    })
    fireEvent.change(screen.getByLabelText(/^Volume/), {
      target: { value: '40' },
    })
    fireEvent.change(screen.getByLabelText(/^Price/), {
      target: { value: '1.5' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save fill-up' }))

    expect(
      await screen.findByRole('heading', { name: 'Local car' }),
    ).toBeInTheDocument()

    const fillUps = await repo.listFillUps(vehicle.id)
    expect(fillUps).toHaveLength(1)
    expect(fillUps[0]).toMatchObject({
      odometer_km: 1200,
      volume_l: 40,
      price_per_liter: 1.5,
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
