import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

import { VehiclesPage } from '../src/pages/VehiclesPage'
import { TestQueryProvider } from './test-utils'

const activeVehicle = {
  id: 'abc',
  name: 'Daily driver',
  make: 'Toyota',
  model: 'Corolla',
  year: 2020,
  license_plate: null,
  starting_odometer_km: null,
  notes: null,
  archived_at: null,
  created_at: '2026-12-04T00:00:00+00:00',
  updated_at: '2026-12-04T00:00:00+00:00',
}

const archivedVehicle = {
  ...activeVehicle,
  id: 'def',
  name: 'Old car',
  archived_at: '2026-12-04T00:00:00+00:00',
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function renderPage() {
  return render(
    <TestQueryProvider>
      <MemoryRouter>
        <VehiclesPage />
      </MemoryRouter>
    </TestQueryProvider>,
  )
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('VehiclesPage', () => {
  it('shows the empty state when there are no active vehicles', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ items: [] })))

    renderPage()

    expect(await screen.findByText('No vehicles yet')).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Add your first vehicle' }),
    ).toBeInTheDocument()
  })

  it('lists vehicles with avatar initials and a detail line', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ items: [activeVehicle] })),
    )

    renderPage()

    expect(await screen.findByText('Daily driver')).toBeInTheDocument()
    expect(screen.getByText('Toyota Corolla · 2020')).toBeInTheDocument()
    expect(screen.getByText('DD')).toBeInTheDocument()
  })

  it('switches to the archived list', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input)
      return Promise.resolve(
        jsonResponse({
          items: url.includes('status=archived') ? [archivedVehicle] : [],
        }),
      )
    })
    vi.stubGlobal('fetch', fetchMock)

    renderPage()
    await screen.findByText('No vehicles yet')

    fireEvent.click(screen.getByRole('tab', { name: 'Archived' }))

    expect(await screen.findByText('Old car')).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('status=archived'),
      expect.anything(),
    )
  })

  it('reorders active vehicles and makes the first one the Home default', async () => {
    const weekend = {
      ...activeVehicle,
      id: 'ghi',
      name: 'Weekend',
    }
    const truck = {
      ...activeVehicle,
      id: 'jkl',
      name: 'Truck',
    }
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse({ items: [activeVehicle, weekend, truck] }),
      ),
    )

    renderPage()
    await screen.findByText('Daily driver')
    const names = () =>
      Array.from(document.querySelectorAll('.vehicle-row__name')).map(
        (node) => node.textContent,
      )
    expect(names()).toEqual(['Daily driver', 'Weekend', 'Truck'])

    fireEvent.click(screen.getByRole('button', { name: 'Reorder' }))
    expect(screen.getByRole('status')).toHaveTextContent(
      /first vehicle is the default on Home/i,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Move Weekend up' }))

    await waitFor(() =>
      expect(names()).toEqual(['Weekend', 'Daily driver', 'Truck']),
    )
    expect(localStorage.getItem('odojournal.vehicleOrder')).toBe(
      JSON.stringify(['ghi', 'abc', 'jkl']),
    )
    expect(localStorage.getItem('odojournal.activeVehicle')).toBe('ghi')
    expect(
      screen.getByRole('button', { name: 'Move Weekend up' }),
    ).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Move Weekend down' }))
    await waitFor(() =>
      expect(names()).toEqual(['Daily driver', 'Weekend', 'Truck']),
    )
    expect(localStorage.getItem('odojournal.activeVehicle')).toBe('abc')

    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(
      screen.queryByRole('button', { name: 'Move Daily driver up' }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: /Daily driver/ }),
    ).toHaveAttribute('href', '/vehicles/abc')
  })

  it('shows a success notice passed through navigation state', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ items: [] })))

    render(
      <TestQueryProvider>
        <MemoryRouter
          initialEntries={[
            { pathname: '/vehicles', state: { notice: 'Vehicle added.' } },
          ]}
        >
          <VehiclesPage />
        </MemoryRouter>
      </TestQueryProvider>,
    )

    expect(await screen.findByText('Vehicle added.')).toBeInTheDocument()
  })

  it('shows a retryable error when the list cannot load', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new TypeError('Failed to fetch')),
    )

    renderPage()

    expect(
      await screen.findByText(
        'Could not reach the server. Check your connection and try again.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })
})
