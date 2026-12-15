import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

import type { MaintenanceReminder } from '../src/api/reminders'
import type { Vehicle } from '../src/api/vehicles'
import { ReminderCard } from '../src/components/ReminderCard'
import { formatDateOnly } from '../src/dates'
import { buildReminderRows } from '../src/reminder-view'

const vehicle: Vehicle = {
  id: 'v1',
  name: 'Daily',
  make: 'Toyota',
  model: 'Corolla',
  year: 2020,
  license_plate: null,
  starting_odometer_km: 7000,
  notes: null,
  archived_at: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

function reminder(
  overrides: Partial<MaintenanceReminder> = {},
): MaintenanceReminder {
  return {
    id: 'r1',
    vehicle_id: 'v1',
    service_type: 'oil_change',
    interval_days: null,
    interval_km: 5000,
    due_on: null,
    baseline_at: '2026-01-01',
    baseline_odometer_km: 1000,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

function renderRow(
  row: ReturnType<typeof buildReminderRows>[number],
  showVehicle = true,
) {
  return render(
    <MemoryRouter>
      <ReminderCard entry={row} showVehicle={showVehicle} />
    </MemoryRouter>,
  )
}

describe('ReminderCard', () => {
  it('leads with a distance overdue countdown and exact due odometer', () => {
    const rows = buildReminderRows(
      [{ vehicle, reminders: [reminder()], maintenance: [], fillUps: [] }],
      '2026-02-01',
    )
    const { container } = renderRow(rows[0]!)

    expect(
      container.querySelector('.reminder-card__due-big')?.textContent,
    ).toMatch(/1,?000\s*km overdue/)
    expect(screen.getByText(/Due at 6,?000\s*km/)).toBeInTheDocument()
    expect(screen.getByText('Overdue')).toBeInTheDocument()
    expect(screen.getByText('Never logged')).toBeInTheDocument()
    expect(container.querySelector('.reminder-card__progress')).not.toBeNull()
    expect(screen.queryByText('Next due')).not.toBeInTheDocument()
    expect(screen.queryByText('Last service')).not.toBeInTheDocument()
  })

  it('shows date and distance as two compact deadline columns', () => {
    const rows = buildReminderRows(
      [
        {
          vehicle: { ...vehicle, starting_odometer_km: 1000 },
          reminders: [
            reminder({ interval_days: 30, interval_km: 5000 }),
          ],
          maintenance: [],
          fillUps: [],
        },
      ],
      '2026-01-20',
    )
    renderRow(rows[0]!)

    expect(screen.getByText('Date')).toBeInTheDocument()
    expect(screen.getByText('Distance')).toBeInTheDocument()
    expect(
      screen.getByText(formatDateOnly('2026-01-31')),
    ).toBeInTheDocument()
    expect(screen.getByText(/6,?000\s*km/)).toBeInTheDocument()
    expect(screen.getByText('in 11 days')).toBeInTheDocument()
    expect(screen.getByText(/in 5,?000\s*km/)).toBeInTheDocument()
    expect(screen.getByText('Due soon')).toBeInTheDocument()
  })

  it('shows a date-only countdown with its due date underneath', () => {
    const rows = buildReminderRows(
      [
        {
          vehicle,
          reminders: [
            reminder({
              interval_days: 30,
              interval_km: null,
              baseline_at: '2026-02-01',
            }),
          ],
          maintenance: [],
          fillUps: [],
        },
      ],
      '2026-02-01',
    )
    const { container } = renderRow(rows[0]!, false)

    expect(
      container.querySelector('.reminder-card__due-big')?.textContent,
    ).toBe('in 30 days')
    expect(
      screen.getByText(`Due ${formatDateOnly('2026-03-03')}`),
    ).toBeInTheDocument()
    expect(screen.getByText('Upcoming')).toBeInTheDocument()
  })

  it('renders an edit action in the footer when provided', () => {
    const rows = buildReminderRows(
      [{ vehicle, reminders: [reminder()], maintenance: [], fillUps: [] }],
      '2026-02-01',
    )
    const { container } = renderRow(rows[0]!)
    expect(container.querySelector('.reminder-card__footer')).toBeNull()

    const actions = render(
      <MemoryRouter>
        <ReminderCard
          entry={rows[0]!}
          actions={<button type="button">Action</button>}
        />
      </MemoryRouter>,
    )
    expect(within(actions.container).getByRole('button', { name: 'Action' })).toBeInTheDocument()
  })
})
