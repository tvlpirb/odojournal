import { todayISO } from '../dates'
import {
  readLocalFillUps,
  readLocalMaintenance,
  readLocalReminders,
  readLocalVehicles,
} from '../data/repository'
import { maintenanceTypeLabel } from '../maintenance-types'
import {
  buildReminderRows,
  countReminders,
  rankReminderRows,
  type ReminderFleetEntry,
} from '../reminder-view'
import { requestNotificationPermission } from './permissions'

export const LOCAL_ALERT_PREFERENCE_KEY = 'odojournal.localReminderAlerts'

const DISMISSED_KEY = 'odojournal.localReminderAlertDismissed'
const NOTIFIED_KEY = 'odojournal.localReminderAlertNotified'

export type LocalAlertPermission = NotificationPermission | 'unsupported'

export type LocalUrgentStatus = 'overdue' | 'due_soon'

export type LocalUrgentReminder = {
  key: string
  serviceType: string
  serviceLabel: string
  vehicleId: string
  vehicleName: string
  status: LocalUrgentStatus
  daysRemaining: number | null
  kmRemaining: number | null
}

export type LocalReminderAlertState = {
  signature: string
  count: number
  overdue: number
  dueSoon: number
  summary: string
  reminders: LocalUrgentReminder[]
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, value)
    }
  } catch {
    // A blocked storage API only limits deduplication for this session.
  }
}

/** Browser notification permission for local foreground alerts. */
export function localAlertPermission(): LocalAlertPermission {
  if (
    typeof window === 'undefined' ||
    typeof Notification === 'undefined'
  ) {
    return 'unsupported'
  }
  return Notification.permission
}

export function localAlertPreferenceOn(): boolean {
  return readStorage(LOCAL_ALERT_PREFERENCE_KEY) === 'on'
}

export function localAlertsActive(): boolean {
  return (
    localAlertPreferenceOn() && localAlertPermission() === 'granted'
  )
}

/** Request notification permission from a user action and remember the choice. */
export async function enableLocalAlerts(): Promise<LocalAlertPermission> {
  const permission = await requestNotificationPermission()
  if (permission === 'granted') {
    writeStorage(LOCAL_ALERT_PREFERENCE_KEY, 'on')
  } else if (permission === 'denied') {
    writeStorage(LOCAL_ALERT_PREFERENCE_KEY, 'off')
  }
  return permission
}

export function disableLocalAlerts(): void {
  writeStorage(LOCAL_ALERT_PREFERENCE_KEY, 'off')
}

function alertSignature(
  today: string,
  reminders: LocalUrgentReminder[],
): string {
  return [
    today,
    ...reminders.map((reminder) => `${reminder.key}:${reminder.status}`),
  ].join('|')
}

/**
 * Read active local vehicles and return overdue/due-soon reminders, ranked by
 * urgency. Returns null when nothing urgent is configured.
 */
export async function collectUrgentLocalReminders(
  today: string = todayISO(),
): Promise<LocalReminderAlertState | null> {
  const vehicles = await readLocalVehicles('active')
  if (vehicles.length === 0) {
    return null
  }
  const entries: ReminderFleetEntry[] = await Promise.all(
    vehicles.map(async (vehicle) => ({
      vehicle,
      fillUps: await readLocalFillUps(vehicle.id),
      maintenance: await readLocalMaintenance(vehicle.id),
      reminders: await readLocalReminders(vehicle.id),
    })),
  )
  const rows = buildReminderRows(entries, today)
  const urgentRows = rankReminderRows(
    rows.filter(
      (entry) =>
        entry.row.status === 'overdue' || entry.row.status === 'due_soon',
    ),
  )
  if (urgentRows.length === 0) {
    return null
  }
  const counts = countReminders(urgentRows)
  const reminders: LocalUrgentReminder[] = urgentRows.map((entry) => ({
    key: `${entry.vehicle.id}:${entry.row.reminder?.id ?? entry.row.serviceType}`,
    serviceType: entry.row.serviceType,
    serviceLabel: maintenanceTypeLabel(entry.row.serviceType),
    vehicleId: entry.vehicle.id,
    vehicleName: entry.vehicle.name,
    status: entry.row.status === 'overdue' ? 'overdue' : 'due_soon',
    daysRemaining: entry.row.due?.daysRemaining ?? null,
    kmRemaining: entry.row.due?.kmRemaining ?? null,
  }))
  const summary = [
    counts.overdue > 0 ? `${counts.overdue} overdue` : null,
    counts.dueSoon > 0 ? `${counts.dueSoon} due soon` : null,
  ]
    .filter(Boolean)
    .join(' · ')

  return {
    signature: alertSignature(today, reminders),
    count: reminders.length,
    overdue: counts.overdue,
    dueSoon: counts.dueSoon,
    summary,
    reminders,
  }
}

