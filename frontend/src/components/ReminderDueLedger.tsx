import type { ScheduleRow } from '../maintenance-schedule'
import { formatDateOnly } from '../dates'
import {
  reminderDateCountdown,
  reminderDistanceCountdown,
} from '../reminder-view'
import { formatOdometer } from '../units'
import { useUnits } from '../units-context'

/**
 * Right-aligned due ledger shared by service reminder cards and the vehicle
 * maintenance schedule. Shows the exact date/distance threshold with its
 * countdown, stacking both triggers when a reminder has both.
 */
export function ReminderDueLedger({ row }: { row: ScheduleRow }) {
  const { units } = useUnits()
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
  const showBoth =
    due !== null && hasDateDue && hasDistanceDue && row.status !== 'completed'

  if (!due) {
    return (
      <div className={`reminder-due reminder-due--${row.status}`}>
        <div className="reminder-due__row">
          <span className="reminder-due__value reminder-due__value--muted">
            No reminder
          </span>
        </div>
      </div>
    )
  }

  if (showBoth) {
    return (
      <div className={`reminder-due reminder-due--${row.status}`}>
        <div className="reminder-due__row">
          <span className="reminder-due__value">
            {formatDateOnly(due.dueDate as string)}
          </span>
          {dateCountdown ? (
            <span className="reminder-due__count">{dateCountdown}</span>
          ) : null}
        </div>
        <span className="reminder-due__separator" aria-hidden="true" />
        <div className="reminder-due__row">
          <span className="reminder-due__value">
            {distance(due.dueOdometerKm as number)}
          </span>
          {distanceCountdown ? (
            <span className="reminder-due__count">{distanceCountdown}</span>
          ) : null}
        </div>
      </div>
    )
  }

  const value =
    row.status === 'completed'
      ? 'Completed'
      : hasDateDue
        ? formatDateOnly(due.dueDate as string)
        : hasDistanceDue
          ? distance(due.dueOdometerKm as number)
          : 'No baseline yet'
  const countdown =
    row.status === 'completed'
      ? hasDateDue
        ? `Was due ${formatDateOnly(due.dueDate as string)}`
        : null
      : hasDateDue
        ? dateCountdown
        : hasDistanceDue
          ? distanceCountdown
          : null

  return (
    <div className={`reminder-due reminder-due--${row.status}`}>
      <div className="reminder-due__row">
        <span className="reminder-due__value">{value}</span>
        {countdown ? (
          <span className="reminder-due__count">{countdown}</span>
        ) : null}
      </div>
    </div>
  )
}
