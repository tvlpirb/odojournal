import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import { RemindersPage } from '../src/pages/RemindersPage'
import { TestQueryProvider } from './test-utils'
import type { Vehicle } from '../src/api/vehicles'

const daily: Vehicle = {
  id: 'v1',
  name: 'Daily',
  make: 'Toyota',
  model: 'Corolla',
  year: 2020,
  license_plate: null,
  starting_odometer_km: 1000,
  notes: null,
  archived_at: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

const weekend: Vehicle = {
  ...daily,
  id: 'v2',
  name: 'Weekend',
  make: 'Honda',
  model: 'Civic',
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

function stubApi(maintenance: unknown[] = []) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown) => {
      const url = String(input)
      if (url.includes('/api/v1/vehicles?status=active')) {
        return jsonResponse({ items: [daily, weekend] })
      }
      if (url.includes('/vehicles/v1/fill-ups')) return jsonResponse({ items: [] })
      if (url.includes('/vehicles/v2/fill-ups')) return jsonResponse({ items: [] })
      if (url.includes('/vehicles/v1/maintenance-reminders')) {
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
      if (url.includes('/vehicles/v2/maintenance-reminders')) {
        return jsonResponse({
          items: [
            {
              id: 'r2',
              vehicle_id: 'v2',
              service_type: 'tires',
              interval_days: 365,
              interval_km: null,
              due_on: null,
              baseline_at: '2026-12-01',
              baseline_odometer_km: 1000,
              created_at: '2026-01-01T00:00:00Z',
              updated_at: '2026-01-01T00:00:00Z',
            },
          ],
        })
      }
      if (
        url.includes('/vehicles/v1/maintenance') &&
        !url.includes('maintenance-reminders')
      ) {
        return jsonResponse({ items: maintenance })
      }
      if (url.includes('/maintenance')) return jsonResponse({ items: [] })
      return jsonResponse({ items: [] })
    }),
  )
}

function renderPage() {
  return render(
    <TestQueryProvider>
      <MemoryRouter initialEntries={['/service']}>
        <Routes>
          <Route path="/service" element={<RemindersPage />} />
        </Routes>
      </MemoryRouter>
    </TestQueryProvider>,
  )
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('RemindersPage', () => {
  it('shows recent service history and links to the full history', async () => {
    stubApi([
      {
        id: 'm1',
        vehicle_id: 'v1',
        service_type: 'oil_change',
        service_types: ['oil_change'],
        performed_at: '2026-11-20',
        odometer_km: 15000,
        cost: 120,
        vendor: 'Garage',
        notes: null,
        items: [],
        created_at: '2026-11-20T00:00:00Z',
        updated_at: '2026-11-20T00:00:00Z',
      },
    ])
    renderPage()

    await screen.findByRole('heading', { name: 'Service' })
    expect(
      screen.getByRole('heading', { name: 'Recent services' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'View all history' }),
    ).toHaveAttribute('href', '/service/history')
    expect(screen.getByRole('link', { name: 'History' })).toHaveAttribute(
      'href',
      '/service/history',
    )
  })

  it('offers a quick Log service action with a vehicle chooser', async () => {
    stubApi()
    renderPage()

    await screen.findByRole('heading', { name: 'Service' })
    fireEvent.click(screen.getByRole('button', { name: 'Log service' }))

    const menu = await screen.findByRole('menu', { name: 'Log service' })
    expect(
      within(menu).getByRole('menuitem', { name: /Daily/ }),
    ).toHaveAttribute('href', '/vehicles/v1/maintenance/new')
  })

  it('groups reminders across vehicles and filters by vehicle', async () => {
    stubApi()
    renderPage()

    expect(
      await screen.findByRole('heading', { name: 'Service' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: /Overdue/ }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: /Upcoming/ }),
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Daily' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Weekend' })).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Vehicle'), {
      target: { value: 'v1' },
    })

    expect(
      screen.queryByRole('link', { name: 'Weekend' }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Oil change' }),
    ).toBeInTheDocument()
  })

  it('puts Log service and edit actions on reminder cards', async () => {
    stubApi()
    renderPage()

    const serviceLink = await screen.findByRole('link', { name: 'Oil change' })
    const card = serviceLink.closest('article')
    expect(card).not.toBeNull()
    expect(
      within(card as HTMLElement).getByRole('link', { name: 'Log service' }),
    ).toHaveAttribute(
      'href',
      '/vehicles/v1/maintenance/new?service_type=oil_change',
    )
    expect(
      within(card as HTMLElement).getByRole('link', { name: 'Edit reminder' }),
    ).toHaveAttribute('href', '/vehicles/v1/reminders/r1/edit')
  })

  it('shows an empty state when nothing is configured', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        if (String(input).includes('/api/v1/vehicles?status=active')) {
          return jsonResponse({ items: [daily] })
        }
        return jsonResponse({ items: [] })
      }),
    )
    renderPage()

    expect(await screen.findByText('No service schedule yet')).toBeInTheDocument()
  })
})
