import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

import { isLocalWorkspace } from '../local/workspace'
import {
  collectUrgentLocalReminders,
  dismissLocalAlert,
  localAlertDismissed,
  maybeShowLocalReminderNotification,
  type LocalReminderAlertState,
} from '../pwa/local-reminders'

/**
 * A local workspace has no server scheduler, so overdue and due-soon service
 * reminders are surfaced when the app opens or resumes: always as an in-app
 * alert, and as a device notification when the user has opted in.
 */
export function LocalReminderAlert() {
  const local = isLocalWorkspace()
  const [alert, setAlert] = useState<LocalReminderAlertState | null>(null)

  // oxlint-disable react/set-state-in-effect
  useEffect(() => {
    if (!local) {
      return
    }
    let cancelled = false
    let sequence = 0

    const evaluate = async (notify: boolean) => {
      const run = ++sequence
      try {
        const next = await collectUrgentLocalReminders()
        if (cancelled || run !== sequence) {
          return
        }
        const dismissed = next ? localAlertDismissed(next.signature) : false
        setAlert(next && !dismissed ? next : null)
        if (notify && next && !dismissed) {
          await maybeShowLocalReminderNotification(next)
        }
      } catch {
        // Local reads can fail when storage is blocked; keep the app usable.
      }
    }

    void evaluate(true)

    const whenVisible = () => {
      if (document.visibilityState === 'visible') {
        void evaluate(true)
      }
    }
    const onFocus = () => void evaluate(true)
    const onLocalWrite = () => void evaluate(false)

    document.addEventListener('visibilitychange', whenVisible)
    window.addEventListener('focus', onFocus)
    window.addEventListener('odojournal:local-write', onLocalWrite)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', whenVisible)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('odojournal:local-write', onLocalWrite)
    }
  }, [local])
  // oxlint-enable react/set-state-in-effect

  if (!local || !alert) {
    return null
  }

  const heading =
    alert.count === 1
      ? '1 service reminder needs attention'
      : `${alert.count} service reminders need attention`
  const next = alert.reminders[0]

  return (
    <div className="local-reminder-alert" role="status">
      <div className="local-reminder-alert__copy">
        <p>
          <strong>{heading}.</strong> {alert.summary}
        </p>
        {next ? (
          <p className="local-reminder-alert__next">
            Next: {next.serviceLabel} · {next.vehicleName}
          </p>
        ) : null}
      </div>
      <div className="local-reminder-alert__actions">
        <Link
          className="button button--primary button--sm"
          to="/service"
          viewTransition
        >
          Review reminders
        </Link>
        <button
          type="button"
          className="button button--ghost button--sm"
          onClick={() => {
            dismissLocalAlert(alert.signature)
            setAlert(null)
          }}
        >
          Dismiss
        </button>
      </div>
    </div>
  )
}
