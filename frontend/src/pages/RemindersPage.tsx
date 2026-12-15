import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import { errorMessage } from '../api/client'
import { useFleetData } from '../api/queries'
import { ErrorState, LoadingState } from '../components/PageState'
import { ReminderCard } from '../components/ReminderCard'
import { SearchLink } from '../components/SearchLink'
import { formatMoney } from '../currency'
import { useCurrency } from '../currency-context'
import { formatDateOnly, formatDateShort } from '../dates'
import { maintenanceTypeLabel, recordServiceLabel } from '../maintenance-types'
import {
  buildReminderRows,
  countReminders,
  groupReminderRows,
  nextReminderRow,
  reminderDateCountdown,
  reminderDistanceCountdown,
  reminderSummaryText,
} from '../reminder-view'
import { nextServiceText } from '../maintenance-schedule'
import { formatOdometer } from '../units'
import { useUnits } from '../units-context'

/** Every configured reminder across the fleet, grouped by urgency. */
export function RemindersPage() {
  const { units } = useUnits()
  const { symbol } = useCurrency()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const fleet = useFleetData('active')
  const [serviceMenuOpen, setServiceMenuOpen] = useState(false)

  const requestedVehicle = searchParams.get('vehicle')
  const vehicle =
    fleet.entries.find((entry) => entry.vehicle.id === requestedVehicle)?.vehicle ??
    null
  const rows = useMemo(
    () =>
      buildReminderRows(
        vehicle
          ? fleet.entries.filter((entry) => entry.vehicle.id === vehicle.id)
          : fleet.entries,
      ),
    [fleet.entries, vehicle],
  )
  const recentServices = useMemo(() => {
    const entries = vehicle
      ? fleet.entries.filter((entry) => entry.vehicle.id === vehicle.id)
      : fleet.entries
    return entries
      .flatMap((entry) =>
        entry.maintenance.map((record) => ({
          vehicle: entry.vehicle,
          record,
        })),
      )
      .sort((a, b) =>
        a.record.performed_at === b.record.performed_at
          ? a.record.created_at < b.record.created_at
            ? 1
            : -1
          : a.record.performed_at < b.record.performed_at
            ? 1
            : -1,
      )
      .slice(0, 4)
  }, [fleet.entries, vehicle])
  const counts = countReminders(rows)
  const groups = groupReminderRows(rows)
  const next = nextReminderRow(rows)
  const summary = reminderSummaryText(counts)

  const selectVehicle = (id: string) => {
    setServiceMenuOpen(false)
    const params = new URLSearchParams(searchParams)
    if (id) {
      params.set('vehicle', id)
    } else {
      params.delete('vehicle')
    }
    setSearchParams(params, { replace: true })
  }

  useEffect(() => {
    if (!serviceMenuOpen) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setServiceMenuOpen(false)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [serviceMenuOpen])

  const serviceVehicle =
    vehicle ??
    (fleet.entries.length === 1 ? (fleet.entries[0]?.vehicle ?? null) : null)

  const openService = () => {
    if (serviceVehicle) {
      navigate(`/vehicles/${serviceVehicle.id}/maintenance/new`)
      return
    }
    setServiceMenuOpen((open) => !open)
  }

  if (fleet.pending) {
    return <LoadingState label="Loading reminders…" />
  }

  if (fleet.error) {
    return (
      <section className="page">
        <ErrorState message={errorMessage(fleet.error)} />
      </section>
    )
  }

  return (
    <section className="page">
      <header className="page-header" data-walkthrough="service-header">
        <div>
          <p className="eyebrow">Maintenance</p>
          <h1>Service</h1>
          <p className="subtitle">
            {summary ?? 'What is due across your vehicles'}
          </p>
        </div>
        <div className="header-actions">
          <SearchLink />
          <Link
            className="button button--ghost button--sm"
            to={
              vehicle
                ? `/service/history?vehicle=${encodeURIComponent(vehicle.id)}`
                : '/service/history'
            }
            viewTransition
          >
            History
          </Link>
          {vehicle ? (
            <>
              <Link
                className="button button--primary button--sm"
                to={`/vehicles/${vehicle.id}/maintenance/new`}
                viewTransition
              >
                Log service
              </Link>
              <Link
                className="button button--ghost button--sm"
                to={`/vehicles/${vehicle.id}/reminders/new`}
                viewTransition
              >
                Add reminder
              </Link>
            </>
          ) : null}
        </div>
      </header>

      <div className="reminders-overview">
        <label className="reminders-filter" htmlFor="reminders-vehicle">
          Vehicle
          <select
            id="reminders-vehicle"
            value={vehicle?.id ?? ''}
            onChange={(event) => selectVehicle(event.target.value)}
          >
            <option value="">All vehicles</option>
            {fleet.entries.map((entry) => (
              <option key={entry.vehicle.id} value={entry.vehicle.id}>
                {entry.vehicle.name}
              </option>
            ))}
          </select>
        </label>

        <div className="reminders-counts" aria-label="Reminder summary">
          <span className="reminders-count reminders-count--overdue">
            <strong>{counts.overdue}</strong> overdue
          </span>
          <span className="reminders-count reminders-count--soon">
            <strong>{counts.dueSoon}</strong> due soon
          </span>
          <span className="reminders-count">
            <strong>{counts.upcoming}</strong> upcoming
          </span>
          {counts.notStarted > 0 ? (
            <span className="reminders-count">
              <strong>{counts.notStarted}</strong> not started
            </span>
          ) : null}
        </div>
      </div>

      {next ? (
        <Link
          className="reminders-next"
          to={`/vehicles/${next.vehicle.id}?log=maintenance&service=${encodeURIComponent(next.row.serviceType)}`}
          viewTransition
        >
          <span>
            <strong>Next:</strong> {maintenanceTypeLabel(next.row.serviceType)}
            {next.vehicle ? ` · ${next.vehicle.name}` : ''}
          </span>
          <span>
            {nextServiceText(
              next.row,
              formatDateOnly,
              (km) => formatOdometer(km, units),
            )}
            {next.row.due?.daysRemaining !== null &&
            next.row.due?.daysRemaining !== undefined
              ? ` · ${reminderDateCountdown(next.row.due.daysRemaining)}`
              : ''}
            {next.row.due?.kmRemaining !== null &&
            next.row.due?.kmRemaining !== undefined
              ? ` · ${reminderDistanceCountdown(
                  next.row.due.kmRemaining,
                  (km) => formatOdometer(km, units),
                )}`
              : ''}
          </span>
        </Link>
      ) : null}

      {rows.length === 0 ? (
        <div className="empty-state">
          <h2>No service schedule yet</h2>
          <p>
            Add a reminder from a vehicle’s maintenance schedule to start
            tracking what is due next.
          </p>
          <Link className="button button--primary" to="/vehicles" viewTransition>
            Go to vehicles
          </Link>
        </div>
      ) : (
        groups.map((group) => (
          <section className="reminder-group" key={group.status}>
            <h2 className="reminder-group__title">
              {group.label}
              <span>{group.rows.length}</span>
            </h2>
            <div className="reminder-group__list">
              {group.rows.map((entry) => (
                <ReminderCard
                  key={`${entry.vehicle.id}-${entry.row.serviceType}`}
                  entry={entry}
                  showVehicle={!vehicle}
                  actions={
                    <>
                      <Link
                        className="button button--primary button--sm"
                        to={`/vehicles/${entry.vehicle.id}/maintenance/new?service_type=${encodeURIComponent(entry.row.serviceType)}`}
                        viewTransition
                      >
                        Log service
                      </Link>
                      <Link
                        className="reminder-card__action"
                        to={`/vehicles/${entry.vehicle.id}/reminders/${entry.row.reminder!.id}/edit`}
                        viewTransition
                        aria-label="Edit reminder"
                        title="Edit reminder"
                      >
                        <svg
                          viewBox="0 0 24 24"
                          width="16"
                          height="16"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17v3Z" />
                          <path d="m14 7 3 3" />
                        </svg>
                      </Link>
                    </>
                  }
                />
              ))}
            </div>
          </section>
        ))
      )}

      {recentServices.length > 0 ? (
        <section className="home-section">
          <header className="home-section__header">
            <h2>Recent services</h2>
            <Link
              to={
                vehicle
                  ? `/service/history?vehicle=${encodeURIComponent(vehicle.id)}`
                  : '/service/history'
              }
              viewTransition
            >
              View all history
            </Link>
          </header>
          <ul className="recent-list">
            {recentServices.map(({ vehicle: serviceVehicle, record }) => (
              <li key={record.id}>
                <Link
                  className="recent-row"
                  to={`/vehicles/${serviceVehicle.id}/maintenance/service/${encodeURIComponent(record.service_type)}`}
                  viewTransition
                >
                  <span className="recent-row__date">
                    {formatDateShort(record.performed_at)}
                  </span>
                  <span className="recent-row__meta">
                    <strong>{serviceVehicle.name}</strong> ·{' '}
                    {recordServiceLabel(record)} ·{' '}
                    {formatOdometer(record.odometer_km, units)}
                  </span>
                  <span className="recent-row__economy">
                    {record.cost === null
                      ? '—'
                      : formatMoney(record.cost, symbol)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {fleet.entries.length > 0 ? (
        <>
          {serviceMenuOpen ? (
            <>
              <button
                type="button"
                className="menu-backdrop"
                aria-label="Close service menu"
                onClick={() => setServiceMenuOpen(false)}
              />
              <div
                id="service-add-menu"
                className="fab-menu"
                role="menu"
                aria-label="Log service"
              >
                <p className="fab-menu__title">Log service for…</p>
                {fleet.entries.map((entry) => (
                  <Link
                    key={entry.vehicle.id}
                    className="fab-menu__item"
                    role="menuitem"
                    to={`/vehicles/${entry.vehicle.id}/maintenance/new`}
                    viewTransition
                    onClick={() => setServiceMenuOpen(false)}
                  >
                    <span className="fab-menu__text">
                      <strong>{entry.vehicle.name}</strong>
                      <small>
                        {entry.vehicle.make} {entry.vehicle.model}
                      </small>
                    </span>
                  </Link>
                ))}
              </div>
            </>
          ) : null}
          <button
            type="button"
            className="fab fab--label"
            aria-label="Log service"
            aria-haspopup={serviceVehicle ? undefined : 'menu'}
            aria-expanded={serviceVehicle ? undefined : serviceMenuOpen}
            aria-controls={serviceVehicle ? undefined : 'service-add-menu'}
            onClick={openService}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M14.5 6.5a4 4 0 0 0-5.2 5.2L4 17l3 3 5.3-5.3a4 4 0 0 0 5.2-5.2l-2.5 2.5-2-2 2.5-2.5Z" />
            </svg>
            Log service
          </button>
        </>
      ) : null}
    </section>
  )
}
