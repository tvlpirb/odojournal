import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'

import { errorMessage } from '../api/client'
import {
  useCreateMaintenance,
  useDeleteMaintenance,
  useDeleteReminder,
  useFillUps,
  useMaintenance,
  useReminders,
  useUpdateMaintenance,
} from '../api/queries'
import type { MaintenanceReminder } from '../api/reminders'
import type { Vehicle } from '../api/vehicles'
import { ConfirmDialog } from './ConfirmDialog'
import { ServiceIcon } from './ServiceIcon'
import { ErrorState, LoadingState } from './PageState'
import { useCurrency } from '../currency-context'
import { formatDateOnly, todayISO } from '../dates'
import {
  buildMaintenanceSchedule,
  nextServiceText,
  urgentScheduleRows,
  type ScheduleRow,
  type ScheduleStatus,
} from '../maintenance-schedule'
import { maintenanceTypeLabel } from '../maintenance-types'
import { currentOdometerKm } from '../reminders'
import {
  reminderDateCountdown,
  reminderDistanceCountdown,
  reminderSummaryText,
} from '../reminder-view'
import { formatOdometer } from '../units'
import { useUnits } from '../units-context'

type Props = {
  vehicle: Vehicle
  variant?: 'full' | 'compact'
  /** Service type to scroll to and flash, e.g. from a Home link. */
  highlightService?: string | null
}

const STATUS_LABEL: Record<ScheduleStatus, string> = {
  overdue: 'Overdue',
  due_soon: 'Due soon',
  upcoming: 'Upcoming',
  not_started: 'Not started',
  completed: 'Completed',
  untracked: 'No reminder',
}

const COMPACT_LIMIT = 4

