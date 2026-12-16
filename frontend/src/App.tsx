import { ClerkProvider, SignIn, useAuth, useUser } from '@clerk/react'
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  createBrowserRouter,
  createRoutesFromElements,
  RouterProvider,
} from 'react-router-dom'

import './App.css'
import { identifyAnalyticsUser } from './analytics/analytics'
import { useAnalyticsSession } from './analytics/useAnalyticsSession'
import { AuthContextProvider } from './auth/AuthContextProvider'
import type { AppAccount } from './auth/auth-context'
import { loadCachedAccount, clearCachedAccount, saveCachedAccount } from './auth/cached-account'
import { setCurrentUserId } from './auth/session'
import { setAuthTokenGetter } from './auth/token'
import { CurrencyProvider } from './CurrencyProvider'
import { AccountAccessGate } from './components/AccountAccessGate'
import { LinkWorkspaceGate } from './components/LinkWorkspaceGate'
import { PushSubscriptionSync } from './components/PushSubscriptionSync'
import { SignOutDialog } from './components/SignOutDialog'
import { WorkspaceChoice } from './components/WorkspaceChoice'
import { hasLocalData } from './data/repository'
import {
  resetSyncEngine,
  startDefaultSyncEngine,
} from './data/sync-engine'
import {
  WORKSPACE_LINK_EVENT,
  cancelWorkspaceLink,
  isWorkspaceLinkPending,
  loadWorkspaceMode,
  saveWorkspaceMode,
  type WorkspaceMode,
} from './local/workspace'
import { retryPersistenceForExistingData } from './pwa/storage'
import {
  makeLocalPersistOptions,
  makePersistOptions,
  queryClient,
} from './query-client'
import { appRoutes } from './routes'
import { UnitsProvider } from './UnitsProvider'
import { applySignOutChoice, type SignOutChoice } from './workspace/sign-out'

const CLERK_PUBLISHABLE_KEY = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as
  | string
  | undefined

const router = createBrowserRouter(createRoutesFromElements(appRoutes))
const anonymousPersistOptions = makePersistOptions(null)
const localPersistOptions = makeLocalPersistOptions()

/**
 * The last account that rendered data in this tab. Kept outside the component
 * so a sign-out followed by a different sign-in still clears the previous
 * account's in-memory results.
 */
let lastSignedInUserId: string | null = null

function AppProviders({
  persistOptions,
  children,
}: {
  persistOptions: ReturnType<typeof makePersistOptions>
  children: ReactNode
}) {
  return (
    <PersistQueryClientProvider
      client={queryClient}
      persistOptions={persistOptions}
    >
      <CurrencyProvider>
        <UnitsProvider>{children}</UnitsProvider>
      </CurrencyProvider>
    </PersistQueryClientProvider>
  )
}

function SignInScreen() {
  return (
    <div className="auth-screen">
      <div className="auth-screen__brand">OdoJournal</div>
      <SignIn routing="hash" />
    </div>
  )
}

/**
 * The on-device workspace. Clerk is never initialised, no token getter is
 * registered, and every read/write goes through the local repository. The
 * only network-shaped work is the optional storage-persistence API, which is
 * not an API call.
 */
