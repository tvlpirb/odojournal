import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'

import { errorMessage } from '../api/client'
import { exportBackup } from '../attachments/backup'
import {
  BACKUP_UPDATED_EVENT,
  activeBackupAlertSnooze,
  backupStatusCopy,
  readBackupConfidence,
  snoozeBackupAlert,
  type BackupConfidence,
} from '../data/backup-status'
import { isLocalWorkspace } from '../local/workspace'

/**
 * A local-only nudge when records have never been backed up or the last full
 * archive export is stale. Settings shows the detailed backup confidence.
 */
export function LocalBackupAlert() {
  const local = isLocalWorkspace()
  const location = useLocation()
  const hiddenOnSettings = location.pathname === '/settings'
  const [confidence, setConfidence] = useState<BackupConfidence | null>(null)
  const [snoozedUntil, setSnoozedUntil] = useState<number | null>(
    activeBackupAlertSnooze,
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  // oxlint-disable react/set-state-in-effect
  useEffect(() => {
    if (!snoozedUntil) {
      return
    }
    const delay = snoozedUntil - Date.now()
    const timer = window.setTimeout(
      () => setSnoozedUntil(null),
      Math.max(0, Math.min(delay, 2_147_483_647)),
    )
    return () => window.clearTimeout(timer)
  }, [snoozedUntil])

  useEffect(() => {
    if (!local) {
      return
    }
    let cancelled = false
    let sequence = 0
    const refresh = async () => {
      const run = ++sequence
      try {
        const next = await readBackupConfidence()
        if (!cancelled && run === sequence) {
          setConfidence(next)
        }
      } catch {
        if (!cancelled) {
          setConfidence(null)
        }
      }
    }
    void refresh()
    const whenVisible = () => {
      if (document.visibilityState === 'visible') {
        void refresh()
      }
    }
    const onFocus = () => void refresh()
    const onWrite = () => void refresh()
    document.addEventListener('visibilitychange', whenVisible)
    window.addEventListener('focus', onFocus)
    window.addEventListener('odojournal:local-write', onWrite)
    window.addEventListener(BACKUP_UPDATED_EVENT, onWrite)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', whenVisible)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('odojournal:local-write', onWrite)
      window.removeEventListener(BACKUP_UPDATED_EVENT, onWrite)
    }
  }, [local])
  // oxlint-enable react/set-state-in-effect

  if (
    !local ||
    hiddenOnSettings ||
    snoozedUntil !== null ||
    !confidence ||
    !confidence.nudge
  ) {
    return null
  }

  const copy = backupStatusCopy(confidence)

  const runBackup = async () => {
    setBusy(true)
    setError('')
    try {
      await exportBackup()
      setConfidence(await readBackupConfidence())
    } catch (backupError) {
      if ((backupError as { name?: string } | null)?.name !== 'AbortError') {
        setError(errorMessage(backupError))
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="local-backup-alert" role="status">
      <div className="local-backup-alert__copy">
        <p>
          <strong>{copy.headline}</strong> {copy.detail}
        </p>
        {error ? (
          <p className="field__error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
      <div className="local-backup-alert__actions">
        <button
          type="button"
          className="button button--primary button--sm"
          onClick={() => void runBackup()}
          disabled={busy}
        >
          {busy ? 'Preparing archive…' : 'Back up now'}
        </button>
        <button
          type="button"
          className="button button--ghost button--sm"
          onClick={() => setSnoozedUntil(snoozeBackupAlert())}
          disabled={busy}
        >
          Not now
        </button>
      </div>
    </div>
  )
}
