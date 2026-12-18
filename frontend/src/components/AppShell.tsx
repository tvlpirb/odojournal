import { useEffect, useLayoutEffect, useRef } from 'react'
import type { CSSProperties } from 'react'
import { Link, Outlet, useLocation, useNavigate, useNavigationType } from 'react-router-dom'

import { HomePage } from '../pages/HomePage'
import { VehiclesPage } from '../pages/VehiclesPage'
import { DataPrefetch } from '../offline/prefetch'
import { AttachmentSync } from './AttachmentSync'
import { InstallNotice } from './InstallNotice'
import { LocalBackupAlert } from './LocalBackupAlert'
import { LocalReminderAlert } from './LocalReminderAlert'
import { LocalWriteSync } from './LocalWriteSync'
import { SettingsIcon } from './SettingsIcon'
import { SyncStatus } from './SyncStatus'
import { Walkthrough } from './Walkthrough'
import {
  directionFromState,
  isTabRoot,
  isTransientPath,
  loadTabPaths,
  navigationDirection,
  rememberTabPath,
  tabDef,
  tabKeyFromPath,
  TABS,
} from '../navigation'

/**
 * Responsive app frame: left rail on desktop, bottom tabs on mobile.
 *
 * Each tab remembers the deepest route the user reached so switching away and
 * back restores their place; tapping the active tab resets it to its root.
 * The Home and Vehicles roots stay mounted (hidden when inactive) so their
 * scroll and state survive, and tab switches use the View Transitions API.
 */
