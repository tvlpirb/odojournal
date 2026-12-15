import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'

import { MaintenanceList } from '../src/components/MaintenanceList'
import { MaintenanceSchedule } from '../src/components/MaintenanceSchedule'
import { MaintenanceFormPage } from '../src/pages/MaintenanceFormPage'
import { ReminderFormPage } from '../src/pages/ReminderFormPage'
import { ServiceHistoryPage } from '../src/pages/ServiceHistoryPage'
import { TestQueryProvider } from './test-utils'
import type { Vehicle } from '../src/api/vehicles'
import type { MaintenanceRecord } from '../src/api/maintenance'
import { formatDateOnly } from '../src/dates'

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
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

const record: MaintenanceRecord = {
  id: 'm1',
  vehicle_id: 'v1',
  service_type: 'oil_change',
  performed_at: '2026-12-01',
  odometer_km: 15000,
  cost: 120,
  vendor: 'Garage',
  notes: null,
  items: [],
  created_at: '2026-12-01T00:00:00Z',
  updated_at: '2026-12-01T00:00:00Z',
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function stubApi(
  records: MaintenanceRecord[] = [record],
  reminders: unknown[] = [],
) {
  const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/maintenance-reminders')) {
      if (init?.method === 'POST') {
        return jsonResponse({ id: 'r1' }, 201)
      }
      return jsonResponse({ items: reminders })
    }
    if (url.includes('/maintenance')) {
      if (init?.method === 'PATCH') {
        return jsonResponse(record)
      }
      if (init?.method === 'POST') {
        return jsonResponse(record, 201)
      }
      if (init?.method === 'DELETE') {
        return new Response(null, { status: 204 })
      }
      return jsonResponse({ items: records })
    }
    if (url.includes('/fill-ups')) {
      return jsonResponse({ items: [] })
    }
    if (url.includes('/api/v1/vehicles/v1')) {
      return jsonResponse(vehicle)
    }
    return jsonResponse({ items: [] })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function renderList() {
  return render(
    <TestQueryProvider>
      <MemoryRouter>
        <MaintenanceList vehicle={vehicle} />
      </MemoryRouter>
    </TestQueryProvider>,
  )
}

function renderForm() {
  return render(
    <TestQueryProvider>
      <MemoryRouter initialEntries={['/vehicles/v1/maintenance/new']}>
        <Routes>
          <Route
            path="/vehicles/:vehicleId/maintenance/new"
            element={<MaintenanceFormPage mode="create" />}
          />
          <Route path="/vehicles/:vehicleId" element={<div>Vehicle detail</div>} />
        </Routes>
      </MemoryRouter>
    </TestQueryProvider>,
  )
}

function renderEdit() {
  return render(
    <TestQueryProvider>
      <MemoryRouter initialEntries={['/vehicles/v1/maintenance/m1/edit']}>
        <Routes>
          <Route
            path="/vehicles/:vehicleId/maintenance/:recordId/edit"
            element={<MaintenanceFormPage mode="edit" />}
          />
          <Route path="/vehicles/:vehicleId" element={<div>Vehicle detail</div>} />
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

describe('MaintenanceList', () => {
  it('shows an empty state when there are no records', async () => {
    stubApi([])
    renderList()

    expect(await screen.findByText('No maintenance yet')).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Log service' }),
    ).toBeInTheDocument()
  })

  it('selects multiple records and deletes them with confirmation', async () => {
    const second = {
      ...record,
      id: 'm2',
      service_type: 'tires' as const,
      performed_at: '2026-10-01',
    }
    const fetchMock = stubApi([record, second])
    renderList()

    await screen.findByText('Oil change')
    fireEvent.click(screen.getByRole('button', { name: 'Select' }))
    fireEvent.click(screen.getByLabelText('Select all'))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))

    const dialog = screen.getByRole('dialog')
    expect(
      within(dialog).getByText(/Delete 2 maintenance records/),
    ).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete 2' }))

    await waitFor(() => {
      const deletes = fetchMock.mock.calls.filter(
        ([, init]) => (init as RequestInit | undefined)?.method === 'DELETE',
      )
      expect(deletes).toHaveLength(2)
    })
  })

  it('shows line items in the service history', async () => {
    stubApi([
      {
        ...record,
        cost: 120,
        items: [
          { id: 'i1', name: 'Oil', cost: 80 },
          { id: 'i2', name: 'Filter', cost: 40 },
        ],
      },
    ])
    renderList()

    expect(await screen.findByText('Oil')).toBeInTheDocument()
    expect(screen.getByText('Filter')).toBeInTheDocument()
    expect(screen.getByText('$80.00')).toBeInTheDocument()
    expect(screen.getByText('$40.00')).toBeInTheDocument()
  })

  it('shows and searches services recorded together', async () => {
    stubApi([{ ...record, service_types: ['oil_change', 'oil_filter'] }])
    renderList()

    expect(await screen.findByText('+ Oil filter')).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Search maintenance'), {
      target: { value: 'oil filter' },
    })
    expect(screen.getByText('Oil change')).toBeInTheDocument()
  })

  it('filters the history by search text', async () => {
    const second = {
      ...record,
      id: 'm2',
      service_type: 'tires',
      performed_at: '2026-09-01',
      cost: 400,
      vendor: 'Tire Shop',
    }
    stubApi([record, second])
    renderList()

    await screen.findByText('Oil change')
    const search = screen.getByLabelText('Search maintenance')
    fireEvent.change(search, { target: { value: 'tire shop' } })

    expect(screen.queryByText('Oil change')).not.toBeInTheDocument()
    expect(screen.getByText('Tires')).toBeInTheDocument()

    fireEvent.change(search, { target: { value: 'nothing matches' } })
    expect(
      screen.getByText('No records match your search.'),
    ).toBeInTheDocument()
  })

  it('links a service name to its full history', async () => {
    stubApi()
    renderList()

    expect(
      await screen.findByRole('link', { name: 'Oil change' }),
    ).toHaveAttribute(
      'href',
      '/vehicles/v1/maintenance/service/oil_change',
    )
  })

  it('lists records and deletes after confirmation', async () => {
    const fetchMock = stubApi()
    renderList()

    expect(await screen.findByText('Oil change')).toBeInTheDocument()
    expect(screen.getByText(/\$120\.00/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/maintenance/m1'),
        expect.objectContaining({ method: 'DELETE' }),
      )
    })
  })
})

