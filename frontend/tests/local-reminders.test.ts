import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import * as repo from '../src/data/repository'
import { todayISO } from '../src/dates'
import { deleteAllLocalDatabases } from '../src/local/db'
import { clearWorkspaceMode, saveWorkspaceMode } from '../src/local/workspace'
import {
  collectUrgentLocalReminders,
  disableLocalAlerts,
  dismissLocalAlert,
  enableLocalAlerts,
  LOCAL_ALERT_PREFERENCE_KEY,
  localAlertDismissed,
  localAlertPermission,
  localAlertPreferenceOn,
  localAlertsActive,
  maybeShowLocalReminderNotification,
  type LocalReminderAlertState,
} from '../src/pwa/local-reminders'
import { addDays } from '../src/reminders'

type CapturedNotification = {
  title: string
  options?: NotificationOptions & { data?: { url: string } }
}

let captured: CapturedNotification[] = []

class MockNotification {
  static permission: NotificationPermission = 'default'
  static requestPermission = vi.fn(async () => MockNotification.permission)
  title: string
  options?: NotificationOptions & { data?: { url: string } }
  onclick: (() => void) | null = null
  close = vi.fn()

  constructor(
    title: string,
    options?: NotificationOptions & { data?: { url: string } },
  ) {
    this.title = title
    this.options = options
    captured.push({ title, options })
  }
}

const vehicleInput = {
  name: 'Local car',
  make: 'Honda',
  model: 'Civic',
  year: 2020,
  license_plate: null,
  starting_odometer_km: 1000,
  notes: null,
}

async function seedDueReminders(): Promise<void> {
  const vehicle = await repo.createVehicle(vehicleInput)
  await repo.createReminder(vehicle.id, {
    service_type: 'oil_change',
    interval_days: null,
    interval_km: null,
    due_on: addDays(todayISO(), -2),
  })
  await repo.createReminder(vehicle.id, {
    service_type: 'tires',
    interval_days: null,
    interval_km: null,
    due_on: addDays(todayISO(), 5),
  })
  await repo.createReminder(vehicle.id, {
    service_type: 'inspection',
    interval_days: null,
    interval_km: null,
    due_on: addDays(todayISO(), 40),
  })
}

beforeEach(async () => {
  localStorage.clear()
  captured = []
  MockNotification.permission = 'default'
  MockNotification.requestPermission = vi.fn(
    async () => MockNotification.permission,
  )
  saveWorkspaceMode('local')
  await deleteAllLocalDatabases()
})

afterEach(async () => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'serviceWorker')
  clearWorkspaceMode()
  localStorage.clear()
  await deleteAllLocalDatabases()
})

