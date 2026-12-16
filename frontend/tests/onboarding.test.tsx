import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import {
  createMemoryRouter,
  createRoutesFromElements,
  MemoryRouter,
  Route,
  RouterProvider,
  Routes,
} from 'react-router-dom'

import { CurrencyProvider } from '../src/CurrencyProvider'
import * as repo from '../src/data/repository'
import { deleteAllLocalDatabases } from '../src/local/db'
import { clearWorkspaceMode, saveWorkspaceMode } from '../src/local/workspace'
import { OnboardingPage } from '../src/onboarding/OnboardingPage'
import {
  ONBOARDING_STORAGE_KEY,
  completeOnboarding,
} from '../src/onboarding/state'
import { resetStoragePersistenceForTests } from '../src/pwa/storage'
import { WALKTHROUGH_STORAGE_KEY } from '../src/walkthrough/state'
import { appRoutes } from '../src/routes'
import { UnitsProvider } from '../src/UnitsProvider'
import { TestQueryProvider } from './test-utils'

type StorageManagerLike = {
  persisted?: () => Promise<boolean>
  persist?: () => Promise<boolean>
}

const originalUserAgent = navigator.userAgent
const originalTouchPoints = navigator.maxTouchPoints

function setStorage(value: StorageManagerLike | undefined): void {
  Object.defineProperty(navigator, 'storage', {
    configurable: true,
    value,
  })
}

function setIosTab(standalone = false): void {
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
  })
  Object.defineProperty(navigator, 'maxTouchPoints', {
    configurable: true,
    value: 5,
  })
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockReturnValue({
      matches: standalone,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  )
}

function renderOnboarding(path = '/welcome') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/welcome" element={<OnboardingPage />} />
        <Route path="/vehicles/new" element={<div>Vehicle form</div>} />
        <Route path="/settings" element={<div>Settings screen</div>} />
        <Route path="/" element={<div>Home screen</div>} />
      </Routes>
    </MemoryRouter>,
  )
}

function renderApp() {
  const router = createMemoryRouter(createRoutesFromElements(appRoutes), {
    initialEntries: ['/'],
  })
  render(
    <TestQueryProvider>
      <CurrencyProvider>
        <UnitsProvider>
          <RouterProvider router={router} />
        </UnitsProvider>
      </CurrencyProvider>
    </TestQueryProvider>,
  )
  return router
}

beforeEach(async () => {
  localStorage.clear()
  clearWorkspaceMode()
  await deleteAllLocalDatabases()
  resetStoragePersistenceForTests()
})

afterEach(async () => {
  cleanup()
  resetStoragePersistenceForTests()
  localStorage.clear()
  clearWorkspaceMode()
  setStorage(undefined)
  vi.unstubAllGlobals()
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    value: originalUserAgent,
  })
  Object.defineProperty(navigator, 'maxTouchPoints', {
    configurable: true,
    value: originalTouchPoints,
  })
  await deleteAllLocalDatabases()
})

describe('first-run onboarding', () => {
  it('walks the guide and hands off to the first vehicle form', async () => {
    renderOnboarding()

    expect(
      screen.getByRole('heading', { name: 'Your garage, in one place' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Fuel & mileage')).toBeInTheDocument()
    expect(screen.getByText('Maintenance & reminders')).toBeInTheDocument()
    expect(screen.getByText('Stats & charts')).toBeInTheDocument()
    expect(screen.getByText('Receipts & records')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(
      screen.getByRole('heading', { name: 'See what it adds up to' }),
    ).toBeInTheDocument()
    expect(screen.getByText('Sample data')).toBeInTheDocument()
    expect(screen.getByText('Daily driver')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(
      screen.getByRole('heading', { name: 'Works on this device' }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(
      screen.getByRole('heading', { name: 'Protect your data' }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(
      screen.getByRole('heading', { name: 'Add your first vehicle' }),
    ).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole('button', { name: 'Add my first vehicle' }),
    )

    expect(await screen.findByText('Vehicle form')).toBeInTheDocument()
    expect(localStorage.getItem(ONBOARDING_STORAGE_KEY)).toBe('done')
    expect(localStorage.getItem(WALKTHROUGH_STORAGE_KEY)).toBe('pending')
  })

  it('marks the tour complete when skipped', async () => {
    renderOnboarding()

    fireEvent.click(screen.getByRole('button', { name: 'Skip' }))

    expect(await screen.findByText('Home screen')).toBeInTheDocument()
    expect(localStorage.getItem(ONBOARDING_STORAGE_KEY)).toBe('done')
    expect(localStorage.getItem(WALKTHROUGH_STORAGE_KEY)).toBe('done')
  })

  it('sends a brand-new workspace to the tour', async () => {
    renderApp()

    expect(
      await screen.findByRole('heading', {
        name: 'Your garage, in one place',
      }),
    ).toBeInTheDocument()
  })

  it('skips the tour when local data already exists', async () => {
    saveWorkspaceMode('local')
    await repo.createVehicle({
      name: 'Existing car',
      make: 'Honda',
      model: 'Civic',
      year: 2020,
      license_plate: null,
      starting_odometer_km: 1000,
      notes: null,
    })

    renderApp()

    await waitFor(() =>
      expect(localStorage.getItem(ONBOARDING_STORAGE_KEY)).toBe('done'),
    )
    expect(
      screen.queryByRole('heading', { name: 'Your garage, in one place' }),
    ).not.toBeInTheDocument()
  })

  it('replays from Settings and returns there', async () => {
    completeOnboarding()
    renderOnboarding('/welcome?replay=1')

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(
      screen.getByRole('heading', { name: "That's the tour" }),
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Done' }))

    expect(await screen.findByText('Settings screen')).toBeInTheDocument()
    expect(localStorage.getItem(WALKTHROUGH_STORAGE_KEY)).toBeNull()
  })

  it('requests storage protection from the guide', async () => {
    const persist = vi.fn().mockResolvedValue(true)
    setStorage({ persisted: async () => false, persist })
    renderOnboarding()

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))

    fireEvent.click(await screen.findByRole('button', { name: 'Fix' }))

    await waitFor(() => expect(persist).toHaveBeenCalledTimes(1))
    expect(
      await screen.findByText(/Storage protection is on/i),
    ).toBeInTheDocument()
  })

  it('guides iOS Safari users to the Home Screen on the storage step', async () => {
    setIosTab()
    setStorage(undefined)
    renderOnboarding()

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))

    expect(
      screen.getByRole('heading', { name: 'Protect your data' }),
    ).toBeInTheDocument()
    await screen.findByText(
      /does not offer persistent storage to browser tabs/i,
    )
    expect(
      screen.queryByRole('button', { name: 'Fix' }),
    ).not.toBeInTheDocument()
    expect(
      screen.getByText(/own empty storage/i),
    ).toBeInTheDocument()
    const steps = screen.getByRole('list')
    expect(within(steps).getAllByRole('listitem')).toHaveLength(3)
    expect(steps).toHaveTextContent(/Add to Home Screen/)
  })

  it('hides the install guide when already running as the installed app', async () => {
    setIosTab(true)
    setStorage({ persisted: async () => true })
    renderOnboarding()

    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))

    expect(
      screen.getByRole('heading', { name: 'Protect your data' }),
    ).toBeInTheDocument()
    expect(
      await screen.findByText(/Storage protection is on/i),
    ).toBeInTheDocument()
    expect(
      screen.queryByText(/own empty storage/i),
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })
})