describe('MaintenanceFormPage', () => {
  it('creates a reminder while logging a service', async () => {
    const fetchMock = stubApi([])
    renderForm()

    const days = await screen.findByLabelText(/Remind me every \(days\)/)
    fireEvent.change(days, { target: { value: '180' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save maintenance' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/maintenance-reminders'),
        expect.objectContaining({ method: 'POST' }),
      )
    })
  })

  it('adds line items and derives the total cost', async () => {
    const fetchMock = stubApi([])
    renderForm()

    fireEvent.click(await screen.findByRole('button', { name: 'Add item' }))
    fireEvent.change(screen.getByLabelText('Item 1 name'), {
      target: { value: 'Oil' },
    })
    fireEvent.change(screen.getByLabelText('Item 1 cost'), {
      target: { value: '80' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Add item' }))
    fireEvent.change(screen.getByLabelText('Item 2 name'), {
      target: { value: 'Filter' },
    })
    fireEvent.change(screen.getByLabelText('Item 2 cost'), {
      target: { value: '40' },
    })

    const cost = screen.getByLabelText(/^Cost/) as HTMLInputElement
    expect(cost.value).toBe('120')
    expect(cost).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Save maintenance' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/vehicles/v1/maintenance'),
        expect.objectContaining({ method: 'POST' }),
      )
    })
    const post = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === 'POST',
    )
    const postInit = post?.[1] as RequestInit | undefined
    expect(JSON.parse(String(postInit?.body))).toMatchObject({
      cost: 120,
      items: [
        { name: 'Oil', cost: 80 },
        { name: 'Filter', cost: 40 },
      ],
    })
  })

  it('logs several services as one record', async () => {
    const fetchMock = stubApi([])
    renderForm()

    const add = await screen.findByLabelText('Add another service')
    fireEvent.focus(add)
    fireEvent.change(add, { target: { value: 'oil filter' } })
    fireEvent.keyDown(add, { key: 'Enter' })
    // The picker stays open so several services can be added in one go.
    fireEvent.change(add, { target: { value: 'air filter' } })
    fireEvent.keyDown(add, { key: 'Enter' })
    expect(
      screen.getByRole('button', { name: 'Remove Oil filter' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Remove Air filter' }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))

    fireEvent.click(screen.getByRole('button', { name: 'Save maintenance' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/vehicles/v1/maintenance'),
        expect.objectContaining({ method: 'POST' }),
      )
    })
    const post = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === 'POST',
    )
    const postInit = post?.[1] as RequestInit | undefined
    expect(JSON.parse(String(postInit?.body))).toMatchObject({
      service_type: 'oil_change',
      service_types: ['oil_change', 'oil_filter', 'air_filter'],
    })
  })

  it('preloads and saves additional services when editing', async () => {
    const fetchMock = stubApi([
      { ...record, service_types: ['oil_change', 'oil_filter'] },
    ])
    renderEdit()

    expect(
      await screen.findByRole('button', { name: 'Remove Oil filter' }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save maintenance' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/vehicles/v1/maintenance/m1'),
        expect.objectContaining({ method: 'PATCH' }),
      )
    })
    const patch = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === 'PATCH',
    )
    const patchInit = patch?.[1] as RequestInit | undefined
    expect(JSON.parse(String(patchInit?.body))).toMatchObject({
      service_type: 'oil_change',
      service_types: ['oil_change', 'oil_filter'],
    })
  })

  it('searches services fuzzily and selects the match on Enter', async () => {
    const fetchMock = stubApi([])
    renderForm()

    const service = (await screen.findByLabelText(
      /^Service/,
    )) as HTMLInputElement
    fireEvent.focus(service)
    fireEvent.change(service, { target: { value: 'brk' } })

    expect(
      screen.getByRole('option', { name: 'Brakes' }),
    ).toBeInTheDocument()
    fireEvent.keyDown(service, { key: 'Enter' })
    expect(service.value).toBe('Brakes')

    fireEvent.click(screen.getByRole('button', { name: 'Save maintenance' }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/vehicles/v1/maintenance'),
        expect.objectContaining({ method: 'POST' }),
      )
    })
    const post = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === 'POST',
    )
    const postInit = post?.[1] as RequestInit | undefined
    expect(JSON.parse(String(postInit?.body))).toMatchObject({
      service_type: 'brakes',
    })
  })

  it('clears the service search with the X button', async () => {
    stubApi([])
    renderForm()

    const service = (await screen.findByLabelText(
      /^Service/,
    )) as HTMLInputElement
    fireEvent.focus(service)
    fireEvent.change(service, { target: { value: 'brk' } })
    fireEvent.click(
      screen.getByRole('button', { name: 'Clear service search' }),
    )

    expect(service.value).toBe('')
    expect(
      screen.getByRole('option', { name: 'Oil change' }),
    ).toBeInTheDocument()
  })

  it('keeps free text as a custom service', async () => {
    const fetchMock = stubApi([])
    renderForm()

    const service = (await screen.findByLabelText(
      /^Service/,
    )) as HTMLInputElement
    fireEvent.focus(service)
    fireEvent.change(service, { target: { value: 'Ceramic coating' } })

    expect(
      screen.getByRole('option', { name: /Use custom/ }),
    ).toBeInTheDocument()
    fireEvent.keyDown(service, { key: 'Enter' })
    expect(service.value).toBe('Ceramic coating')

    fireEvent.click(screen.getByRole('button', { name: 'Save maintenance' }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/vehicles/v1/maintenance'),
        expect.objectContaining({ method: 'POST' }),
      )
    })
    const post = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === 'POST',
    )
    const postInit = post?.[1] as RequestInit | undefined
    expect(JSON.parse(String(postInit?.body))).toMatchObject({
      service_type: 'Ceramic coating',
      service_types: ['Ceramic coating'],
    })
  })

  it('moves through item fields on Enter instead of saving', async () => {
    const fetchMock = stubApi([])
    renderForm()

    fireEvent.click(await screen.findByRole('button', { name: 'Add item' }))
    const name = screen.getByLabelText('Item 1 name') as HTMLInputElement
    const cost = screen.getByLabelText('Item 1 cost') as HTMLInputElement
    await waitFor(() => expect(document.activeElement).toBe(name))

    fireEvent.keyDown(name, { key: 'Enter' })
    expect(document.activeElement).toBe(cost)

    fireEvent.keyDown(cost, { key: 'Enter' })
    expect(document.activeElement).not.toBe(cost)
    expect(
      fetchMock.mock.calls.some(
        ([, init]) => (init as RequestInit | undefined)?.method === 'POST',
      ),
    ).toBe(false)
  })

  it('validates the odometer before submitting', async () => {
    const fetchMock = stubApi([])
    renderForm()

    const odometer = (await screen.findByLabelText(/^Odometer/)) as HTMLInputElement
    fireEvent.change(odometer, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save maintenance' }))

    expect(await screen.findByText('Odometer is required.')).toBeInTheDocument()
    expect(
      fetchMock.mock.calls.some(
        ([, init]) => (init as RequestInit | undefined)?.method === 'POST',
      ),
    ).toBe(false)
  })
})