export function AppShell() {
  const location = useLocation()
  const navigate = useNavigate()
  const navigationType = useNavigationType()
  const activeKey = tabKeyFromPath(location.pathname)
  const scrollRef = useRef<HTMLElement | null>(null)
  const scrollPositions = useRef<Map<string, number>>(new Map())
  const currentPathRef = useRef(location.pathname)
  const prevPathRef = useRef(location.pathname)
  const prevStateRef = useRef<unknown>(location.state)
  const prevFullPathRef = useRef<string | null>(null)

  const atHome = location.pathname === '/'
  const atVehiclesRoot = location.pathname === '/vehicles'

  // Tell the View Transition which way to move (forward, back, or across
  // tabs) before the new screen is captured, and restore scroll for returns.
  useLayoutEffect(() => {
    const prevPath = prevPathRef.current
    const direction =
      directionFromState(location.state) ??
      navigationDirection(prevPath, location.pathname, navigationType)

    if (document.documentElement.dataset.nav !== direction) {
      document.documentElement.dataset.nav = direction
    }

    // Attribute scroll events from our own scrollTo to the incoming screen.
    currentPathRef.current = location.pathname

    const sameTab = tabKeyFromPath(prevPath) === tabKeyFromPath(location.pathname)
    const samePath = prevPath === location.pathname
    // Forms are transient: entering one always starts at the top, even if an
    // earlier visit left a saved scroll offset for the same URL.
    const restore =
      !isTransientPath(location.pathname) &&
      (direction === 'back' || !sameTab || samePath)
    const scrollTarget = (location.state as { scrollTo?: unknown } | null)
      ?.scrollTo
    const element = scrollRef.current
    if (element) {
      element.scrollTop = restore
        ? (scrollPositions.current.get(location.pathname) ?? 0)
        : 0
    }

    if (typeof scrollTarget === 'string' && scrollTarget) {
      let frame = 0
      let cancelled = false
      let attempts = 0
      const scrollToTarget = () => {
        if (cancelled) {
          return
        }
        const target = document.getElementById(scrollTarget)
        if (target) {
          target.scrollIntoView({ block: 'start' })
          return
        }
        // The target may appear only once its data resolves.
        if (attempts < 30) {
          attempts += 1
          frame = requestAnimationFrame(scrollToTarget)
        }
      }
      scrollToTarget()
      return () => {
        cancelled = true
        if (frame) {
          cancelAnimationFrame(frame)
        }
      }
    }
  }, [location.pathname, location.state, navigationType])

  // Remember each tab's current route so a later tap returns to the same level.
  useEffect(() => {
    rememberTabPath(location.pathname)
  }, [location.pathname])

  // Back from any tab root returns Home instead of walking back through the
  // tabs the user visited. Tab switches already replace each other above
  // Home; this also covers histories built before that rule and deep detours
  // that left an older root underneath.
  useEffect(() => {
    const prevPath = prevPathRef.current
    const newPath = location.pathname
    const prevKey = tabKeyFromPath(prevPath)
    const newKey = tabKeyFromPath(newPath)
    const fullPath = `${newPath}${location.search}${location.hash}`
    const previousFullPath = prevFullPathRef.current
    prevFullPathRef.current = fullPath

    // A duplicate history entry should not make Back appear to do nothing.
    // Skip consecutive entries with the same path, query, and hash.
    if (
      previousFullPath !== null &&
      navigationType === 'POP' &&
      previousFullPath === fullPath
    ) {
      prevPathRef.current = newPath
      prevStateRef.current = location.state
      window.setTimeout(() => navigate(-1), 0)
      return
    }

    if (
      navigationType === 'POP' &&
      isTabRoot(prevPath) &&
      isTabRoot(newPath) &&
      newPath !== '/' &&
      prevKey !== null &&
      newKey !== null &&
      prevKey !== newKey
    ) {
      prevPathRef.current = '/'
      prevStateRef.current = null
      navigate('/', { replace: true })
      return
    }

    // A back gesture that crosses into another tab from a deep screen should
    // first return to the tab's root; only a back from a root may leave the
    // tab. Only intercept when the deep screen was reached by tapping its
    // tab. Opened from a link elsewhere (e.g. a Home chart), back should
    // follow history to where the user actually came from.
    const cameFromTabTap =
      (prevStateRef.current as { tabEntry?: boolean } | null)?.tabEntry === true

    if (
      navigationType === 'POP' &&
      cameFromTabTap &&
      prevKey !== null &&
      newKey !== null &&
      prevKey !== newKey &&
      !isTabRoot(prevPath)
    ) {
      navigate(tabDef(prevKey).root, { replace: true })
    }

    prevPathRef.current = newPath
    prevStateRef.current = location.state
  }, [
    location.key,
    location.pathname,
    location.search,
    location.hash,
    location.state,
    navigationType,
    navigate,
  ])

  // The browser's own history scroll restoration runs separately from ours
  // and makes the restored position visibly jump; take full control.
  useEffect(() => {
    if (!('scrollRestoration' in history)) {
      return
    }
    const previous = history.scrollRestoration
    history.scrollRestoration = 'manual'
    return () => {
      history.scrollRestoration = previous
    }
  }, [])

  // Global search shortcuts: Cmd/Ctrl+K anywhere, or / outside a text field.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) {
        return
      }
      const target = event.target
      const typing =
        target instanceof Element &&
        target.closest(
          'input, textarea, select, [contenteditable="true"]',
        ) !== null
      const commandK =
        event.key.toLowerCase() === 'k' && (event.metaKey || event.ctrlKey)
      const slash =
        event.key === '/' &&
        !typing &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey
      if (!commandK && !slash) {
        return
      }
      event.preventDefault()
      navigate('/search', { viewTransition: true })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [navigate])

  // Remember the scroll position of every screen so back and tab returns can
  // resume exactly where the user left off.
  useEffect(() => {
    const element = scrollRef.current
    if (!element) {
      return
    }
    const onScroll = () => {
      scrollPositions.current.set(currentPathRef.current, element.scrollTop)
    }
    element.addEventListener('scroll', onScroll, { passive: true })
    return () => element.removeEventListener('scroll', onScroll)
  }, [])

  // Settings is the sixth, narrower utility item; it still gets an indicator.
  const activeIndex = TABS.findIndex((tab) => tab.key === activeKey)
  const tabPaths = loadTabPaths()
  const navItems = TABS.map((tab) => {
    const active = tab.key === activeKey
    const target = active ? tab.root : (tabPaths[tab.key] ?? tab.root)
    return {
      ...tab,
      active,
      target,
      // Home stays as the base history entry: leaving it pushes, while any
      // other tab switch replaces the current screen so roots do not pile up
      // and back from a root always lands on Home.
      replace: active || !atHome,
      // Mark a tab tap that lands on a remembered deep screen so back can
      // first return to that tab's root.
      state: !active && target !== tab.root ? { tabEntry: true } : undefined,
    }
  })

  return (
    <div className="shell">
      <SyncStatus />
      <div className="app-notices">
        <InstallNotice />
        <LocalReminderAlert />
        <LocalBackupAlert />
      </div>
      <DataPrefetch />
      <AttachmentSync />
      <LocalWriteSync />
      <aside className="rail">
        <Link className="brand" to="/" viewTransition>
          <span className="brand__mark" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M4 17a8 8 0 1 1 16 0" />
              <path d="M12 17l4.5-5.5" />
              <circle cx="12" cy="17" r="1.6" fill="currentColor" stroke="none" />
            </svg>
          </span>
          <span>OdoJournal</span>
        </Link>
        <nav className="rail__nav" aria-label="Primary">
          {navItems.map((item) => (
            <Link
              key={item.key}
              to={item.target}
              replace={item.replace}
              state={item.state}
              viewTransition
              aria-current={item.active ? 'page' : undefined}
              className={`nav-link${item.active ? ' nav-link--active' : ''}`}
            >
              {item.label}
            </Link>
          ))}
        </nav>
      </aside>
      <div className="shell__main">
        <main className="shell__content" ref={scrollRef}>
          <div className="tab-panel" hidden={!atHome}>
            <HomePage active={atHome} />
          </div>
          <div className="tab-panel" hidden={!atVehiclesRoot}>
            <VehiclesPage />
          </div>
          {atHome || atVehiclesRoot ? null : <Outlet />}
        </main>
        <nav className="tabbar" aria-label="Primary">
          {activeIndex >= 0 ? (
            <span
              className={`tabbar__indicator${
                TABS[activeIndex]?.key === 'settings'
                  ? ' tabbar__indicator--utility'
                  : ''
              }`}
              style={{ '--tab-index': activeIndex } as CSSProperties}
              aria-hidden="true"
            />
          ) : null}
          {navItems.map((item) => (
            <Link
              key={item.key}
              to={item.target}
              replace={item.replace}
              state={item.state}
              viewTransition
              aria-current={item.active ? 'page' : undefined}
              aria-label={item.key === 'settings' ? 'Settings' : undefined}
              title={item.key === 'settings' ? 'Settings' : undefined}
              className={`tabbar__link${
                item.key === 'settings' ? ' tabbar__link--icon' : ''
              }${item.active ? ' tabbar__link--active' : ''}`}
            >
              {item.key === 'settings' ? <SettingsIcon /> : item.label}
            </Link>
          ))}
        </nav>
      </div>
      <Walkthrough />
    </div>
  )
}