/** A per-service schedule of last service and next due. */
export function MaintenanceSchedule({
  vehicle,
  variant = 'full',
  highlightService = null,
}: Props) {
  const { units } = useUnits()
  const remindersQuery = useReminders(vehicle.id)
  const recordsQuery = useMaintenance(vehicle.id)
  const fillUpsQuery = useFillUps(vehicle.id)
  const deleteMutation = useDeleteReminder(vehicle.id)
  const { symbol } = useCurrency()
  const createRecord = useCreateMaintenance(vehicle.id)
  const deleteRecord = useDeleteMaintenance(vehicle.id)
  const updateRecord = useUpdateMaintenance(vehicle.id)
  const navigate = useNavigate()
  const [pendingDelete, setPendingDelete] = useState<MaintenanceReminder | null>(null)
  const [lastLogged, setLastLogged] = useState<{ id: string; label: string } | null>(
    null,
  )
  const [costValue, setCostValue] = useState('')
  const [costSaved, setCostSaved] = useState(false)
  const [menuId, setMenuId] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  const containerRef = useRef<HTMLElement | null>(null)

  // Keep the confirmation long enough to enter a cost; typing resets it.
  useEffect(() => {
    if (!lastLogged) {
      return
    }
    const timer = setTimeout(
      () => setLastLogged(null),
      costSaved ? 8_000 : 20_000,
    )
    return () => clearTimeout(timer)
  }, [lastLogged, costSaved, costValue])

  const loading =
    remindersQuery.isPending || recordsQuery.isPending || fillUpsQuery.isPending

  // Scroll to and flash a service named in the URL (from a Home link).
  // oxlint-disable react/set-state-in-effect
  useEffect(() => {
    if (!highlightService || !containerRef.current) {
      return
    }
    const element = Array.from(
      containerRef.current.querySelectorAll<HTMLElement>('[data-service]'),
    ).find((item) => item.dataset.service === highlightService)
    if (!element) {
      return
    }
    element.classList.add('schedule-item--highlight')
    element.scrollIntoView?.({ block: 'center', behavior: 'smooth' })
    const timer = setTimeout(
      () => element.classList.remove('schedule-item--highlight'),
      2200,
    )
    return () => {
      clearTimeout(timer)
      element.classList.remove('schedule-item--highlight')
    }
  }, [
    highlightService,
    remindersQuery.data,
    recordsQuery.data,
    fillUpsQuery.data,
  ])
  // oxlint-enable react/set-state-in-effect

  if (loading) {
    return variant === 'full' ? <LoadingState label="Loading maintenance…" /> : null
  }

  if (remindersQuery.isError) {
    return variant === 'full' ? (
      <ErrorState
        message={errorMessage(remindersQuery.error)}
        onRetry={() => void remindersQuery.refetch()}
      />
    ) : null
  }

  const rows = buildMaintenanceSchedule(
    recordsQuery.data ?? [],
    remindersQuery.data ?? [],
    fillUpsQuery.data ?? [],
    vehicle,
  )

  const expanded = variant === 'full' && (showAll || highlightService !== null)
  const collapsible = rows.filter(
    (row) => row.status === 'untracked' || row.status === 'completed',
  )
  const primary = rows.filter(
    (row) => row.status !== 'untracked' && row.status !== 'completed',
  )
  const visible =
    variant === 'compact'
      ? urgentScheduleRows(rows).slice(0, COMPACT_LIMIT)
      : expanded
        ? rows
        : primary

  if (variant === 'compact' && visible.length === 0) {
    return null
  }

  const confirmDelete = () => {
    if (!pendingDelete) {
      return
    }
    deleteMutation.mutate(pendingDelete.id, {
      onSuccess: () => setPendingDelete(null),
    })
  }

  const currentOdo = currentOdometerKm(
    vehicle,
    fillUpsQuery.data ?? [],
    recordsQuery.data ?? [],
  )
  const reminderRows = rows.filter((row) => row.reminder !== null)
  const reminderCounts = reminderRows.reduce(
    (counts, row) => {
      counts.total += 1
      if (row.status === 'overdue') counts.overdue += 1
      else if (row.status === 'due_soon') counts.dueSoon += 1
      else if (row.status === 'upcoming') counts.upcoming += 1
      else if (row.status === 'not_started') counts.notStarted += 1
      else if (row.status === 'completed') counts.completed += 1
      return counts
    },
    {
      overdue: 0,
      dueSoon: 0,
      upcoming: 0,
      notStarted: 0,
      completed: 0,
      total: 0,
    },
  )
  const summaryText = reminderSummaryText(reminderCounts)
  const nextUrgent = reminderRows.find(
    (row) =>
      row.status === 'overdue' ||
      row.status === 'due_soon' ||
      row.status === 'upcoming',
  )

  const markDone = async (row: ScheduleRow) => {
    const label = maintenanceTypeLabel(row.serviceType)
    if (currentOdo === null) {
      navigate(
        `/vehicles/${vehicle.id}/maintenance/new?service_type=${encodeURIComponent(row.serviceType)}`,
        { viewTransition: true },
      )
      return
    }
    try {
      const created = await createRecord.mutateAsync({
        service_type: row.serviceType,
        performed_at: todayISO(),
        odometer_km: currentOdo,
        cost: null,
        vendor: null,
        notes: null,
      })
      if (created) {
        setLastLogged({ id: created.id, label })
        setCostValue('')
        setCostSaved(false)
      }
    } catch {
      // The mutation error is shown below.
    }
  }

  const saveCost = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!lastLogged) {
      return
    }
    const value = Number(costValue)
    if (!costValue.trim() || !Number.isFinite(value) || value < 0) {
      return
    }
    try {
      await updateRecord.mutateAsync({
        recordId: lastLogged.id,
        input: { cost: value },
      })
      setCostSaved(true)
      setCostValue('')
    } catch {
      // The mutation error is shown below.
    }
  }

  const undoLogged = async () => {
    if (!lastLogged) {
      return
    }
    try {
      await deleteRecord.mutateAsync(lastLogged.id)
      setLastLogged(null)
      setCostValue('')
      setCostSaved(false)
    } catch {
      // The mutation error is shown below.
    }
  }


  const nextText = (row: ScheduleRow) =>
    nextServiceText(
      row,
      formatDateOnly,
      (km) => formatOdometer(km, units),
    )

  const lastText = (row: ScheduleRow) =>
    row.lastRecord
      ? `${formatDateOnly(row.lastRecord.performed_at)} · ${formatOdometer(
          row.lastRecord.odometer_km,
          units,
        )}`
      : 'Not logged'

  const dueThreshold = (row: ScheduleRow): string => {
    if (!row.due) {
      return '—'
    }
    if (row.status === 'completed') {
      return 'Completed'
    }
    const parts: string[] = []
    if (row.due.dueDate !== null) {
      parts.push(formatDateOnly(row.due.dueDate))
    }
    if (row.due.dueOdometerKm !== null) {
      parts.push(formatOdometer(row.due.dueOdometerKm, units))
    }
    return parts.length > 0 ? parts.join(' · ') : 'No baseline'
  }

  const dueCountdown = (row: ScheduleRow): string => {
    if (!row.due || row.status === 'completed') {
      return ''
    }
    const parts: string[] = []
    if (row.due.daysRemaining !== null) {
      const text = reminderDateCountdown(row.due.daysRemaining)
      if (text) {
        parts.push(text)
      }
    }
    if (row.due.kmRemaining !== null) {
      const text = reminderDistanceCountdown(
        row.due.kmRemaining,
        (km) => formatOdometer(km, units),
      )
      if (text) {
        parts.push(text)
      }
    }
    return parts.join(' · ')
  }

  return (
    <section className={`schedule schedule--${variant}`} ref={containerRef}>
      <div className="schedule__header">
        <h2>
          {variant === 'compact' ? 'Service & reminders' : 'Maintenance schedule'}
        </h2>
        <span className="schedule__actions">
          {variant === 'compact' && !vehicle.archived_at ? (
            <Link
              className="button button--primary button--sm"
              to={`/vehicles/${vehicle.id}/maintenance/new`}
              viewTransition
            >
              Log service
            </Link>
          ) : null}
          <Link
            className="button button--ghost button--sm"
            to={`/service?vehicle=${vehicle.id}`}
            viewTransition
          >
            {variant === 'compact' ? 'View all' : 'All reminders'}
          </Link>
          {variant === 'full' && !vehicle.archived_at ? (
            <>
              <Link
                className="button button--ghost button--sm"
                to={`/vehicles/${vehicle.id}/templates`}
                viewTransition
              >
                Templates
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
        </span>
      </div>

      {summaryText ? (
        <p className="schedule__summary">
          {summaryText}
          {nextUrgent
            ? ` · Next: ${maintenanceTypeLabel(nextUrgent.serviceType)} ${nextText(nextUrgent)}`
            : ''}
        </p>
      ) : null}

      {lastLogged ? (
        <div className="schedule-toast">
          <p className="schedule-toast__text" role="status">
            ✓ Logged {lastLogged.label}.
            {costSaved
              ? ' Cost saved.'
              : ' Add a cost?'}
          </p>
          {!costSaved ? (
            <form
              className="schedule-toast__cost"
              onSubmit={(event) => void saveCost(event)}
            >
              <label htmlFor="logged-cost" className="visually-hidden">
                Cost
              </label>
              <input
                id="logged-cost"
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                placeholder={`${symbol}0.00`}
                value={costValue}
                onChange={(event) => setCostValue(event.target.value)}
              />
              <button
                type="submit"
                className="schedule-toast__action"
                disabled={
                  !costValue.trim() ||
                  !Number.isFinite(Number(costValue)) ||
                  Number(costValue) < 0 ||
                  updateRecord.isPending
                }
              >
                {updateRecord.isPending ? 'Saving…' : 'Save'}
              </button>
            </form>
          ) : null}
          <button
            type="button"
            className="schedule-toast__action"
            onClick={() => void undoLogged()}
            disabled={deleteRecord.isPending}
          >
            {deleteRecord.isPending ? 'Undoing…' : 'Undo'}
          </button>
        </div>
      ) : null}

      {deleteMutation.error ||
      createRecord.error ||
      deleteRecord.error ||
      updateRecord.error ? (
        <div className="alert" role="alert">
          {errorMessage(
            deleteMutation.error ??
              createRecord.error ??
              deleteRecord.error ??
              updateRecord.error,
          )}
        </div>
      ) : null}

      {rows.length === 0 && variant === 'full' ? (
        <p className="muted">
          No maintenance yet. Log a service or add a reminder to build the
          schedule, or{' '}
          <Link to={`/vehicles/${vehicle.id}/templates`} viewTransition>
            start from a template
          </Link>
          .
        </p>
      ) : null}

      {visible.length > 0 ? (
        <div className="schedule-table">
          {variant === 'full' ? (
            <div className="schedule-head" aria-hidden="true">
              <span>Service</span>
              <span>Last done</span>
              <span>Due</span>
              <span />
            </div>
          ) : null}
          <ul className="schedule-list">
            {visible.map((row) => {
              const label = maintenanceTypeLabel(row.serviceType)
              return (
                <li
                  className={`schedule-item schedule-item--${row.status}`}
                  key={row.serviceType}
                  data-service={row.serviceType}
                >
                  <span className="schedule-item__service">
                    <span className="schedule-item__label">
                      <ServiceIcon serviceType={row.serviceType} />
                      <span className="schedule-item__name">{label}</span>
                    </span>
                    <span
                      className={`schedule-item__status reminder-badge reminder-badge--${row.status}`}
                    >
                      {STATUS_LABEL[row.status]}
                    </span>
                  </span>

                  <span className="schedule-item__last">
                    <span className="schedule-item__cell-label">Last</span>
                    <span className="schedule-item__last-value">
                      {lastText(row)}
                    </span>
                  </span>

                  <span className="schedule-item__due">
                    <span className="schedule-item__cell-label">Due</span>
                    <span className="schedule-item__due-value">
                      {dueThreshold(row)}
                    </span>
                    {dueCountdown(row) ? (
                      <span className="schedule-item__due-countdown">
                        {dueCountdown(row)}
                      </span>
                    ) : null}
                  </span>

                  {row.due && row.due.progress !== null ? (
                    <span className="schedule-item__progress" aria-hidden="true">
                      <span
                        style={{
                          width: `${Math.round(row.due.progress * 100)}%`,
                        }}
                      />
                    </span>
                  ) : null}

                  {variant === 'full' && !vehicle.archived_at ? (
                    <span className="schedule-item__actions">
                      {row.reminder ? (
                        <button
                          type="button"
                          className="schedule-done"
                          aria-label={`Mark ${label} done`}
                          disabled={createRecord.isPending}
                          onClick={() => void markDone(row)}
                        >
                          ✓
                        </button>
                      ) : null}
                      <span
                        className={`schedule-item__menu${menuId === row.serviceType ? ' schedule-item__menu--open' : ''}`}
                      >
                      <button
                        type="button"
                        className="schedule-menu__toggle"
                        aria-label={`Actions for ${label}`}
                        aria-haspopup="menu"
                        aria-expanded={menuId === row.serviceType}
                        onClick={() =>
                          setMenuId(
                            menuId === row.serviceType ? null : row.serviceType,
                          )
                        }
                      >
                        ⋯
                      </button>
                      {menuId === row.serviceType ? (
                        <>
                          <button
                            type="button"
                            className="menu-backdrop"
                            aria-label="Close actions"
                            onClick={() => setMenuId(null)}
                          />
                          <div className="fillup-menu" role="menu">
                            <Link
                              className="fillup-menu__item"
                              role="menuitem"
                              to={`/vehicles/${vehicle.id}/maintenance/service/${encodeURIComponent(row.serviceType)}`}
                              onClick={() => setMenuId(null)}
                              viewTransition
                            >
                              View history
                            </Link>
                            <Link
                              className="fillup-menu__item"
                              role="menuitem"
                              to={`/vehicles/${vehicle.id}/maintenance/new?service_type=${encodeURIComponent(row.serviceType)}`}
                              onClick={() => setMenuId(null)}
                              viewTransition
                            >
                              Log service
                            </Link>
                            {row.reminder ? (
                              <>
                                <Link
                                  className="fillup-menu__item"
                                  role="menuitem"
                                  to={`/vehicles/${vehicle.id}/reminders/${row.reminder.id}/edit`}
                                  onClick={() => setMenuId(null)}
                                  viewTransition
                                >
                                  Edit
                                </Link>
                                <button
                                  type="button"
                                  className="fillup-menu__item"
                                  role="menuitem"
                                  onClick={() => {
                                    setMenuId(null)
                                    setPendingDelete(row.reminder)
                                  }}
                                >
                                  Delete
                                </button>
                              </>
                            ) : (
                              <Link
                                className="fillup-menu__item"
                                role="menuitem"
                                to={`/vehicles/${vehicle.id}/reminders/new?service_type=${encodeURIComponent(row.serviceType)}`}
                                onClick={() => setMenuId(null)}
                                viewTransition
                              >
                                Add reminder
                              </Link>
                            )}
                          </div>
                        </>
                      ) : null}
                      </span>
                    </span>
                  ) : null}
                  {variant === 'compact' ? (
                    <Link
                      className="schedule-item__overlay"
                      to={`/vehicles/${vehicle.id}?log=maintenance&service=${encodeURIComponent(row.serviceType)}`}
                      aria-label={`View ${label} maintenance`}
                      viewTransition
                    />
                  ) : null}
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}

      {variant === 'full' && collapsible.length > 0 ? (
        <button
          type="button"
          className="schedule-show-all"
          onClick={() => setShowAll((current) => !current)}
        >
          {expanded && !highlightService
            ? 'Show fewer services'
            : `Show all services (${collapsible.length} more)`}
        </button>
      ) : null}

      <ConfirmDialog
        open={pendingDelete !== null}
        title="Delete this reminder?"
        message="The service stays in the history; only the reminder is removed."
        confirmLabel="Delete"
        busy={deleteMutation.isPending}
        destructive
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </section>
  )
}