describe('MaintenanceSchedule', () => {
  it('shows the derived status for a reminder', async () => {
    stubApi([], [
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
    ])

    render(
      <TestQueryProvider>
        <MemoryRouter>
          <MaintenanceSchedule vehicle={vehicle} />
        </MemoryRouter>
      </TestQueryProvider>,
    )

    expect(await screen.findByText('Oil change')).toBeInTheDocument()
    expect(screen.getByText('Overdue')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Add reminder' })).toBeInTheDocument()
    expect(document.querySelector('.schedule-item .reminder-due')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Actions for Oil change' }))
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toBeInTheDocument()
  })

  it('shows the distance due and countdown prominently', async () => {
    stubApi([], [
      {
        id: 'r-km',
        vehicle_id: 'v1',
        service_type: 'tires',
        interval_days: null,
        interval_km: 5000,
        due_on: null,
        baseline_at: '2026-01-01',
        baseline_odometer_km: 1000,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
    ])
    render(
      <TestQueryProvider>
        <MemoryRouter>
          <MaintenanceSchedule vehicle={vehicle} />
        </MemoryRouter>
      </TestQueryProvider>,
    )

    expect(await screen.findByText('Tires')).toBeInTheDocument()
    const due = document.querySelector('.schedule-item__due-column')
    expect(due?.textContent).toMatch(/6,?000\s*km/)
    expect(due?.textContent).toMatch(/in\s+5,?000\s*km/)
    expect(screen.getByText('Upcoming')).toBeInTheDocument()
    expect(document.querySelector('.schedule-item__status')).toHaveTextContent(
      'Upcoming',
    )
  })

  it('shows a date-only reminder’s due date and overdue countdown', async () => {
    stubApi([], [
      {
        id: 'r-date',
        vehicle_id: 'v1',
        service_type: 'registration',
        interval_days: null,
        interval_km: null,
        due_on: '2020-01-15',
        baseline_at: '2020-01-01',
        baseline_odometer_km: null,
        created_at: '2020-01-01T00:00:00Z',
        updated_at: '2020-01-01T00:00:00Z',
      },
    ])
    render(
      <TestQueryProvider>
        <MemoryRouter>
          <MaintenanceSchedule vehicle={vehicle} />
        </MemoryRouter>
      </TestQueryProvider>,
    )

    expect(await screen.findByText('Registration')).toBeInTheDocument()
    const item = document.querySelector('.schedule-item--overdue')
    expect(item?.textContent).toContain(formatDateOnly('2020-01-15'))
    expect(item?.textContent).toMatch(/days overdue/)
    expect(screen.getByText('Overdue')).toBeInTheDocument()
  })

  it('marks a reminder done with a prefilled service record', async () => {
    const fetchMock = stubApi([], [
      {
        id: 'r1',
        vehicle_id: 'v1',
        service_type: 'oil_change',
        interval_days: 180,
        interval_km: null,
        due_on: null,
        baseline_at: '2026-01-01',
        baseline_odometer_km: 1000,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
    ])
    render(
      <TestQueryProvider>
        <MemoryRouter>
          <MaintenanceSchedule vehicle={vehicle} />
        </MemoryRouter>
      </TestQueryProvider>,
    )

    fireEvent.click(
      await screen.findByRole('button', { name: 'Mark Oil change done' }),
    )

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/api/v1/vehicles/v1/maintenance'),
        expect.objectContaining({ method: 'POST' }),
      )
    })
    const post = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === 'POST',
    )
    const postInit = post?.[1] as RequestInit | undefined
    expect(JSON.parse(String(postInit?.body))).toMatchObject({
      service_type: 'oil_change',
      odometer_km: 1000,
    })
    expect(await screen.findByText(/Logged Oil change\./)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/maintenance/m1'),
        expect.objectContaining({ method: 'DELETE' }),
      )
    })
    await waitFor(() => {
      expect(screen.queryByText(/Logged Oil change\./)).not.toBeInTheDocument()
    })
  })

  it('adds a cost to the record from the Done toast', async () => {
    const fetchMock = stubApi([], [
      {
        id: 'r1',
        vehicle_id: 'v1',
        service_type: 'oil_change',
        interval_days: 180,
        interval_km: null,
        due_on: null,
        baseline_at: '2026-01-01',
        baseline_odometer_km: 1000,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      },
    ])
    render(
      <TestQueryProvider>
        <MemoryRouter>
          <MaintenanceSchedule vehicle={vehicle} />
        </MemoryRouter>
      </TestQueryProvider>,
    )

    fireEvent.click(
      await screen.findByRole('button', { name: 'Mark Oil change done' }),
    )
    fireEvent.change(await screen.findByLabelText('Cost'), {
      target: { value: '25' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/maintenance/m1'),
        expect.objectContaining({ method: 'PATCH' }),
      )
    })
    const patch = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === 'PATCH',
    )
    const patchInit = patch?.[1] as RequestInit | undefined
    expect(JSON.parse(String(patchInit?.body))).toEqual({ cost: 25 })
    expect(await screen.findByText(/Cost saved\./)).toBeInTheDocument()
  })

  it('collapses services without a reminder behind a disclosure', async () => {
    stubApi([
      {
        id: 'm2',
        vehicle_id: 'v1',
        service_type: 'tires',
        performed_at: '2026-11-01',
        odometer_km: 14000,
        cost: 200,
        vendor: null,
        notes: null,
        items: [],
        created_at: '2026-11-01T00:00:00Z',
        updated_at: '2026-11-01T00:00:00Z',
      },
    ])

    render(
      <TestQueryProvider>
        <MemoryRouter>
          <MaintenanceSchedule vehicle={vehicle} />
        </MemoryRouter>
      </TestQueryProvider>,
    )

    expect(await screen.findByText(/Show all services/)).toBeInTheDocument()
    expect(screen.queryByText('Tires')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Show all services/ }))
    expect(screen.getByText('Tires')).toBeInTheDocument()
  })
})


