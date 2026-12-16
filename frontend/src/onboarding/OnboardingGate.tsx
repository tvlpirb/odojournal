import { useEffect, useState } from 'react'
import { Outlet, useNavigate } from 'react-router-dom'

import { errorMessage } from '../api/client'
import { LoadingState } from '../components/PageState'
import { hasLocalData } from '../data/repository'
import { completeOnboarding, hasCompletedOnboarding } from './state'

/**
 * Sends a brand-new workspace to the guided tour before mounting the app
 * shell. Existing local data counts as onboarding-complete so upgrades and
 * imported workspaces do not see the first-run tour.
 */
export function OnboardingGate() {
  const navigate = useNavigate()
  const [ready, setReady] = useState(() => hasCompletedOnboarding())
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (ready) {
      return
    }
    let cancelled = false
    void hasLocalData()
      .then((hasData) => {
        if (cancelled) {
          return
        }
        if (hasData) {
          completeOnboarding()
          setReady(true)
        } else {
          navigate('/welcome', { replace: true })
        }
      })
      .catch((loadError: unknown) => {
        if (!cancelled) {
          setError(errorMessage(loadError))
        }
      })
    return () => {
      cancelled = true
    }
  }, [attempt, navigate, ready])

  if (!ready && error) {
    return (
      <div className="auth-screen">
        <div className="workspace-choice__card">
          <p className="auth-screen__brand">OdoJournal</p>
          <h1>Couldn’t open on-device storage</h1>
          <p className="muted" role="alert">
            {error}
          </p>
          <button
            type="button"
            className="button button--primary"
            onClick={() => {
              setError('')
              setAttempt((value) => value + 1)
            }}
          >
            Try again
          </button>
        </div>
      </div>
    )
  }

  if (!ready) {
    return (
      <div className="auth-screen">
        <LoadingState label="Getting things ready…" />
      </div>
    )
  }

  return <Outlet />
}
