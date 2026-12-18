import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('../src/data/reset', () => ({
  resetAllData: vi.fn(),
}))

vi.mock('../src/pwa/updates', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/pwa/updates')>()
  return {
    ...actual,
    checkForUpdates: vi.fn(),
    applyUpdate: vi.fn(),
    forceRefresh: vi.fn(),
  }
})

import { resetAllData } from '../src/data/reset'
import { checkForUpdates } from '../src/pwa/updates'

import {
  ANALYTICS_ENABLED_KEY,
  ANALYTICS_QUEUE_KEY,
} from '../src/analytics/analytics'
import { AuthContextProvider } from '../src/auth/AuthContextProvider'
import {
  WORKSPACE_LINK_KEY,
  WORKSPACE_STORAGE_KEY,
  saveWorkspaceMode,
} from '../src/local/workspace'
import * as repo from '../src/data/repository'
import { recordBackupExport } from '../src/data/backup-status'
import { SettingsPage } from '../src/pages/SettingsPage'

afterEach(() => {
  vi.mocked(checkForUpdates).mockReset()
  vi.mocked(resetAllData).mockReset()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  localStorage.clear()
  const root = document.documentElement
  delete root.dataset.theme
  delete root.dataset.density
})

function selectSection(name: 'Workspace' | 'Preferences' | 'Data' | 'About') {
  fireEvent.click(screen.getByRole('button', { name }))
}

describe('Settings sections', () => {
  it('shows one section group at a time', () => {
    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    )

    expect(screen.getByRole('group', { name: 'Workspace' })).toBeInTheDocument()
    expect(
      screen.queryByRole('group', { name: 'Theme' }),
    ).not.toBeInTheDocument()

    selectSection('Preferences')
    expect(screen.getByRole('group', { name: 'Theme' })).toBeInTheDocument()
    expect(
      screen.queryByRole('group', { name: 'Workspace' }),
    ).not.toBeInTheDocument()

    selectSection('Data')
    expect(
      screen.getByRole('group', { name: 'Danger zone' }),
    ).toBeInTheDocument()
  })
})

describe('Settings analytics opt-out', () => {
  it('is enabled by default and can be turned off, clearing queued data', () => {
    localStorage.setItem(
      ANALYTICS_QUEUE_KEY,
      JSON.stringify([
        {
          local_id: 'event-1',
          type: 'open',
          occurred_at: '2026-12-15T10:00:00.000Z',
          seconds: 0,
        },
      ]),
    )
    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    )

    selectSection('Preferences')
    const toggle = screen.getByLabelText('Share anonymous usage analytics')
    expect(toggle).toBeChecked()
    expect(localStorage.getItem(ANALYTICS_ENABLED_KEY)).toBeNull()

    fireEvent.click(toggle)
    expect(toggle).not.toBeChecked()
    expect(localStorage.getItem(ANALYTICS_ENABLED_KEY)).toBe('off')
    expect(localStorage.getItem(ANALYTICS_QUEUE_KEY)).toBeNull()

    fireEvent.click(toggle)
    expect(toggle).toBeChecked()
    expect(localStorage.getItem(ANALYTICS_ENABLED_KEY)).toBeNull()
  })
})

describe('Settings data transfer', () => {
  it('separates the full OdoJournal archive from Fuelio compatibility CSV', () => {
    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    )

    selectSection('Data')

    expect(
      screen.getByRole('button', { name: 'Export OdoJournal archive' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Import OdoJournal archive' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('group', { name: 'Fuelio compatibility' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Export Fuelio CSV' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Import Fuelio CSV' }),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/does not include maintenance, reminders, attachments/i),
    ).toBeInTheDocument()
  })
})

describe('Settings backup confidence', () => {
  it('shows local backup status and refreshes after a backup export', async () => {
    saveWorkspaceMode('local')
    await repo.createVehicle({
      name: 'Local car',
      make: 'Honda',
      model: 'Civic',
      year: 2020,
      license_plate: null,
      starting_odometer_km: 1000,
      notes: null,
    })
    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    )
    selectSection('Data')

    expect(await screen.findByText(/No backup yet/i)).toBeInTheDocument()
    expect(
      screen.getByText(/1 record stored only in this browser/i),
    ).toBeInTheDocument()

    await act(async () => {
      await recordBackupExport({
        filename: 'odojournal-archive.zip',
        bytes: 1024,
      })
    })

    expect(await screen.findByText(/Backed up today/i)).toBeInTheDocument()
    expect(
      screen.getByText(/Nothing changed since your last backup/i),
    ).toBeInTheDocument()
  })
})