function renderReminderForm() {
  return render(
    <TestQueryProvider>
      <MemoryRouter initialEntries={['/vehicles/v1/reminders/new']}>
        <Routes>
          <Route
            path="/vehicles/:vehicleId/reminders/new"
            element={<ReminderFormPage mode="create" />}
          />
          <Route path="/vehicles/:vehicleId" element={<div>Vehicle detail</div>} />
        </Routes>
      </MemoryRouter>
    </TestQueryProvider>,
  )
}

describe('ReminderFormPage', () => {
  it('creates a one-off date reminder from date mode', async () => {
    const fetchMock = stubApi()
    renderReminderForm()

    const trigger = await screen.findByRole('group', {
      name: 'Reminder trigger',
    })
    fireEvent.click(within(trigger).getByRole('button', { name: 'Date' }))
    fireEvent.change(screen.getByLabelText(/^Due date/), {
      target: { value: '2027-06-01' },
    })

    expect(screen.getAllByText(/A one-off deadline/).length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: 'Save reminder' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/maintenance-reminders'),
        expect.objectContaining({ method: 'POST' }),
      )
    })
    const post = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === 'POST',
    )
    expect(JSON.parse(String((post?.[1] as RequestInit).body))).toMatchObject({
      due_on: '2027-06-01',
      interval_days: null,
      interval_km: null,
    })
  })

  it('creates a day interval and previews its source', async () => {
    const fetchMock = stubApi()
    renderReminderForm()

    fireEvent.change(await screen.findByLabelText(/^Every \(days\)/), {
      target: { value: '180' },
    })
    expect(
      await screen.findByText(/Based on your last Oil change service/),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Save reminder' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/maintenance-reminders'),
        expect.objectContaining({ method: 'POST' }),
      )
    })
    const post = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === 'POST',
    )
    expect(JSON.parse(String((post?.[1] as RequestInit).body))).toMatchObject({
      interval_days: 180,
      interval_km: null,
      due_on: null,
    })
  })

  it('shows the current odometer beside the baseline field', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input)
        if (url.includes('/maintenance-reminders')) {
          return jsonResponse({ items: [] })
        }
        if (url.includes('/maintenance')) {
          return jsonResponse({ items: [] })
        }
        if (url.includes('/fill-ups')) {
          return jsonResponse({
            items: [
              {
                id: 'f1',
                vehicle_id: 'v1',
                filled_at: '2026-12-01T10:00:00',
                odometer_km: 12345,
                volume_l: 40,
                price_per_liter: 1.5,
                is_partial: false,
                station: null,
                notes: null,
                created_at: '2026-12-01T00:00:00Z',
                updated_at: '2026-12-01T00:00:00Z',
              },
            ],
          })
        }
        return jsonResponse(vehicle)
      }),
    )

    render(
      <TestQueryProvider>
        <MemoryRouter initialEntries={['/vehicles/v1/reminders/new']}>
          <Routes>
            <Route
              path="/vehicles/:vehicleId/reminders/new"
              element={<ReminderFormPage mode="create" />}
            />
            <Route path="/vehicles/:vehicleId" element={<div>Vehicle detail</div>} />
          </Routes>
        </MemoryRouter>
      </TestQueryProvider>,
    )

    expect(await screen.findByText(/Current odometer: 12,345 km/)).toBeInTheDocument()
  })

  it('stores the vehicle starting odometer for a distance reminder with no baseline', async () => {
    const fetchMock = stubApi([], [])
    renderReminderForm()

    const trigger = await screen.findByRole('group', {
      name: 'Reminder trigger',
    })
    fireEvent.click(within(trigger).getByRole('button', { name: 'Distance' }))
    fireEvent.change(screen.getByLabelText(/^Every \(km\)/), {
      target: { value: '10000' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save reminder' }))

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/maintenance-reminders'),
        expect.objectContaining({ method: 'POST' }),
      )
    })
    const post = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === 'POST',
    )
    expect(JSON.parse(String((post?.[1] as RequestInit).body))).toMatchObject({
      interval_km: 10000,
      baseline_odometer_km: 1000,
    })
  })
})


