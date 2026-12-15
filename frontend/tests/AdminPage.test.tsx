import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

import type {
  AdminAnalytics,
  AdminInvite,
  AdminUser,
} from '../src/api/admin'
import { AdminPage } from '../src/pages/AdminPage'

const MIB = 1024 * 1024

const adminUser: AdminUser = {
  id: 'admin-1',
  email: 'admin@example.com',
  display_name: 'Admin Person',
  created_at: '2026-01-01T00:00:00Z',
  last_sync_at: '2026-02-01T12:30:00Z',
  access_version: 2,
  vehicle_count: 1,
  attachment_count: 0,
  attachment_usage_bytes: 0,
  attachment_quota_bytes: 50 * MIB,
  is_admin: true,
}

const memberUser: AdminUser = {
  id: 'member-1',
  email: 'member@example.com',
  display_name: null,
  created_at: '2026-01-02T00:00:00Z',
  last_sync_at: null,
  access_version: 1,
  vehicle_count: 3,
  attachment_count: 2,
  attachment_usage_bytes: 5 * MIB,
  attachment_quota_bytes: 50 * MIB,
  is_admin: false,
}

type Call = { url: string; method: string; body?: string }

const adminAnalytics: AdminAnalytics = {
  range_days: 30,
  generated_at: '2026-12-15T12:00:00Z',
  totals: {
    opens: 42,
    active_seconds: 9000,
    active_users: 5,
    cars: 7,
    odometer_km: 123456.5,
  },
  daily: [
    {
      date: '2026-12-13',
      opens: 10,
      active_seconds: 3600,
      active_users: 2,
    },
    {
      date: '2026-12-14',
      opens: 32,
      active_seconds: 5400,
      active_users: 4,
    },
  ],
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const inviteCode = 'ABCD-EFGH-JKLM-NPQR'

function stubAdminApi(
  status = 200,
  detail = 'Administrator access required',
) {
  const calls: Call[] = []
  let registrationEnabled = true
  const invites: AdminInvite[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn((input: unknown, init?: RequestInit) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      calls.push({ url, method, body: init?.body as string | undefined })
      if (status !== 200) {
        return Promise.resolve(jsonResponse({ detail }, status))
      }
      if (url.includes('/api/v1/admin/analytics')) {
        return Promise.resolve(jsonResponse(adminAnalytics))
      }
      if (url.includes('/api/v1/admin/registration')) {
        if (method === 'PATCH') {
          const body = JSON.parse(String(init?.body)) as {
            registration_enabled: boolean
          }
          registrationEnabled = body.registration_enabled
          return Promise.resolve(
            jsonResponse({ registration_enabled: registrationEnabled }),
          )
        }
        return Promise.resolve(
          jsonResponse({
            registration_enabled: registrationEnabled,
            invites,
          }),
        )
      }
      if (url.includes('/api/v1/admin/invites')) {
        if (method === 'DELETE') {
          const id = url.split('/').pop()
          const invite = invites.find((entry) => entry.id === id)
          if (invite) {
            invite.status = 'revoked'
          }
          return Promise.resolve(new Response(null, { status: 204 }))
        }
        const invite: AdminInvite = {
          id: `invite-${invites.length + 1}`,
          code: inviteCode,
          status: 'active',
          created_at: '2026-02-02T10:00:00Z',
          created_by_email: 'admin@example.com',
          used_at: null,
          used_by_email: null,
        }
        invites.unshift(invite)
        return Promise.resolve(jsonResponse(invite, 201))
      }
      if (url.includes('/api/v1/admin/users/') && method === 'PATCH') {
        const body = JSON.parse(String(init?.body)) as {
          attachment_quota_bytes: number
        }
        return Promise.resolve(
          jsonResponse({
            ...memberUser,
            attachment_quota_bytes: body.attachment_quota_bytes,
          }),
        )
      }
      return Promise.resolve(
        jsonResponse({ items: [adminUser, memberUser] }),
      )
    }),
  )
  return calls
}

function renderAdminPage() {
  return render(
    <MemoryRouter initialEntries={['/admin']}>
      <AdminPage />
    </MemoryRouter>,
  )
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'clipboard')
})