function LocalWorkspaceApp() {
  setCurrentUserId(null)
  setAuthTokenGetter(null)

  useEffect(() => {
    // Local mode never awaits the sync service; make sure a previous account
    // engine is stopped before this database is used.
    resetSyncEngine()
    let cancelled = false
    const primePersistence = async () => {
      try {
        const hasData = await hasLocalData()
        if (!cancelled) {
          await retryPersistenceForExistingData(hasData)
        }
      } catch {
        // The app shell surfaces storage failures with retry actions.
      }
    }
    void primePersistence()
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <AppProviders persistOptions={localPersistOptions}>
      <RouterProvider router={router} />
    </AppProviders>
  )
}

/** Account mode without Clerk configured (local development and tests). */
function AnonymousApp() {
  setCurrentUserId(null)
  setAuthTokenGetter(null)
  useEffect(() => {
    // Without an authenticated account the engine is a hard no-op.
    resetSyncEngine()
  }, [])
  return (
    <AppProviders persistOptions={anonymousPersistOptions}>
      <RouterProvider router={router} />
    </AppProviders>
  )
}

/**
 * The account workspace. Mounted only after AccountAccessGate confirms the
 * local account exists, so the sync engine never runs for an identity that
 * still needs an invite.
 */
function AccountWorkspace({
  userId,
  account,
  signOut,
}: {
  userId: string
  account: AppAccount | null
  signOut: () => void | Promise<void>
}) {
  const persistOptions = useMemo(() => makePersistOptions(userId), [userId])
  const [signOutOpen, setSignOutOpen] = useState(false)
  const [signOutBusy, setSignOutBusy] = useState(false)

  // Start the account sync engine after the access check. The engine hydrates
  // the local database and flips reads/writes to local-first after the first
  // complete pull.
  useEffect(() => {
    const engine = startDefaultSyncEngine(userId)
    return () => engine.stop()
  }, [userId])

  const chooseSignOut = async (choice: SignOutChoice) => {
    setSignOutBusy(true)
    try {
      await applySignOutChoice(choice, userId)
      await signOut()
    } finally {
      setSignOutBusy(false)
      setSignOutOpen(false)
    }
  }

  return (
    <AuthContextProvider
      value={{ signOut: () => setSignOutOpen(true), account }}
    >
      <AppProviders persistOptions={persistOptions}>
        <RouterProvider router={router} />
      </AppProviders>
      <PushSubscriptionSync />
      <SignOutDialog
        open={signOutOpen}
        busy={signOutBusy}
        onKeep={() => void chooseSignOut('keep')}
        onDelete={() => void chooseSignOut('delete')}
        onCancel={() => setSignOutOpen(false)}
      />
    </AuthContextProvider>
  )
}

function CachedAccountWorkspace({ account }: { account: AppAccount }) {
  setCurrentUserId(account.id)
  setAuthTokenGetter(null)
  const persistOptions = useMemo(
    () => makePersistOptions(account.id),
    [account.id],
  )

  useEffect(() => {
    resetSyncEngine()
  }, [])

  return (
    <AuthContextProvider value={{ signOut: null, account }}>
      <AppProviders persistOptions={persistOptions}>
        <RouterProvider router={router} />
      </AppProviders>
    </AuthContextProvider>
  )
}

function AuthenticatedApp() {
  const { isLoaded, isSignedIn, userId, getToken, signOut } = useAuth()
  const [cachedAccount] = useState(() => loadCachedAccount())
  const { user } = useUser()
  const account = useMemo<AppAccount | null>(() => {
    if (!user) {
      return null
    }
    return {
      id: user.id,
      name: user.fullName ?? user.firstName ?? user.username ?? null,
      email:
        user.primaryEmailAddress?.emailAddress ??
        user.emailAddresses[0]?.emailAddress ??
        null,
    }
  }, [user])

  useEffect(() => {
    if (account) {
      saveCachedAccount(account)
    }
  }, [account])

  useEffect(() => {
    if (isSignedIn && import.meta.env.MODE !== 'test') {
      identifyAnalyticsUser()
    }
  }, [isSignedIn])

  useEffect(() => {
    if (isLoaded && !isSignedIn) {
      clearCachedAccount()
    }
  }, [isLoaded, isSignedIn])

  // Set synchronously so child query functions name the right workspace
  // database and the access check can authenticate before child effects run.
  setCurrentUserId(userId ?? null)
  setAuthTokenGetter(getToken)

  const signOutAndClear = async () => {
    clearCachedAccount()
    await signOut()
  }

  useEffect(() => () => setAuthTokenGetter(null), [])

  // Clearing on a direct account switch prevents one account's in-memory
  // results from appearing under another. Sign-out is handled by the
  // keep/delete prompt instead, so `keep` is not wiped here.
  useEffect(() => {
    const current = userId ?? null
    if (current) {
      if (lastSignedInUserId && lastSignedInUserId !== current) {
        queryClient.clear()
      }
      lastSignedInUserId = current
    }
  }, [userId])

  useEffect(() => {
    const onUnauthorized = () => {
      resetSyncEngine()
      queryClient.clear()
      clearCachedAccount()
      void signOut()
    }
    window.addEventListener('odojournal:unauthorized', onUnauthorized)
    return () => window.removeEventListener('odojournal:unauthorized', onUnauthorized)
  }, [signOut])

  if (!isLoaded) {
    if (cachedAccount) {
      return <CachedAccountWorkspace account={cachedAccount} />
    }
    return (
      <div className="auth-screen">
        <div className="auth-screen__brand">OdoJournal</div>
        <p className="muted">
          {typeof navigator !== 'undefined' && !navigator.onLine
            ? 'You are offline. Sign in once while online to use the account workspace on this device.'
            : 'Loading…'}
        </p>
      </div>
    )
  }

  if (!isSignedIn || !userId) {
    return <SignInScreen />
  }

  return (
    <AccountAccessGate key={userId} userId={userId} onSignOut={signOutAndClear}>
      <AccountWorkspace
        userId={userId}
        account={account}
        signOut={signOutAndClear}
      />
    </AccountAccessGate>
  )
}

type AppProps = { clerkKey?: string }

function App({ clerkKey = CLERK_PUBLISHABLE_KEY }: AppProps = {}) {
  useAnalyticsSession()
  const [mode, setMode] = useState<WorkspaceMode | null>(() => loadWorkspaceMode())
  const [linkPending, setLinkPending] = useState(() => isWorkspaceLinkPending())

  useEffect(() => {
    const update = () => setLinkPending(isWorkspaceLinkPending())
    window.addEventListener(WORKSPACE_LINK_EVENT, update)
    return () => window.removeEventListener(WORKSPACE_LINK_EVENT, update)
  }, [])

  // A pending link only makes sense in local mode. Clear a stale flag if the
  // account workspace is already active.
  useEffect(() => {
    if (mode !== 'local' && isWorkspaceLinkPending()) {
      cancelWorkspaceLink()
    }
  }, [mode])

  const chooseMode = (next: WorkspaceMode) => {
    cancelWorkspaceLink()
    saveWorkspaceMode(next)
    setMode(next)
  }

  const cancelLink = () => {
    cancelWorkspaceLink()
    setLinkPending(false)
  }

  const linked = () => {
    saveWorkspaceMode('account')
    cancelWorkspaceLink()
    setLinkPending(false)
    setMode('account')
  }

  if (mode === 'local' && linkPending) {
    if (!clerkKey) {
      return (
        <div className="auth-screen">
          <div className="workspace-choice__card">
            <p className="auth-screen__brand">OdoJournal</p>
            <h1>Sign-in isn’t available</h1>
            <p className="muted">
              This build has no account configuration. Your local workspace is
              unchanged.
            </p>
            <button
              type="button"
              className="button button--primary"
              onClick={cancelLink}
            >
              Back to local workspace
            </button>
          </div>
        </div>
      )
    }
    return (
      <ClerkProvider publishableKey={clerkKey}>
        <LinkWorkspaceGate onCancel={cancelLink} onLinked={linked} />
      </ClerkProvider>
    )
  }

  if (mode === 'local') {
    return <LocalWorkspaceApp />
  }

  if (mode === null) {
    return (
      <WorkspaceChoice
        accountAvailable={Boolean(clerkKey)}
        onChoose={chooseMode}
      />
    )
  }

  if (!clerkKey) {
    // Authentication is not configured (local development without keys).
    // The API still enforces auth; this only skips the client-side gate.
    return <AnonymousApp />
  }

  return (
    <ClerkProvider publishableKey={clerkKey}>
      <AuthenticatedApp />
    </ClerkProvider>
  )
}

export default App
