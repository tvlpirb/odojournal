import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

import App from '../src/App'
import { deleteAllLocalDatabases } from '../src/local/db'
import { completeOnboarding, ONBOARDING_STORAGE_KEY } from '../src/onboarding/state'
import { WORKSPACE_STORAGE_KEY } from '../src/local/workspace'

beforeEach(async () => {
  localStorage.clear()
  await deleteAllLocalDatabases()
  completeOnboarding()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('first launch workspace choice', () => {
  it('offers a local workspace and explains that sign-in is unavailable without Clerk', () => {
    render(<App />)

    expect(
      screen.getByRole('heading', { name: 'Where should your log live?' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Use on this device' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Sign in to sync' }),
    ).toBeDisabled()
    expect(
      screen.getByText(/stored in this browser only/i),
    ).toBeInTheDocument()
  })

  it('remembers the local choice and never calls the API', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Use on this device' }))

    expect(
      (await screen.findAllByText('No vehicles yet')).length,
    ).toBeGreaterThan(0)
    expect(localStorage.getItem(WORKSPACE_STORAGE_KEY)).toBe('local')
    expect(screen.getByTestId('connectivity')).toHaveTextContent('Local only')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('shows an actionable error when on-device storage is blocked', async () => {
    localStorage.setItem(WORKSPACE_STORAGE_KEY, 'local')
    localStorage.removeItem(ONBOARDING_STORAGE_KEY)
    vi.stubGlobal('indexedDB', undefined)

    render(<App />)

    expect(
      await screen.findByRole('heading', {
        name: 'Couldn’t open on-device storage',
      }),
    ).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(
      /Private browsing or blocked site data/i,
    )
    expect(
      screen.getByRole('button', { name: 'Try again' }),
    ).toBeInTheDocument()
  })

  it('does not ask again when a choice is already saved', async () => {
    localStorage.setItem(WORKSPACE_STORAGE_KEY, 'local')
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    render(<App />)

    expect(
      (await screen.findAllByText('No vehicles yet')).length,
    ).toBeGreaterThan(0)
    expect(
      screen.queryByText('Where should your log live?'),
    ).not.toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
