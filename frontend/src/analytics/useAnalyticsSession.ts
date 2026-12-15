import { useEffect, useState } from 'react'

import {
  ANALYTICS_CHANGE_EVENT,
  isAnalyticsEnabled,
  startAnalyticsSession,
} from './analytics'

/**
 * Track opt-in-default product usage for the running app. Disabled in Vitest
 * so component tests do not emit background network traffic; the analytics
 * module itself is covered directly by its tests.
 */
export function useAnalyticsSession(): void {
  const [enabled, setEnabled] = useState(isAnalyticsEnabled)

  useEffect(() => {
    const onChange = () => setEnabled(isAnalyticsEnabled())
    window.addEventListener(ANALYTICS_CHANGE_EVENT, onChange)
    return () => window.removeEventListener(ANALYTICS_CHANGE_EVENT, onChange)
  }, [])

  useEffect(() => {
    if (!enabled || import.meta.env.MODE === 'test') {
      return
    }
    return startAnalyticsSession()
  }, [enabled])
}
