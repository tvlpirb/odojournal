import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import type { Vehicle } from '../src/api/vehicles'
import { todayISO } from '../src/dates'
import { HomePage } from '../src/pages/HomePage'
import { addDays } from '../src/reminders'
import { TestQueryProvider } from './test-utils'

function makeVehicle(id: string, name: string): Vehicle {
  return {
    id,
    name,
    make: 'Toyota',
    model: 'Corolla',
    year: 2020,
    license_plate: null,
    starting_odometer_km: null,
    notes: null,
    archived_at: null,
    created_at: '2026-12-01T00:00:00+00:00',
    updated_at: '2026-12-01T00:00:00+00:00',
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function stubFetch(vehicles: Vehicle[]) {
  const fetchMock = vi.fn((input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/health')) {
      return Promise.resolve(jsonResponse({ status: 'ok', database: 'connected' }))
    }
    if (url.includes('/maintenance')) {
      return Promise.resolve(jsonResponse({ items: [] }))
    }
    if (url.includes('/fill-ups')) {
      return Promise.resolve(jsonResponse({ items: [] }))
    }
    if (url.includes('/api/v1/vehicles')) {
      return Promise.resolve(jsonResponse({ items: vehicles }))
    }
    return Promise.resolve(jsonResponse({}))
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function renderHome(initialEntry = '/') {
  return render(
    <TestQueryProvider>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route
            path="/vehicles/:vehicleId/fill-ups/new"
            element={<div>Add fill-up form</div>}
          />
          <Route path="/vehicles/new" element={<div>Add vehicle page</div>} />
          <Route
            path="/vehicles/:vehicleId/maintenance/new"
            element={<div>Log service form</div>}
          />
        </Routes>
      </MemoryRouter>
    </TestQueryProvider>,
  )
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('HomePage', () => {
  it('shows an empty state when there are no vehicles', async () => {
    stubFetch([])

    renderHome()

    expect(await screen.findByText('No vehicles yet')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Add vehicle' })).toBeInTheDocument()
  })

  it('opens the fill-up form for the single vehicle', async () => {
    stubFetch([makeVehicle('v1', 'Daily driver')])

    renderHome()
    await screen.findByText('Daily driver')

    fireEvent.click(screen.getByRole('button', { name: 'Add record' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /Refuel/ }))

    expect(await screen.findByText('Add fill-up form')).toBeInTheDocument()
  })

  it('opens the service form from the quick-add menu', async () => {
    stubFetch([makeVehicle('v1', 'Daily driver')])

    renderHome()
    await screen.findByText('Daily driver')

    fireEvent.click(screen.getByRole('button', { name: 'Add record' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /Log service/ }))

    expect(await screen.findByText('Log service form')).toBeInTheDocument()
  })

  it('routes manifest shortcuts to the default vehicle forms', async () => {
    stubFetch([makeVehicle('v1', 'Daily driver')])

    renderHome('/?add=fill-up')

    expect(await screen.findByText('Add fill-up form')).toBeInTheDocument()
  })

  it('routes the service shortcut to the default vehicle', async () => {
    stubFetch([makeVehicle('v1', 'Daily driver')])

    renderHome('/?add=service')

    expect(await screen.findByText('Log service form')).toBeInTheDocument()
  })

  it('routes a shortcut to add vehicle when no vehicle exists', async () => {
    stubFetch([])

    renderHome('/?add=fill-up')

    expect(await screen.findByText('Add vehicle page')).toBeInTheDocument()
  })

  it('uses the saved vehicle order for the Home default', async () => {
    localStorage.setItem(
      'odojournal.vehicleOrder',
      JSON.stringify(['v2', 'v1']),
    )
    stubFetch([
      makeVehicle('v1', 'Daily driver'),
      makeVehicle('v2', 'Weekend'),
    ])

    renderHome()

    expect(
      await screen.findByRole('tab', { name: 'Weekend' }),
    ).toHaveAttribute('aria-selected', 'true')
    expect(
      screen.getByRole('tab', { name: 'Daily driver' }),
    ).toHaveAttribute('aria-selected', 'false')
  })

  it('shows a vehicle switcher when there are several vehicles', async () => {
    stubFetch([
      makeVehicle('v1', 'Daily driver'),
      makeVehicle('v2', 'Weekend'),
    ])

    renderHome()

    expect(await screen.findByRole('tab', { name: 'Daily driver' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Weekend' })).toBeInTheDocument()
  })
})


describe('HomePage maintenance', () => {
  it('links a scheduled service to the vehicle maintenance view', async () => {
    const vehicle = makeVehicle('v1', 'Civic')
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input)
        if (url.includes('/maintenance-reminders')) {
          return jsonResponse({
            items: [
              {
                id: 'r1',
                vehicle_id: 'v1',
                service_type: 'oil_change',
                interval_days: 30,
                interval_km: null,
                due_on: null,
                baseline_at: '2026-01-01',
                baseline_odometer_km: 1000,
                created_at: '2026-01-01T00:00:00Z',
                updated_at: '2026-01-01T00:00:00Z',
              },
            ],
          })
        }
        if (url.includes('/maintenance')) {
          return jsonResponse({ items: [] })
        }
        if (url.includes('/fill-ups')) {
          return jsonResponse({ items: [] })
        }
        if (url.includes('/api/v1/vehicles')) {
          return jsonResponse({ items: [vehicle] })
        }
        return jsonResponse({})
      }),
    )

    renderHome()

    const nextUp = await screen.findByRole('region', { name: 'Fleet next up' })
    const serviceLink = within(nextUp).getByRole('link', { name: 'Oil change' })
    expect(serviceLink.getAttribute('href')).toBe(
      '/vehicles/v1?log=maintenance&service=oil_change',
    )
    expect(
      within(nextUp).getByRole('link', { name: 'Log service' }),
    ).toHaveAttribute(
      'href',
      '/vehicles/v1/maintenance/new?service_type=oil_change',
    )
    expect(
      within(nextUp).getByRole('link', { name: 'All reminders' }),
    ).toHaveAttribute('href', '/service')
  })

  it('prompts for starter reminders when the fleet has none', async () => {
    stubFetch([makeVehicle('v1', 'Daily driver')])

    renderHome()

    expect(
      await screen.findByText(/No service reminders yet/i),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Set up reminders' }),
    ).toHaveAttribute('href', '/vehicles/v1/templates')
  })

  it('ranks the most urgent service across vehicles first', async () => {
    const today = todayISO()
    const reminder = (
      id: string,
      vehicleId: string,
      serviceType: string,
      baselineAt: string,
      intervalDays: number,
    ) => ({
      id,
      vehicle_id: vehicleId,
      service_type: serviceType,
      interval_days: intervalDays,
      interval_km: null,
      due_on: null,
      baseline_at: baselineAt,
      baseline_odometer_km: 1000,
      created_at: `${baselineAt}T00:00:00Z`,
      updated_at: `${baselineAt}T00:00:00Z`,
    })
    const remindersByVehicle: Record<string, unknown[]> = {
      v1: [reminder('r1', 'v1', 'oil_change', addDays(today, -40), 30)],
      v2: [reminder('r2', 'v2', 'tires', addDays(today, -10), 14)],
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input)
        if (url.includes('/maintenance-reminders')) {
          const vehicleId = url.includes('/vehicles/v1/') ? 'v1' : 'v2'
          return jsonResponse({ items: remindersByVehicle[vehicleId] })
        }
        if (url.includes('/maintenance')) {
          return jsonResponse({ items: [] })
        }
        if (url.includes('/fill-ups')) {
          return jsonResponse({ items: [] })
        }
        if (url.includes('/api/v1/vehicles')) {
          return jsonResponse({
            items: [
              makeVehicle('v1', 'Daily driver'),
              makeVehicle('v2', 'Weekend'),
            ],
          })
        }
        return jsonResponse({})
      }),
    )

    renderHome()

    const nextUp = await screen.findByRole('region', { name: 'Fleet next up' })
    expect(
      within(nextUp).getByText('1 overdue · 1 due soon'),
    ).toBeInTheDocument()
    const rows = within(nextUp).getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent('Oil change')
    expect(rows[0]).toHaveTextContent('Daily driver')
    expect(rows[1]).toHaveTextContent('Tires')
    expect(rows[1]).toHaveTextContent('Weekend')
  })
})
