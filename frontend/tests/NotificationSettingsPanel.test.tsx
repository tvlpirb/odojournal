import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'

import { NotificationSettingsPanel } from '../src/components/NotificationSettingsPanel'
import { LOCAL_ALERT_PREFERENCE_KEY } from '../src/pwa/local-reminders'

const settings = {
  push_enabled: false,
  email_enabled: false,
  vapid_public_key: '',
  digest_hour: 8,
  timezone: 'UTC',
  notify_due: true,
  notify_weekly: true,
  email_notifications: false,
  push_devices: 0,
}

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

function stubFetch(overrides: Partial<typeof settings> = {}) {
  const values = { ...settings, ...overrides }
  const fetchMock = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('/notifications/settings')) {
      if (init?.method === 'PATCH') {
        return json({ ...values, notify_due: false })
      }
      return json(values)
    }
    if (url.includes('/notifications/test')) {
      return json({ push: 0, email: false })
    }
    return json({})
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const originalUserAgent = navigator.userAgent
const originalTouchPoints = navigator.maxTouchPoints

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    value: originalUserAgent,
  })
  Object.defineProperty(navigator, 'maxTouchPoints', {
    configurable: true,
    value: originalTouchPoints,
  })
})

function stubNotification(
  permission: NotificationPermission,
  requestResult: NotificationPermission = permission,
) {
  const requestPermission = vi.fn().mockResolvedValue(requestResult)
  class MockNotification {
    static permission = permission
    static requestPermission = requestPermission
  }
  vi.stubGlobal('Notification', MockNotification)
  return requestPermission
}

describe('NotificationSettingsPanel', () => {
  it('explains local foreground alerts without calling the API', () => {
    const fetchMock = stubFetch()
    render(<NotificationSettingsPanel local signedIn={false} active />)

    expect(
      screen.getByText(/shows a banner when you open or resume/i),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Push and email digests still need an account/i),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/does not support device notifications/i),
    ).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('enables and turns off local device alerts from a user action', async () => {
    const requestPermission = stubNotification('default', 'granted')
    render(<NotificationSettingsPanel local signedIn={false} active />)

    fireEvent.click(
      screen.getByRole('button', { name: 'Enable device alerts' }),
    )

    expect(await screen.findByText(/Device alerts enabled/i)).toBeInTheDocument()
    expect(requestPermission).toHaveBeenCalledTimes(1)
    expect(localStorage.getItem(LOCAL_ALERT_PREFERENCE_KEY)).toBe('on')
    const turnOff = screen.getByRole('button', {
      name: 'Turn off device alerts',
    })
    expect(turnOff).toBeInTheDocument()

    fireEvent.click(turnOff)
    expect(await screen.findByText(/Device alerts turned off/i)).toBeInTheDocument()
    expect(localStorage.getItem(LOCAL_ALERT_PREFERENCE_KEY)).toBe('off')
  })

  it('tells iOS Safari users to install before enabling push', async () => {
    Object.defineProperty(navigator, 'userAgent', {
      configurable: true,
      value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
    })
    Object.defineProperty(navigator, 'maxTouchPoints', {
      configurable: true,
      value: 5,
    })
    stubFetch({ push_enabled: true })
    render(<NotificationSettingsPanel local={false} signedIn active />)

    await screen.findByText('Push on this device')
    expect(
      screen.getByText(/installed Home Screen app/i),
    ).toBeInTheDocument()
  })

  it('explains when local device notifications are blocked', () => {
    stubNotification('denied')
    render(<NotificationSettingsPanel local signedIn={false} active />)

    expect(screen.getByText(/Notifications are blocked/i)).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Enable device alerts' }),
    ).not.toBeInTheDocument()
  })

  it('loads preferences and saves the due-reminder switch', async () => {
    const fetchMock = stubFetch()
    render(<NotificationSettingsPanel local={false} signedIn active />)

    expect(
      await screen.findByText('Push on this device'),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Push is not configured on this server.'),
    ).toBeInTheDocument()

    fireEvent.click(
      screen.getByLabelText('Due and overdue service reminders'),
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'Save notification settings' }),
    )

    await screen.findByText('Notification settings saved.')
    const patch = fetchMock.mock.calls.find(
      ([, init]) => (init as RequestInit | undefined)?.method === 'PATCH',
    )
    expect(patch).toBeDefined()
    expect(JSON.parse(String((patch?.[1] as RequestInit).body))).toMatchObject({
      notify_due: false,
    })
  })

  it('reports when the test action has no channel', async () => {
    stubFetch()
    render(<NotificationSettingsPanel local={false} signedIn active />)

    await screen.findByText('Push on this device')
    fireEvent.click(
      screen.getByRole('button', { name: 'Send test notification' }),
    )

    await screen.findByText(/No active notification channel/i)
  })
})