describe('local reminder alerts', () => {
  it('collects overdue and due-soon reminders and ignores later work', async () => {
    await seedDueReminders()

    const state = await collectUrgentLocalReminders()

    expect(state).not.toBeNull()
    expect(state).toMatchObject({
      count: 2,
      overdue: 1,
      dueSoon: 1,
      summary: '1 overdue · 1 due soon',
    })
    expect(state?.signature).toContain(todayISO())
    expect(state?.reminders[0]).toMatchObject({
      serviceLabel: 'Oil change',
      vehicleName: 'Local car',
      status: 'overdue',
    })
    expect(state?.reminders[1]).toMatchObject({
      serviceLabel: 'Tires',
      status: 'due_soon',
    })
  })

  it('returns null when only upcoming reminders exist', async () => {
    const vehicle = await repo.createVehicle(vehicleInput)
    await repo.createReminder(vehicle.id, {
      service_type: 'inspection',
      interval_days: null,
      interval_km: null,
      due_on: addDays(todayISO(), 40),
    })

    await expect(collectUrgentLocalReminders()).resolves.toBeNull()
  })

  it('dismisses the exact reminder signature only', async () => {
    await seedDueReminders()
    const state = await collectUrgentLocalReminders()
    if (!state) {
      throw new Error('expected urgent reminders')
    }
    expect(localAlertDismissed(state.signature)).toBe(false)

    dismissLocalAlert(state.signature)

    expect(localAlertDismissed(state.signature)).toBe(true)
    expect(localAlertDismissed(`${state.signature}:other`)).toBe(false)
  })

  it('requests permission and remembers the device-alert preference', async () => {
    vi.stubGlobal('Notification', MockNotification)
    MockNotification.permission = 'default'
    MockNotification.requestPermission = vi.fn(async () => {
      MockNotification.permission = 'granted'
      return 'granted'
    })

    await expect(enableLocalAlerts()).resolves.toBe('granted')

    expect(MockNotification.requestPermission).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem(LOCAL_ALERT_PREFERENCE_KEY)).toBe('on')
    expect(localAlertPreferenceOn()).toBe(true)
    expect(localAlertPermission()).toBe('granted')
    expect(localAlertsActive()).toBe(true)

    disableLocalAlerts()
    expect(localAlertPreferenceOn()).toBe(false)
    expect(localAlertsActive()).toBe(false)
  })

  it('reports unsupported when the browser has no Notification API', async () => {
    expect(localAlertPermission()).toBe('unsupported')
    await expect(enableLocalAlerts()).resolves.toBe('unsupported')
    expect(localAlertPreferenceOn()).toBe(false)
  })

  it('shows one browser notification per signature then deduplicates', async () => {
    await seedDueReminders()
    const state = await collectUrgentLocalReminders()
    if (!state) {
      throw new Error('expected urgent reminders')
    }
    vi.stubGlobal('Notification', MockNotification)
    MockNotification.permission = 'granted'
    MockNotification.requestPermission = vi
      .fn()
      .mockResolvedValue('granted')
    await enableLocalAlerts()

    await expect(maybeShowLocalReminderNotification(state)).resolves.toBe(
      true,
    )
    expect(captured).toHaveLength(1)
    expect(captured[0]?.title).toMatch(/overdue/i)
    expect(captured[0]?.options?.body).toContain('1 overdue')
    expect(captured[0]?.options?.body).toContain('Oil change')
    expect(captured[0]?.options?.body).toContain('Local car')
    expect(captured[0]?.options?.tag).toBe('odojournal-local-reminders')
    expect(captured[0]?.options?.data).toEqual({ url: '/service' })

    await expect(maybeShowLocalReminderNotification(state)).resolves.toBe(
      false,
    )
    expect(captured).toHaveLength(1)

    await expect(
      maybeShowLocalReminderNotification({
        ...state,
        signature: `${state.signature}:next-day`,
      }),
    ).resolves.toBe(true)
    expect(captured).toHaveLength(2)
  })

  it('uses service worker notifications when a registration exists', async () => {
    vi.stubGlobal('Notification', MockNotification)
    MockNotification.permission = 'granted'
    MockNotification.requestPermission = vi
      .fn()
      .mockResolvedValue('granted')
    await enableLocalAlerts()
    const showNotification = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistration: vi.fn().mockResolvedValue({ showNotification }),
      },
    })
    const state: LocalReminderAlertState = {
      signature: 'worker-state',
      count: 1,
      overdue: 1,
      dueSoon: 0,
      summary: '1 overdue',
      reminders: [
        {
          key: 'v:r',
          serviceType: 'oil_change',
          serviceLabel: 'Oil change',
          vehicleId: 'v',
          vehicleName: 'Local car',
          status: 'overdue',
          daysRemaining: -1,
          kmRemaining: null,
        },
      ],
    }

    await expect(maybeShowLocalReminderNotification(state)).resolves.toBe(
      true,
    )

    expect(showNotification).toHaveBeenCalledWith(
      'OdoJournal: service reminder overdue',
      expect.objectContaining({
        tag: 'odojournal-local-reminders',
        data: { url: '/service' },
      }),
    )
    expect(captured).toHaveLength(0)
  })

  it('waits for the service worker before falling back to the constructor', async () => {
    vi.stubGlobal('Notification', MockNotification)
    MockNotification.permission = 'granted'
    MockNotification.requestPermission = vi
      .fn()
      .mockResolvedValue('granted')
    await enableLocalAlerts()
    const showNotification = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistration: vi.fn().mockResolvedValue(undefined),
        ready: Promise.resolve({ showNotification }),
      },
    })
    const state: LocalReminderAlertState = {
      signature: 'ready-state',
      count: 1,
      overdue: 0,
      dueSoon: 1,
      summary: '1 due soon',
      reminders: [
        {
          key: 'v:r2',
          serviceType: 'tires',
          serviceLabel: 'Tires',
          vehicleId: 'v',
          vehicleName: 'Local car',
          status: 'due_soon',
          daysRemaining: 3,
          kmRemaining: null,
        },
      ],
    }

    await expect(maybeShowLocalReminderNotification(state)).resolves.toBe(
      true,
    )

    expect(showNotification).toHaveBeenCalledWith(
      'OdoJournal: service reminder due soon',
      expect.objectContaining({ data: { url: '/service' } }),
    )
    expect(captured).toHaveLength(0)
  })
})
