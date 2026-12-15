import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

import { formatDateOnly } from '../dates'
import { maintenanceTypeLabel } from '../maintenance-types'
import {
  REMINDER_STATUS_LABEL,
  type ReminderRowView,
} from '../reminder-view'
import { formatOdometer } from '../units'
import { useUnits } from '../units-context'
import { ReminderDueLedger } from './ReminderDueLedger'
import { ServiceIcon } from './ServiceIcon'

type Props = {
  entry: ReminderRowView
  showVehicle?: boolean
  actions?: ReactNode
}

/** A compact reminder card with the deadline in a right-aligned ledger. */
export function ReminderCard({ entry, showVehicle = false, actions }: Props) {
  const { units } = useUnits()
  const { vehicle, row } = entry
  const label = maintenanceTypeLabel(row.serviceType)
  const distance = (km: number) => formatOdometer(km, units)
  const lastText = row.lastRecord
    ? `Last done ${formatDateOnly(row.lastRecord.performed_at)} · ${distance(
        row.lastRecord.odometer_km,
      )}`
    : 'Never logged'

  return (
    <article className={`reminder-card reminder-card--${row.status}`}>
      <div className="reminder-card__top">
        <div className="reminder-card__main">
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
          </header>
          <p className="reminder-card__last">{lastText}</p>
        </div>

        <div className="reminder-card__due-column">
          <ReminderDueLedger row={row} />
        </div>
      </div>

      <footer className="reminder-card__footer">
        <span className={`reminder-badge reminder-badge--${row.status}`}>
          {row.status === 'untracked'
            ? 'No reminder'
            : REMINDER_STATUS_LABEL[row.status]}
        </span>
        {actions ? (
          <span className="reminder-card__footer-actions">{actions}</span>
        ) : null}
      </footer>
    </article>
  )
}