describe('MaintenanceFormPage prefill', () => {
  it('preselects the service from the URL', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => {
        const url = String(input)
        if (url.includes('/maintenance-reminders')) {
          return jsonResponse({ items: [] })
        }
        if (url.includes('/maintenance')) {
          return jsonResponse({ items: [] })
        }
        if (url.includes('/fill-ups')) {
          return jsonResponse({ items: [] })
        }
        return jsonResponse(vehicle)
      }),
    )

    render(
      <TestQueryProvider>
        <MemoryRouter
          initialEntries={['/vehicles/v1/maintenance/new?service_type=tires']}
        >
          <Routes>
            <Route
              path="/vehicles/:vehicleId/maintenance/new"
              element={<MaintenanceFormPage mode="create" />}
            />
            <Route path="/vehicles/:vehicleId" element={<div>Vehicle detail</div>} />
          </Routes>
        </MemoryRouter>
      </TestQueryProvider>,
    )

    const service = (await screen.findByLabelText(
      /^Service/,
    )) as HTMLInputElement
    await waitFor(() => expect(service.value).toBe('Tires'))
  })
})


function renderServiceHistory(serviceType = 'oil_change') {
  return render(
    <TestQueryProvider>
      <MemoryRouter
        initialEntries={[
          `/vehicles/v1/maintenance/service/${encodeURIComponent(serviceType)}`,
        ]}
      >
        <Routes>
          <Route
            path="/vehicles/:vehicleId/maintenance/service/:serviceType"
            element={<ServiceHistoryPage />}
          />
        </Routes>
      </MemoryRouter>
    </TestQueryProvider>,
  )
}