describe('Settings install', () => {
  it('shows install guidance when the browser offers no prompt', () => {
    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    )

    selectSection('About')

    expect(screen.getByRole('group', { name: 'Install app' })).toBeInTheDocument()
    expect(screen.getByText(/Add to Home screen/i)).toBeInTheDocument()
  })

  it('reports when the app is already installed', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockReturnValue({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    )

    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    )
    selectSection('About')

    expect(screen.getByText(/standalone app/i)).toBeInTheDocument()
  })
})

describe('Settings sign out', () => {
  it('calls sign out when the button is pressed', () => {
    const signOut = vi.fn().mockResolvedValue(undefined)

    render(
      <AuthContextProvider value={{ signOut, account: null }}>
        <MemoryRouter>
          <SettingsPage />
        </MemoryRouter>
      </AuthContextProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
    expect(signOut).toHaveBeenCalledTimes(1)
  })

  it('hides sign out when authentication is not configured', () => {
    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    )

    expect(
      screen.queryByRole('button', { name: 'Sign out' }),
    ).not.toBeInTheDocument()
  })
})


describe('Settings onboarding', () => {
  it('offers a replay of the guided tour', () => {
    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    )

    selectSection('About')

    expect(screen.getByRole('link', { name: 'Replay tutorial' })).toHaveAttribute(
      'href',
      '/welcome?replay=1',
    )
  })
})

describe('Settings account', () => {
  it('shows the signed-in account name and email', () => {
    render(
      <AuthContextProvider
        value={{
          signOut: vi.fn(),
          account: {
            id: 'user-1',
            name: 'Talhah Peerbhai',
            email: 'talhah@example.com',
          },
        }}
      >
        <MemoryRouter>
          <SettingsPage />
        </MemoryRouter>
      </AuthContextProvider>,
    )

    expect(screen.getByText('Signed in as')).toBeInTheDocument()
    expect(screen.getByText('Talhah Peerbhai')).toBeInTheDocument()
    expect(screen.getByText('talhah@example.com')).toBeInTheDocument()
    expect(screen.getByText('Account ID: user-1')).toBeInTheDocument()
  })

  it('falls back to the email when the account has no name', () => {
    render(
      <AuthContextProvider
        value={{
          signOut: vi.fn(),
          account: { id: 'user-1', name: null, email: 'talhah@example.com' },
        }}
      >
        <MemoryRouter>
          <SettingsPage />
        </MemoryRouter>
      </AuthContextProvider>,
    )

    expect(screen.getByText('Signed in as')).toBeInTheDocument()
    expect(screen.getByText('talhah@example.com')).toBeInTheDocument()
  })

  it('does not show account details without a signed-in account', () => {
    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    )

    expect(screen.queryByText('Signed in as')).not.toBeInTheDocument()
  })
})

describe('Settings administration', () => {
  function stubAccount(isAdmin: boolean) {
    const fetchMock = vi.fn(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            id: 'user-1',
            email: 'talhah@example.com',
            display_name: 'Talhah Peerbhai',
            is_admin: isAdmin,
            attachment_quota_bytes: 50 * 1024 * 1024,
            last_sync_at: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    )
    vi.stubGlobal('fetch', fetchMock)
    return fetchMock
  }

  function renderAccountSettings() {
    return render(
      <AuthContextProvider
        value={{
          signOut: vi.fn(),
          account: {
            id: 'user-1',
            name: 'Talhah Peerbhai',
            email: 'talhah@example.com',
          },
        }}
      >
        <MemoryRouter>
          <SettingsPage />
        </MemoryRouter>
      </AuthContextProvider>,
    )
  }

  it('shows an administration link to admins', async () => {
    vi.stubEnv('VITE_CLERK_PUBLISHABLE_KEY', 'pk_test_settings')
    stubAccount(true)
    renderAccountSettings()

    const link = await screen.findByRole('link', { name: 'Administration' })
    expect(link).toHaveAttribute('href', '/admin')
  })

  it('hides the administration link from non-admins', async () => {
    vi.stubEnv('VITE_CLERK_PUBLISHABLE_KEY', 'pk_test_settings')
    const fetchMock = stubAccount(false)
    renderAccountSettings()

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(
      screen.queryByRole('link', { name: 'Administration' }),
    ).not.toBeInTheDocument()
  })
})

