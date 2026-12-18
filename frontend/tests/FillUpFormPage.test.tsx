import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import type { FillUp } from '../src/api/fill-ups'
import type { Vehicle } from '../src/api/vehicles'
import { todayISO } from '../src/dates'
import { FillUpFormPage } from '../src/pages/FillUpFormPage'
import { addDays } from '../src/reminders'
import { TestQueryProvider } from './test-utils'

const vehicle: Vehicle = {
  id: 'v1',
  name: 'Daily',
  make: 'Toyota',
  model: 'Corolla',
  year: 2020,
  license_plate: null,
  starting_odometer_km: 1000,
  notes: null,
  archived_at: null,
  created_at: '2026-12-01T00:00:00+00:00',
  updated_at: '2026-12-01T00:00:00+00:00',
}

function fillUp(overrides: Partial<FillUp> = {}): FillUp {
  return {
    id: 'f1',
    vehicle_id: 'v1',
    filled_at: '2026-12-01T10:00:00',
    odometer_km: 1200,
    volume_l: 40,
    price_per_liter: 1.5,
    is_partial: false,
    station: null,
    notes: null,
    created_at: '2026-12-01T00:00:00+00:00',
    updated_at: '2026-12-01T00:00:00+00:00',
    ...overrides,
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function renderEdit(entry = '/vehicles/v1/fill-ups/f1/edit') {
  return render(
    <TestQueryProvider>
      <MemoryRouter initialEntries={[entry]}>
        <Routes>
          <Route
            path="/vehicles/:vehicleId/fill-ups/:fillUpId/edit"
            element={<FillUpFormPage mode="edit" />}
          />
          <Route path="/vehicles/:vehicleId" element={<div>Vehicle detail</div>} />
          <Route path="/sync" element={<div>Sync review</div>} />
        </Routes>
      </MemoryRouter>
    </TestQueryProvider>,
  )
}

function renderCreate() {
  return render(
    <TestQueryProvider>
      <MemoryRouter initialEntries={['/vehicles/v1/fill-ups/new']}>
        <Routes>
          <Route
            path="/vehicles/:vehicleId/fill-ups/new"
            element={<FillUpFormPage mode="create" />}
          />
          <Route path="/vehicles/:vehicleId" element={<div>Vehicle detail</div>} />
        </Routes>
      </MemoryRouter>
    </TestQueryProvider>,
  )
}

function stubFetch(items: FillUp[] = []) {
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/fill-ups')) {
      if (init?.method === 'POST') {
        return Promise.resolve(jsonResponse({ ...fillUp(), id: 'new' }, 201))
      }
      return Promise.resolve(jsonResponse({ items }))
    }
    return Promise.resolve(jsonResponse(vehicle))
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function stubEditFetch(items: FillUp[]) {
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/fill-ups')) {
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as Partial<FillUp>
        const current = items.find((entry) => entry.id === 'f1') ?? items[0]
        return Promise.resolve(jsonResponse({ ...current, ...body }))
      }
      return Promise.resolve(jsonResponse({ items }))
    }
    return Promise.resolve(jsonResponse(vehicle))
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('FillUpFormPage', () => {
  it('prefills station and price from the previous fill-up', async () => {
    const previous = fillUp({
      id: 'previous',
      filled_at: `${addDays(todayISO(), -2)}T10:00:00`,
      odometer_km: 1100,
      price_per_liter: 1.75,
      station: 'Shell',
    })
    stubFetch([previous])

    renderCreate()
    await screen.findByText(/Last known odometer/)

    expect(screen.getByLabelText(/^Station/)).toHaveValue('Shell')
    expect(screen.getByLabelText(/^Price/)).toHaveValue(1.75)
    expect(screen.getByLabelText(/^Volume/)).toHaveValue(null)
  })

  it('creates a fill-up with a full odometer reading', async () => {
    const fetchMock = stubFetch()

    renderCreate()
    await screen.findByText(/Last known odometer/)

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

    expect(await screen.findByText('Vehicle detail')).toBeInTheDocument()

    const postCall = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')
    expect(postCall).toBeDefined()
    const body = JSON.parse(String(postCall?.[1]?.body)) as Record<string, unknown>
    expect(body.filled_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00$/)
    expect(body.odometer_km).toBe(1200)
    expect(body.volume_l).toBe(40)
    expect(body.price_per_liter).toBe(1.5)
    expect(body.is_partial).toBe(false)
    expect(body.station).toBeNull()
    expect(body.notes).toBeNull()
  })

  it('derives the odometer from distance driven', async () => {
    const fetchMock = stubFetch()

    renderCreate()
    await screen.findByText(/Last known odometer/)

    fireEvent.click(screen.getByRole('button', { name: 'Distance driven' }))
    fireEvent.change(screen.getByLabelText(/^Distance/), {
      target: { value: '200' },
    })
    fireEvent.change(screen.getByLabelText(/^Volume/), {
      target: { value: '40' },
    })
    fireEvent.change(screen.getByLabelText(/^Price/), {
      target: { value: '1.5' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save fill-up' }))

    expect(await screen.findByText('Vehicle detail')).toBeInTheDocument()

    const postCall = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')
    const body = JSON.parse(String(postCall?.[1]?.body)) as Record<string, unknown>
    expect(body.odometer_km).toBe(1200)
  })

  it('links volume, price, and total three ways', async () => {
    stubFetch()

    renderCreate()
    await screen.findByText(/Last known odometer/)

    fireEvent.change(screen.getByLabelText(/^Volume/), {
      target: { value: '40' },
    })
    fireEvent.change(screen.getByLabelText(/^Price/), {
      target: { value: '1.5' },
    })

    expect(
      (screen.getByLabelText('Total cost') as HTMLInputElement).value,
    ).toBe('60')
  })

  it('clears the derived total when price is cleared', async () => {
    stubFetch()

    renderCreate()
    await screen.findByText(/Last known odometer/)

    fireEvent.change(screen.getByLabelText(/^Volume/), {
      target: { value: '40' },
    })
    fireEvent.change(screen.getByLabelText(/^Price/), {
      target: { value: '1.5' },
    })
    expect(
      (screen.getByLabelText('Total cost') as HTMLInputElement).value,
    ).toBe('60')

    fireEvent.change(screen.getByLabelText(/^Price/), {
      target: { value: '' },
    })
    expect(
      (screen.getByLabelText('Total cost') as HTMLInputElement).value,
    ).toBe('')
  })

  it('shows which vehicle the fill-up belongs to', async () => {
    stubFetch()

    renderCreate()

    expect(
      await screen.findByText(/Daily · Toyota Corolla/),
    ).toBeInTheDocument()
  })

  it('rejects missing required fields on submit', async () => {
    stubFetch()

    renderCreate()
    await screen.findByText(/Last known odometer/)

    fireEvent.click(screen.getByRole('button', { name: 'Save fill-up' }))

    expect(await screen.findByText('Odometer is required.')).toBeInTheDocument()
    expect(screen.getByText('Volume is required.')).toBeInTheDocument()
    expect(screen.getByText('Price is required.')).toBeInTheDocument()
  })

  it('marks a partial fill', async () => {
    const fetchMock = stubFetch()

    renderCreate()
    await screen.findByText(/Last known odometer/)

    fireEvent.change(screen.getByLabelText(/^Odometer/), {
      target: { value: '1200' },
    })
    fireEvent.change(screen.getByLabelText(/^Volume/), {
      target: { value: '40' },
    })
    fireEvent.change(screen.getByLabelText(/^Price/), {
      target: { value: '1.5' },
    })
    fireEvent.click(screen.getByLabelText(/partial fill/i))
    fireEvent.click(screen.getByRole('button', { name: 'Save fill-up' }))

    expect(await screen.findByText('Vehicle detail')).toBeInTheDocument()

    const postCall = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')
    const body = JSON.parse(String(postCall?.[1]?.body)) as Record<string, unknown>
    expect(body.is_partial).toBe(true)
  })

  it('saves an unrelated correction on a quarantined fill-up', async () => {
    const previous = fillUp({
      id: 'previous',
      filled_at: '2026-12-05T10:00:00',
      odometer_km: 1500,
    })
    const quarantined = fillUp({
      filled_at: '2026-12-06T10:00:00',
      odometer_km: 1400,
      quarantined_at: '2026-12-06T12:00:00+00:00',
      quarantine_reason: 'Out of odometer order',
    })
    const fetchMock = stubEditFetch([previous, quarantined])

    renderEdit()
    await screen.findByText(/This fill-up is quarantined:/)

    fireEvent.change(screen.getByLabelText('Notes'), {
      target: { value: 'Corrected note' },
    })
    // The ordering comparison is skipped, so the unchanged odometer is allowed
    // while the entry is quarantined.
    expect(
      screen.queryByText(/Odometer must be greater than/),
    ).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Save fill-up' }))

    expect(await screen.findByText('Sync review')).toBeInTheDocument()
    const patchCall = fetchMock.mock.calls.find(
      ([, init]) => init?.method === 'PATCH',
    )
    expect(patchCall).toBeDefined()
    const body = JSON.parse(String(patchCall?.[1]?.body)) as Record<string, unknown>
    expect(body.odometer_km).toBe(1400)
    expect(body.notes).toBe('Corrected note')
  })

  it('explains quarantine and returns to sync when correcting from review', async () => {
    const previous = fillUp({
      id: 'previous',
      filled_at: '2026-12-05T10:00:00',
      odometer_km: 1500,
    })
    const quarantined = fillUp({
      filled_at: '2026-12-06T10:00:00',
      odometer_km: 1400,
      quarantined_at: '2026-12-06T12:00:00+00:00',
      quarantine_reason: 'Out of odometer order',
    })
    stubEditFetch([previous, quarantined])

    renderEdit('/vehicles/v1/fill-ups/f1/edit?from=sync')

    expect(
      await screen.findByText(/This fill-up is quarantined:/),
    ).toBeInTheDocument()
    expect(screen.getByText(/Out of odometer order/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Sync' })).toHaveAttribute(
      'href',
      '/sync',
    )
    // Correcting from review returns there instead of the vehicle log.
    expect(screen.getByRole('link', { name: /Back/ })).toHaveAttribute(
      'href',
      '/sync',
    )

    fireEvent.change(screen.getByLabelText('Notes'), {
      target: { value: 'Still out of order' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save fill-up' }))

    expect(await screen.findByText('Sync review')).toBeInTheDocument()
  })

  it('still rejects an out-of-order odometer on a normal entry', async () => {
    const fetchMock = stubFetch()

    renderCreate()
    await screen.findByText(/Last known odometer/)

    // The vehicle starts at 1,000 km, so 900 km is out of order.
    fireEvent.change(screen.getByLabelText(/^Odometer/), {
      target: { value: '900' },
    })
    fireEvent.change(screen.getByLabelText(/^Volume/), {
      target: { value: '40' },
    })
    fireEvent.change(screen.getByLabelText(/^Price/), {
      target: { value: '1.5' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save fill-up' }))

    expect(
      await screen.findByText(/Odometer must be greater than/),
    ).toBeInTheDocument()
    expect(
      fetchMock.mock.calls.some(([, init]) => init?.method === 'POST'),
    ).toBe(false)
  })
})

describe('backdated fill-ups', () => {
  it('allows a fill-up between two existing entries', async () => {
    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.includes('/fill-ups')) {
        if (init?.method === 'POST') {
          return Promise.resolve(jsonResponse({ ...fillUp({ id: 'new' }) }, 201))
        }
        return Promise.resolve(
          jsonResponse({
            items: [
              fillUp({
                id: 'jan',
                filled_at: '2026-01-01T10:00:00',
                odometer_km: 1000,
              }),
              fillUp({
                id: 'feb',
                filled_at: '2026-02-01T10:00:00',
                odometer_km: 1200,
              }),
            ],
          }),
        )
      }
      return Promise.resolve(jsonResponse(vehicle))
    })
    vi.stubGlobal('fetch', fetchMock)

    renderCreate()
    await screen.findByText(/Last known odometer/)

    fireEvent.change(screen.getByLabelText(/^Date/), {
      target: { value: '2026-01-15' },
    })
    fireEvent.change(screen.getByLabelText(/^Odometer/), {
      target: { value: '1100' },
    })
    fireEvent.change(screen.getByLabelText(/^Volume/), {
      target: { value: '40' },
    })
    fireEvent.change(screen.getByLabelText(/^Price/), {
      target: { value: '1.5' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save fill-up' }))

    expect(await screen.findByText('Vehicle detail')).toBeInTheDocument()
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST')
    expect(JSON.parse(String((post?.[1] as RequestInit).body))).toMatchObject({
      filled_at: expect.stringMatching(/^2026-01-15T/),
      odometer_km: 1100,
    })
  })
})