describe('ServiceHistoryPage', () => {
  it('summarises every record for one service type', async () => {
    const older = {
      ...record,
      id: 'm0',
      performed_at: '2026-06-01',
      odometer_km: 10000,
      cost: 80,
      vendor: null,
    }
    const other = {
      ...record,
      id: 'm2',
      service_type: 'tires',
      performed_at: '2026-09-01',
    }
    stubApi([record, older, other])

    renderServiceHistory()

    expect(
      await screen.findByRole('heading', { name: 'Oil change' }),
    ).toBeInTheDocument()
    expect(screen.getByText('$200.00')).toBeInTheDocument()
    expect(screen.getAllByText('Oil change')).toHaveLength(3)
    expect(screen.queryByText('Tires')).not.toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Log service' }),
    ).toHaveAttribute(
      'href',
      '/vehicles/v1/maintenance/new?service_type=oil_change',
    )
  })

  it('includes a record under each service it covered', async () => {
    stubApi([{ ...record, service_types: ['oil_change', 'oil_filter'] }])

    renderServiceHistory('oil_filter')

    expect(
      await screen.findByRole('heading', { name: 'Oil filter' }),
    ).toBeInTheDocument()
    expect(screen.getAllByText('$120.00')).toHaveLength(2)
  })

  it('shows the derived next due state for the service', async () => {
    stubApi([{ ...record, performed_at: '2026-10-01' }], [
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
    ])

    renderServiceHistory()

    expect(await screen.findByText('Overdue')).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'Edit reminder' }),
    ).toBeInTheDocument()
  })
})
