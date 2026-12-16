import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

import { SettingsPage } from '../src/pages/SettingsPage'
import {
  isIos,
  isStandalone,
} from '../src/pwa/install'
import {
  refreshStoragePersistence,
  requestPersistentStorage,
  resetStoragePersistenceForTests,
} from '../src/pwa/storage'
import { clearWorkspaceMode, saveWorkspaceMode } from '../src/local/workspace'

const originalUserAgent = navigator.userAgent
const originalTouchPoints = navigator.maxTouchPoints

function setUserAgent(value: string): void {
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    value,
  })
}

function setTouchPoints(value: number): void {
  Object.defineProperty(navigator, 'maxTouchPoints', {
    configurable: true,
    value,
  })
}

type StorageManagerLike = {
  persisted?: () => Promise<boolean>
  persist?: () => Promise<boolean>
}

function setStorage(value: StorageManagerLike | undefined): void {
  Object.defineProperty(navigator, 'storage', {
    configurable: true,
    value,
  })
}

function stubStandalone(matches: boolean): void {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockReturnValue({
      matches,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  )
}

beforeEach(() => {
  resetStoragePersistenceForTests()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  resetStoragePersistenceForTests()
  clearWorkspaceMode()
  localStorage.clear()
  setUserAgent(originalUserAgent)
  setTouchPoints(originalTouchPoints)
  setStorage(undefined)
})

describe('iOS install detection', () => {
  it('detects iPhone, iPadOS, and desktop user agents', () => {
    setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')
    setTouchPoints(5)
    expect(isIos()).toBe(true)

    setUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')
    setTouchPoints(5)
    expect(isIos()).toBe(true)

    setUserAgent('Mozilla/5.0 (X11; Linux x86_64)')
    setTouchPoints(0)
    expect(isIos()).toBe(false)
  })

  it('reads standalone mode from the display-mode media query', () => {
    stubStandalone(true)
    expect(isStandalone()).toBe(true)
    stubStandalone(false)
    expect(isStandalone()).toBe(false)
  })
})

describe('storage persistence request', () => {
  it('reports granted when the origin is already persistent', async () => {
    setStorage({ persisted: async () => true })
    await expect(refreshStoragePersistence()).resolves.toBe('granted')
  })

  it('requests persistence after engagement and reports the result', async () => {
    const persist = vi.fn().mockResolvedValue(false)
    setStorage({ persisted: async () => false, persist })

    await expect(refreshStoragePersistence()).resolves.toBe('not-granted')
    await expect(requestPersistentStorage()).resolves.toBe('not-granted')
    expect(persist).toHaveBeenCalledTimes(1)
  })

  it('reports unsupported when the browser has no storage manager', async () => {
    setStorage(undefined)
    await expect(refreshStoragePersistence()).resolves.toBe('unsupported')
    await expect(requestPersistentStorage()).resolves.toBe('unsupported')
  })
})

describe('Settings local storage warning', () => {
  it('guides iOS Safari users to add the app to the Home Screen', async () => {
    saveWorkspaceMode('local')
    setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')
    setTouchPoints(5)
    stubStandalone(false)
    const persist = vi.fn().mockResolvedValue(true)
    setStorage({ persisted: async () => false, persist })

    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    )

    expect(
      screen.getByRole('group', { name: 'Workspace' }),
    ).toHaveTextContent(/using this device/i)
    const records = screen.getByRole('group', { name: 'Records & storage' })
    expect(await within(records).findByText(/seven days/i)).toBeInTheDocument()
    expect(
      await within(records).findByText(/own empty storage/i),
    ).toBeInTheDocument()
    expect(
      within(records).queryByRole('button', { name: 'Fix' }),
    ).not.toBeInTheDocument()
    const steps = within(records).getByRole('list')
    expect(within(steps).getAllByRole('listitem')).toHaveLength(3)
    expect(steps).toHaveTextContent(/Add to Home Screen/)
    expect(persist).not.toHaveBeenCalled()
  })

  it('shows the install steps in Settings install help on iOS', () => {
    saveWorkspaceMode('local')
    setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')
    setTouchPoints(5)
    stubStandalone(false)

    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    )

    fireEvent.click(screen.getByRole('button', { name: 'About' }))
    const install = screen.getByRole('group', { name: 'Install app' })
    expect(install).toHaveTextContent(/Home Screen/)
    const steps = within(install).getByRole('list')
    expect(within(steps).getAllByRole('listitem')).toHaveLength(3)
    expect(steps).toHaveTextContent(/Add to Home Screen/)
  })

  it('keeps Fix in the installed iOS app when persistence is denied', async () => {
    saveWorkspaceMode('local')
    setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')
    setTouchPoints(5)
    stubStandalone(true)
    const persist = vi.fn().mockResolvedValue(true)
    setStorage({ persisted: async () => false, persist })

    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Fix' }))
    await waitFor(() => expect(persist).toHaveBeenCalledTimes(1))
    expect(
      await screen.findByText(/Storage protection is on/i),
    ).toBeInTheDocument()
  })

  it('explains when the browser denies persistent storage', async () => {
    saveWorkspaceMode('local')
    const persist = vi.fn().mockResolvedValue(false)
    setStorage({ persisted: async () => false, persist })

    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Fix' }))

    await waitFor(() => expect(persist).toHaveBeenCalledTimes(1))
    expect(
      await screen.findByText(/did not grant persistent storage/i),
    ).toBeInTheDocument()
  })

  it('does not show the Safari warning in the installed app', async () => {
    saveWorkspaceMode('local')
    setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)')
    setTouchPoints(5)
    stubStandalone(true)
    setStorage({ persisted: async () => true })

    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    )

    expect(screen.getByText(/standalone app/i)).toBeInTheDocument()
    expect(screen.queryByText(/seven days/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/own empty storage/i)).not.toBeInTheDocument()
    expect(
      screen.queryByText(/Add to Home Screen/i),
    ).not.toBeInTheDocument()
  })
})