export function localAlertDismissed(signature: string): boolean {
  return readStorage(DISMISSED_KEY) === signature
}

export function dismissLocalAlert(signature: string): void {
  writeStorage(DISMISSED_KEY, signature)
}

type LocalNotificationOptions = NotificationOptions & {
  data?: { url: string }
}

const SERVICE_WORKER_READY_TIMEOUT_MS = 1500

function waitForServiceWorker(): Promise<ServiceWorkerRegistration | undefined> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return Promise.resolve(undefined)
  }
  const container = navigator.serviceWorker
  return (async () => {
    const existing = await container.getRegistration?.()
    if (existing) {
      return existing
    }
    if (!container.ready || typeof window === 'undefined') {
      return undefined
    }
    return await new Promise<ServiceWorkerRegistration | undefined>((resolve) => {
      let settled = false
      let timer: number | undefined
      const finish = (registration?: ServiceWorkerRegistration) => {
        if (settled) {
          return
        }
        settled = true
        if (timer !== undefined) {
          window.clearTimeout(timer)
        }
        resolve(registration)
      }
      timer = window.setTimeout(
        () => finish(),
        SERVICE_WORKER_READY_TIMEOUT_MS,
      )
      container.ready.then(
        (registration) => finish(registration),
        () => finish(),
      )
    })
  })()
}

async function showBrowserNotification(
  title: string,
  options: LocalNotificationOptions,
): Promise<void> {
  const registration = await waitForServiceWorker()
  if (registration) {
    await registration.showNotification(title, options)
    return
  }
  if (typeof Notification === 'undefined') {
    throw new Error('Notifications are unavailable.')
  }
  const notification = new Notification(title, options)
  const target = options.data?.url ?? '/'
  notification.onclick = () => {
    window.focus()
    window.location.assign(target)
    notification.close()
  }
}

let showingNotification = false

/**
 * Show one device notification per reminder signature per day when the user
 * has opted in. Failures are silent so reminder alerts never break the app.
 */
export async function maybeShowLocalReminderNotification(
  alert: LocalReminderAlertState,
): Promise<boolean> {
  if (!localAlertsActive() || showingNotification) {
    return false
  }
  if (readStorage(NOTIFIED_KEY) === alert.signature) {
    return false
  }
  const first = alert.reminders[0]
  const body = first
    ? `${alert.summary}. Next: ${first.serviceLabel} · ${first.vehicleName}.`
    : alert.summary
  const title =
    alert.overdue > 0
      ? 'OdoJournal: service reminder overdue'
      : 'OdoJournal: service reminder due soon'
  showingNotification = true
  try {
    await showBrowserNotification(title, {
      body,
      icon: '/icons/pwa-192x192.png',
      badge: '/icons/pwa-192x192.png',
      tag: 'odojournal-local-reminders',
      data: { url: '/service' },
    })
    writeStorage(NOTIFIED_KEY, alert.signature)
    return true
  } catch {
    return false
  } finally {
    showingNotification = false
  }
}
