import { useEffect, useState } from 'react'

import { errorMessage } from '../api/client'
import {
  getNotificationSettings,
  removePushSubscription,
  savePushSubscription,
  sendTestNotification,
  updateNotificationSettings,
  type NotificationSettings,
} from '../api/notifications'
import {
  disableLocalAlerts,
  enableLocalAlerts,
  localAlertPermission,
  localAlertPreferenceOn,
  type LocalAlertPermission,
} from '../pwa/local-reminders'
import { isIos, isStandalone } from '../pwa/install'
import {
  currentPushSubscription,
  pushSupport,
  subscribeToPush,
  unsubscribeFromPush,
  type PushSupport,
} from '../pwa/notifications'

const HOURS = Array.from({ length: 24 }, (_, hour) => hour)

function hourLabel(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`
}

function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}

type Props = {
  local: boolean
  signedIn: boolean
  active: boolean
}

/** Account digest preferences and this device's push subscription. */
export function NotificationSettingsPanel({
  local,
  signedIn,
  active,
}: Props) {
  const [settings, setSettings] = useState<NotificationSettings | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [draft, setDraft] = useState<Partial<NotificationSettings>>({})
  const [support, setSupport] = useState<PushSupport>(() => pushSupport())
  const [subscribed, setSubscribed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    if (local || !signedIn || !active) {
      return
    }
    let cancelled = false
    setLoading(true)
    setLoadError('')
    void getNotificationSettings()
      .then((next) => {
        if (!cancelled) {
          setSettings(next)
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setLoadError(errorMessage(error))
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false)
        }
      })
    void currentPushSubscription().then((subscription) => {
      if (!cancelled) {
        setSubscribed(Boolean(subscription))
        setSupport(pushSupport())
      }
    })
    return () => {
      cancelled = true
    }
  }, [active, local, signedIn])

  const refreshSettings = async () => {
    try {
      setSettings(await getNotificationSettings())
    } catch (error) {
      setLoadError(errorMessage(error))
    }
  }

  if (local) {
    return <LocalNotificationSettings />
  }

  if (!signedIn) {
    return (
      <p className="muted">
        Sign in to an account to enable notification digests.
      </p>
    )
  }

  if (loading && !settings) {
    return <p className="muted">Loading notification settings…</p>
  }

  if (loadError && !settings) {
    return (
      <p className="field__error" role="alert">
        {loadError}
      </p>
    )
  }

  if (!settings) {
    return null
  }

  const value = { ...settings, ...draft }
  const dirty = Object.keys(draft).length > 0

  const change = <K extends keyof NotificationSettings,>(
    key: K,
    next: NotificationSettings[K],
  ) => {
    setDraft((current) => ({ ...current, [key]: next }))
    setMessage('')
  }

  const saveSettings = async () => {
    setBusy(true)
    setMessage('')
    try {
      const updated = await updateNotificationSettings({
        digest_hour: value.digest_hour,
        timezone: value.timezone,
        notify_due: value.notify_due,
        notify_weekly: value.notify_weekly,
        email_notifications: value.email_notifications,
      })
      setSettings(updated)
      setDraft({})
      setMessage('Notification settings saved.')
    } catch (error) {
      setMessage(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const enablePush = async () => {
    setBusy(true)
    setMessage('')
    try {
      const subscription = await subscribeToPush(settings.vapid_public_key)
      const json = subscription.toJSON()
      const keys = json.keys
      if (!keys?.p256dh || !keys.auth) {
        throw new Error('The browser did not return push encryption keys.')
      }
      await savePushSubscription({
        endpoint: subscription.endpoint,
        keys: { p256dh: keys.p256dh, auth: keys.auth },
        user_agent: navigator.userAgent.slice(0, 255),
      })
      setSubscribed(true)
      setSupport(pushSupport())
      await refreshSettings()
      setMessage('Push notifications enabled on this device.')
    } catch (error) {
      setSupport(pushSupport())
      setMessage(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const disablePush = async () => {
    setBusy(true)
    setMessage('')
    try {
      const endpoint = await unsubscribeFromPush()
      if (endpoint) {
        await removePushSubscription(endpoint)
      }
      setSubscribed(false)
      setSupport(pushSupport())
      await refreshSettings()
      setMessage('Push notifications disabled on this device.')
    } catch (error) {
      setMessage(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const sendTest = async () => {
    setBusy(true)
    setMessage('')
    try {
      const result = await sendTestNotification()
      setMessage(
        result.push > 0 || result.email
          ? `Test sent to ${result.push} push device${result.push === 1 ? '' : 's'}${result.email ? ' and email' : ''}.`
          : 'No active notification channel was found. Enable push or email first.',
      )
    } catch (error) {
      setMessage(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const pushUnavailable = support === 'unsupported' || !settings.push_enabled
  const permissionBlocked = support === 'denied'
  const iosNeedsInstall =
    settings.push_enabled && support === 'unsupported' && isIos() && !isStandalone()

  return (
    <div className="notification-settings">
      <p className="muted">
        One daily digest at the hour below. Push is per device; email is per
        account and needs the server SMTP configuration.
      </p>

      <div className="notification-settings__row">
        <div>
          <strong>Push on this device</strong>
          <p className="field__hint">
            {pushUnavailable
              ? iosNeedsInstall
                ? 'On iPhone and iPad, Web Push needs the installed Home Screen app. Add OdoJournal to your Home Screen, then enable notifications there.'
                : settings.push_enabled
                  ? 'This browser does not support Web Push.'
                  : 'Push is not configured on this server.'
              : permissionBlocked
                ? 'Notifications are blocked in this browser. Allow them in the site settings, then try again.'
                : subscribed
                  ? `On (${settings.push_devices} device${settings.push_devices === 1 ? '' : 's'} registered).`
                  : 'Off. Enable to receive the digest on this device.'}
          </p>
        </div>
        {subscribed ? (
          <button
            type="button"
            className="button button--ghost"
            onClick={() => void disablePush()}
            disabled={busy}
          >
            Disable on this device
          </button>
        ) : (
          <button
            type="button"
            className="button button--primary"
            onClick={() => void enablePush()}
            disabled={busy || pushUnavailable || permissionBlocked}
          >
            Enable notifications
          </button>
        )}
      </div>

      <div className="field-grid">
        <label className="field">
          <span>Digest hour</span>
          <select
            value={value.digest_hour}
            onChange={(event) =>
              change('digest_hour', Number(event.target.value))
            }
          >
            {HOURS.map((hour) => (
              <option key={hour} value={hour}>
                {hourLabel(hour)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Time zone</span>
          <input
            value={value.timezone}
            onChange={(event) => change('timezone', event.target.value)}
            spellCheck={false}
          />
        </label>
      </div>
      <button
        type="button"
        className="button button--ghost button--sm"
        onClick={() => change('timezone', browserTimeZone())}
        disabled={busy}
      >
        Use this device’s time zone
      </button>

      <label className="radio">
        <input
          type="checkbox"
          checked={value.notify_due}
          onChange={(event) => change('notify_due', event.target.checked)}
        />
        Due and overdue service reminders
      </label>
      <label className="radio">
        <input
          type="checkbox"
          checked={value.notify_weekly}
          onChange={(event) => change('notify_weekly', event.target.checked)}
        />
        Weekly summary on Mondays
      </label>
      <label className="radio">
        <input
          type="checkbox"
          checked={value.email_notifications}
          disabled={!settings.email_enabled}
          onChange={(event) =>
            change('email_notifications', event.target.checked)
          }
        />
        Email me the digest
        {settings.email_enabled ? null : ' (SMTP is not configured)'}
      </label>

      <div className="header-actions">
        <button
          type="button"
          className="button button--primary"
          onClick={() => void saveSettings()}
          disabled={busy || !dirty}
        >
          Save notification settings
        </button>
        <button
          type="button"
          className="button button--ghost"
          onClick={() => void sendTest()}
          disabled={busy}
        >
          Send test notification
        </button>
      </div>
      {message ? (
        <p className="muted" role="status">
          {message}
        </p>
      ) : null}
    </div>
  )
}

/** Local workspaces get foreground alerts; server push and email stay account-only. */
function LocalNotificationSettings() {
  const [permission, setPermission] = useState<LocalAlertPermission>(() =>
    localAlertPermission(),
  )
  const [enabled, setEnabled] = useState(() => localAlertPreferenceOn())
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const active = enabled && permission === 'granted'

  const enable = async () => {
    setBusy(true)
    setMessage('')
    try {
      const next = await enableLocalAlerts()
      setPermission(next)
      setEnabled(localAlertPreferenceOn())
      if (next === 'granted') {
        setMessage(
          'Device alerts enabled. They appear when you open or resume OdoJournal.',
        )
      } else if (next === 'denied') {
        setMessage(
          'Notifications are blocked in this browser. Allow them in the site settings, then try again.',
        )
      } else if (next === 'unsupported') {
        setMessage('This browser does not support device notifications.')
      }
    } finally {
      setBusy(false)
    }
  }

  const disable = () => {
    disableLocalAlerts()
    setEnabled(false)
    setMessage('Device alerts turned off.')
  }

  return (
    <div className="notification-settings">
      <p className="muted">
        OdoJournal shows a banner when you open or resume the app with an
        overdue or due-soon service reminder. Device alerts are local to this
        device and only appear while the app is open; they do not run while
        OdoJournal is closed. Push and email digests still need an account.
      </p>
      <div className="notification-settings__row">
        <div>
          <strong>Device alerts</strong>
          <p className="field__hint">
            {permission === 'unsupported'
              ? 'This browser does not support device notifications. The in-app reminder alert still appears.'
              : permission === 'denied'
                ? 'Notifications are blocked in this browser. Allow them in the site settings, then try again.'
                : active
                  ? 'On. The in-app alert stays on, and a notification appears when you open or resume the app.'
                  : 'Off. The in-app reminder alert still appears when a service is overdue or due soon.'}
          </p>
        </div>
        {active ? (
          <button
            type="button"
            className="button button--ghost"
            onClick={disable}
            disabled={busy}
          >
            Turn off device alerts
          </button>
        ) : permission === 'default' || permission === 'granted' ? (
          <button
            type="button"
            className="button button--primary"
            onClick={() => void enable()}
            disabled={busy}
          >
            {busy ? 'Enabling…' : 'Enable device alerts'}
          </button>
        ) : null}
      </div>
      {message ? (
        <p className="muted" role="status">
          {message}
        </p>
      ) : null}
      <p className="field__hint">
        This workspace stays on this device only; these alerts never contact
        the server.
      </p>
    </div>
  )
}
