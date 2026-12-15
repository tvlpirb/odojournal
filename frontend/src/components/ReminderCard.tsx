import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { formatDateOnly } from '../dates'
import { maintenanceTypeLabel } from '../maintenance-types'
import {
  reminderDateCountdown,
  reminderDistanceCountdown,
  REMINDER_STATUS_LABEL,
  type ReminderRowView,
} from '../reminder-view'
import { formatOdometer } from '../units'
import { useUnits } from '../units-context'
import { ServiceIcon } from './ServiceIcon'

type Props = {
  entry: ReminderRowView
  showVehicle?: boolean
  actions?: ReactNode
}

/** A compact, due-first reminder card with the evidence kept secondary. */
export function ReminderCard({ entry, showVehicle = false, actions }: Props) {
  const { units } = useUnits()
  const { vehicle, row } = entry
  const label = maintenanceTypeLabel(row.serviceType)
  const due = row.due
  const distance = (km: number) => formatOdometer(km, units)
  const dateCountdown = reminderDateCountdown(due?.daysRemaining ?? null)
  const distanceCountdown = reminderDistanceCountdown(
    due?.kmRemaining ?? null,
    distance,
  )
  const hasDateDue = due?.dueDate !== null && due?.dueDate !== undefined
  const hasDistanceDue =
    due?.dueOdometerKm !== null && due?.dueOdometerKm !== undefined
  const showBothDeadlines =
    due !== null && hasDateDue && hasDistanceDue && row.status !== 'completed'
  const lastText = row.lastRecord
    ? `Last done ${formatDateOnly(row.lastRecord.performed_at)} · ${distance(
        row.lastRecord.odometer_km,
      )}`
    : 'Never logged'

  return (
    <article className={`reminder-card reminder-card--${row.status}`}>
      <header className="reminder-card__head">
        <ServiceIcon serviceType={row.serviceType} />
        <div className="reminder-card__title">
          <span className="reminder-card__service">
            <Link
              to={`/vehicles/${vehicle.id}/maintenance/service/${encodeURIComponent(row.serviceType)}`}
              viewTransition
            >
              {label}
            </Link>
          </span>
          {showVehicle ? (
            <Link
              className="reminder-card__vehicle"
              to={`/vehicles/${vehicle.id}?log=maintenance&service=${encodeURIComponent(row.serviceType)}`}
              viewTransition
            >
              {vehicle.name}
            </Link>
          ) : null}
        </div>
        <span className={`reminder-badge reminder-badge--${row.status}`}>
          {row.status === 'untracked'
            ? 'No reminder'
            : REMINDER_STATUS_LABEL[row.status]}
        </span>
      </header>

      {due ? (
        <div className="reminder-card__due">
          {showBothDeadlines ? (
            <div className="reminder-card__deadlines">
              <div className="reminder-card__deadline">
                <span className="reminder-card__deadline-label">Date</span>
                <span className="reminder-card__deadline-value">
                  {formatDateOnly(due.dueDate as string)}
                </span>
                {dateCountdown ? (
                  <span className="reminder-card__deadline-count">
                    {dateCountdown}
                  </span>
                ) : null}
              </div>
              <div className="reminder-card__deadline">
                <span className="reminder-card__deadline-label">Distance</span>
                <span className="reminder-card__deadline-value">
                  {distance(due.dueOdometerKm as number)}
                </span>
                {distanceCountdown ? (
                  <span className="reminder-card__deadline-count">
                    {distanceCountdown}
                  </span>
                ) : null}
              </div>
            </div>
          ) : row.status === 'completed' ? (
            <>
              <span className="reminder-card__due-big">Completed</span>
              {hasDateDue ? (
                <span className="reminder-card__due-sub">
                  Was due {formatDateOnly(due.dueDate as string)}
                </span>
              ) : null}
            </>
          ) : (
            <>
              <span className="reminder-card__due-big">
                {hasDateDue
                  ? dateCountdown ?? formatDateOnly(due.dueDate as string)
                  : hasDistanceDue
                    ? distanceCountdown ??
                      distance(due.dueOdometerKm as number)
                    : 'No baseline yet'}
              </span>
              {hasDateDue ? (
                <span className="reminder-card__due-sub">
                  Due {formatDateOnly(due.dueDate as string)}
                </span>
              ) : hasDistanceDue ? (
                <span className="reminder-card__due-sub">
                  Due at {distance(due.dueOdometerKm as number)}
                </span>
              ) : null}
            </>
          )}
        </div>
      ) : (
        <div className="reminder-card__due">
          <span className="reminder-card__due-big reminder-card__due-big--muted">
            No reminder
          </span>
        </div>
      )}

      <p className="reminder-card__last">{lastText}</p>

      {due && due.progress !== null ? (
        <span className="reminder-card__progress" aria-hidden="true">
          <span style={{ width: `${Math.round(due.progress * 100)}%` }} />
        </span>
      ) : null}

      {actions ? (
        <footer className="reminder-card__footer">{actions}</footer>
      ) : null}
    </article>
  )
}
