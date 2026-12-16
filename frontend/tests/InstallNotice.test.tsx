import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

import { InstallNotice } from '../src/components/InstallNotice'
import { clearWorkspaceMode, saveWorkspaceMode } from '../src/local/workspace'
import {
  INSTALL_NOTICE_SNOOZE_KEY,
  INSTALL_NOTICE_SNOOZE_MS,
  loadInstallNoticeSnooze,
  snoozeInstallNotice,
} from '../src/pwa/install-notice'

const originalUserAgent = navigator.userAgent
const originalTouchPoints = navigator.maxTouchPoints

function makeIos(standalone = false): void {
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

function renderNotice() {
  return render(
    <MemoryRouter>
      <InstallNotice />
    </MemoryRouter>,
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  clearWorkspaceMode()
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

describe('iOS install notice', () => {
  it('warns before dismissing and snoozes for seven days', async () => {
    saveWorkspaceMode('local')
    makeIos()
    vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
    renderNotice()

    expect(screen.getByText(/Keep your log on this iPhone/)).toBeInTheDocument()
    expect(screen.getByText(/own empty storage/i)).toBeInTheDocument()
    const steps = screen.getByRole('list')
    expect(within(steps).getAllByRole('listitem')).toHaveLength(3)
    expect(steps).toHaveTextContent(/Share/)
    expect(steps).toHaveTextContent(/Add to Home Screen/)
    expect(steps).toHaveTextContent(/open OdoJournal from your Home Screen/)
    fireEvent.click(screen.getByRole('button', { name: 'Remind me later' }))

    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent(/Safari can clear website data/i)
    expect(dialog).toHaveTextContent(/Home Screen/i)
    expect(dialog).toHaveTextContent(/return in 7 days/i)

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    )
    expect(screen.getByText(/Keep your log on this iPhone/)).toBeInTheDocument()
    expect(loadInstallNoticeSnooze()).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Remind me later' }))
    fireEvent.click(
      screen.getByRole('button', { name: 'Dismiss for 7 days' }),
    )

    expect(
      screen.queryByText(/Keep your log on this iPhone/),
    ).not.toBeInTheDocument()
    expect(loadInstallNoticeSnooze()).toBe(1_000_000 + INSTALL_NOTICE_SNOOZE_MS)
    expect(localStorage.getItem(INSTALL_NOTICE_SNOOZE_KEY)).toBe(
      String(1_000_000 + INSTALL_NOTICE_SNOOZE_MS),
    )
  })

  it('stays hidden during an active snooze and returns once it expires', () => {
    saveWorkspaceMode('local')
    makeIos()
    vi.spyOn(Date, 'now').mockReturnValue(2_000_000)
    localStorage.setItem(
      INSTALL_NOTICE_SNOOZE_KEY,
      String(snoozeInstallNotice(2_000_000)),
    )

    const first = renderNotice()
    expect(
      screen.queryByText(/Keep your log on this iPhone/),
    ).not.toBeInTheDocument()
    first.unmount()

    vi.spyOn(Date, 'now').mockReturnValue(
      2_000_000 + INSTALL_NOTICE_SNOOZE_MS + 1,
    )
    renderNotice()
    expect(
      screen.getByText(/Keep your log on this iPhone/),
    ).toBeInTheDocument()
  })

  it('stays hidden when already installed as a standalone app', () => {
    saveWorkspaceMode('local')
    makeIos(true)
    renderNotice()

    expect(
      screen.queryByText(/Keep your log on this iPhone/),
    ).not.toBeInTheDocument()
    expect(screen.queryByText(/own empty storage/i)).not.toBeInTheDocument()
  })
})