describe('Settings local workspace linking', () => {
  it('starts the link flow without changing the workspace mode', () => {
    localStorage.setItem(WORKSPACE_STORAGE_KEY, 'local')
    vi.stubEnv('VITE_CLERK_PUBLISHABLE_KEY', 'pk_test_settings')

    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Sign in to sync' }))

    expect(localStorage.getItem(WORKSPACE_LINK_KEY)).toBe('1')
    expect(localStorage.getItem(WORKSPACE_STORAGE_KEY)).toBe('local')
  })
})

describe('Settings about', () => {
  it('shows the application version', () => {
    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    )
    selectSection('About')

    expect(
      screen.getByText(`OdoJournal ${__APP_VERSION__} · build ${__BUILD_SHA__}`),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: 'claveranass' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: '5spokehubcap' }),
    ).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'CC BY 4.0' }).length).toBe(2)
  })

  it('reports when the running build is current', async () => {
    vi.mocked(checkForUpdates).mockResolvedValue({
      status: 'current',
      deployed: { version: '1.2.0', build: 'abc1234' },
    })
    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    )
    selectSection('About')

    fireEvent.click(screen.getByRole('button', { name: 'Check for updates' }))

    expect(
      await screen.findByText("You're running the latest build."),
    ).toBeInTheDocument()
    expect(
      screen.getByText('Latest available: 1.2.0 · abc1234'),
    ).toBeInTheDocument()
  })

  it('requires DELETE before clearing all data', async () => {
    vi.mocked(resetAllData).mockResolvedValue(undefined)
    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    )
    selectSection('Data')

    fireEvent.click(screen.getByRole('button', { name: 'Clear all data' }))
    const dialog = await screen.findByRole('dialog')
    const confirm = within(dialog).getByRole('button', {
      name: 'Clear all data',
    })
    expect(confirm).toBeDisabled()

    fireEvent.change(
      within(dialog).getByLabelText('Type DELETE to confirm'),
      { target: { value: 'delete' } },
    )
    expect(confirm).not.toBeDisabled()

    fireEvent.click(confirm)

    await waitFor(() => {
      expect(resetAllData).toHaveBeenCalledWith({ account: true })
    })
  })

  it('offers a reload when a newer build is served', async () => {
    vi.mocked(checkForUpdates).mockResolvedValue({
      status: 'available',
      deployed: { version: '1.2.1', build: 'def5678' },
    })
    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    )
    selectSection('About')

    fireEvent.click(screen.getByRole('button', { name: 'Check for updates' }))

    expect(
      await screen.findByText(/A new build is available/),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument()
  })
})

describe('Settings appearance', () => {
  it('applies every theme', () => {
    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    )
    selectSection('Preferences')

    const themes = [
      ['Cobalt', 'cobalt'],
      ['Jade', 'jade'],
      ['Night shift', 'carbon'],
      ['Graphite', 'graphite'],
    ] as const
    for (const [label, id] of themes) {
      fireEvent.click(screen.getByLabelText(new RegExp(label)))
      expect(document.documentElement.dataset.theme).toBe(id)
      expect(localStorage.getItem('odojournal.theme')).toBe(id)
    }

    fireEvent.click(screen.getByLabelText(/Workshop/))
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false)
    expect(localStorage.getItem('odojournal.theme')).toBe('default')
  })

  it('applies and remembers the density preference', () => {
    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    )
    selectSection('Preferences')

    fireEvent.click(screen.getByLabelText(/Comfortable/))
    expect(document.documentElement.dataset.density).toBe('comfortable')
    expect(localStorage.getItem('odojournal.density')).toBe('comfortable')

    fireEvent.click(screen.getByLabelText(/Compact/))
    expect(document.documentElement.dataset.density).toBe('compact')
    expect(localStorage.getItem('odojournal.density')).toBe('compact')
  })
})