describe('AdminPage', () => {
  it('lists accounts with sync activity, usage, and quota', async () => {
    stubAdminApi()
    renderAdminPage()

    expect(await screen.findByText('admin@example.com')).toBeInTheDocument()
    expect(screen.getByText('member@example.com')).toBeInTheDocument()
    expect(screen.getByText('Admin Person · Administrator')).toBeInTheDocument()
    expect(screen.getByText('No display name')).toBeInTheDocument()
    expect(screen.getByText('3 vehicles')).toBeInTheDocument()
    expect(
      screen.getByText(/2 attachments · 5\.0 MB \(10% of quota\)/),
    ).toBeInTheDocument()
    expect(screen.getByText(/Last sync: Never/)).toBeInTheDocument()
    expect(
      screen.getByLabelText('Attachment quota for member@example.com in MB'),
    ).toHaveValue(50)
    expect(screen.getByLabelText('Allow new sign-ups')).toBeChecked()
    expect(screen.getByText(/New sign-ins create an account/)).toBeInTheDocument()
  })

  it('shows product analytics totals and charts', async () => {
    stubAdminApi()
    renderAdminPage()

    const analyticsSection = await screen.findByRole('region', {
      name: 'Product analytics',
    })
    const cards = within(analyticsSection).getByRole('list', {
      name: 'Analytics totals',
    })
    expect(within(cards).getByText('42')).toBeInTheDocument()
    expect(within(cards).getByText('2.5 h')).toBeInTheDocument()
    expect(within(cards).getByText('5')).toBeInTheDocument()
    expect(within(cards).getByText('7')).toBeInTheDocument()
    expect(within(cards).getByText('123,456.5 km')).toBeInTheDocument()
    expect(within(cards).getByText('Active users (30d)')).toBeInTheDocument()
    expect(
      within(analyticsSection).getByText('Opens per day'),
    ).toBeInTheDocument()
    expect(
      within(analyticsSection).getByText('Active hours per day'),
    ).toBeInTheDocument()
    expect(
      within(analyticsSection).getByText('Active users per day'),
    ).toBeInTheDocument()
  })

  it('closes registration and reflects the new state', async () => {
    const calls = stubAdminApi()
    renderAdminPage()

    const toggle = await screen.findByLabelText('Allow new sign-ups')
    expect(toggle).toBeChecked()
    fireEvent.click(toggle)

    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.method === 'PATCH' &&
            call.url.includes('/api/v1/admin/registration'),
        ),
      ).toBe(true),
    )
    const patch = calls.find(
      (call) =>
        call.method === 'PATCH' &&
        call.url.includes('/api/v1/admin/registration'),
    )
    expect(JSON.parse(String(patch?.body))).toEqual({
      registration_enabled: false,
    })
    expect(
      await screen.findByText(/need a valid invite code/),
    ).toBeInTheDocument()
    expect(toggle).not.toBeChecked()
  })

  it('generates and revokes an invite code', async () => {
    stubAdminApi()
    renderAdminPage()

    fireEvent.click(
      await screen.findByRole('button', { name: 'Generate invite code' }),
    )
    expect(await screen.findByText(inviteCode)).toBeInTheDocument()
    expect(screen.getByText('Active')).toBeInTheDocument()

    const row = screen.getByText(inviteCode).closest('li')
    if (!row) {
      throw new Error('Invite code is not inside an invite row')
    }
    fireEvent.click(within(row).getByRole('button', { name: 'Revoke' }))

    expect(await screen.findByText('Revoked')).toBeInTheDocument()
    expect(
      within(row).queryByRole('button', { name: 'Revoke' }),
    ).not.toBeInTheDocument()
  })

  it('copies an active invite code', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    stubAdminApi()
    renderAdminPage()

    fireEvent.click(
      await screen.findByRole('button', { name: 'Generate invite code' }),
    )
    const code = await screen.findByText(inviteCode)
    const row = code.closest('li')
    if (!row) {
      throw new Error('Invite code is not inside an invite row')
    }
    fireEvent.click(within(row).getByRole('button', { name: 'Copy' }))

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(inviteCode))
    expect(
      within(row).getByRole('button', { name: 'Copied' }),
    ).toBeInTheDocument()
  })

  it('saves a quota in bytes and reflects the new percentage', async () => {
    const calls = stubAdminApi()
    renderAdminPage()

    await screen.findByText('member@example.com')
    const input = screen.getByLabelText(
      'Attachment quota for member@example.com in MB',
    )
    fireEvent.change(input, { target: { value: '25' } })
    const row = input.closest('li')
    if (!row) {
      throw new Error('Quota input is not inside an account row')
    }
    fireEvent.click(within(row).getByRole('button', { name: 'Save quota' }))

    await waitFor(() =>
      expect(calls.some((call) => call.method === 'PATCH')).toBe(true),
    )
    const patch = calls.find((call) => call.method === 'PATCH')
    expect(patch?.url).toContain('/api/v1/admin/users/member-1')
    expect(JSON.parse(String(patch?.body))).toEqual({
      attachment_quota_bytes: 25 * MIB,
    })
    expect(await screen.findByText(/20% of quota/)).toBeInTheDocument()
  })

  it('shows an access notice when the API forbids the request', async () => {
    stubAdminApi(403)
    renderAdminPage()

    expect(
      await screen.findByText('Administrator access required'),
    ).toBeInTheDocument()
    expect(screen.getByText(/ADMIN_EMAILS/)).toBeInTheDocument()
  })

  it('offers a retry when the list cannot be loaded', async () => {
    stubAdminApi(500, 'Server is unavailable')
    renderAdminPage()

    expect(await screen.findByText('Server is unavailable')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Try again' }),
    ).toBeInTheDocument()
  })
})
