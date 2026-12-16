import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

import { isLocalWorkspace } from '../local/workspace'
import { usePwaInstall } from '../pwa/install'
import {
  INSTALL_NOTICE_SNOOZE_MS,
  activeInstallNoticeSnooze,
  snoozeInstallNotice,
} from '../pwa/install-notice'
import { ConfirmDialog } from './ConfirmDialog'
import { IosInstallGuide } from './IosInstallGuide'

const SNOOZE_DAYS = Math.round(
  INSTALL_NOTICE_SNOOZE_MS / (24 * 60 * 60 * 1000),
)

/**
 * Local-only data in a normal iOS Safari tab is ephemeral: Safari can remove
 * website data after seven days without interaction. The installed app is the
 * durable mode, so prompt for it whenever that risk applies, with a warned
 * dismiss-for-later option.
 */
export function InstallNotice() {
  const { installed, ios } = usePwaInstall()
  const [snoozedUntil, setSnoozedUntil] = useState<number | null>(
    activeInstallNoticeSnooze,
  )
  const [confirming, setConfirming] = useState(false)

  useEffect(() => {
    if (snoozedUntil === null) {
      return
    }
    const delay = snoozedUntil - Date.now()
    const timer = window.setTimeout(
      () => setSnoozedUntil(null),
      Math.max(0, Math.min(delay, 2_147_483_647)),
    )
    return () => window.clearTimeout(timer)
  }, [snoozedUntil])

  if (!isLocalWorkspace() || !ios || installed || snoozedUntil !== null) {
    return null
  }

  const dismissForLater = () => {
    setSnoozedUntil(snoozeInstallNotice())
    setConfirming(false)
  }

  return (
    <>
      <div className="install-notice" role="status">
        <div className="install-notice__copy">
          <p>
            <strong>Keep your log on this iPhone.</strong> Safari can clear
            website data after seven days without use. Add OdoJournal to your
            Home Screen to use the durable app:
          </p>
          <IosInstallGuide compact />
          <p className="install-notice__backup">
            Or export a backup from <Link to="/settings">Settings</Link>.
          </p>
        </div>
        <button
          type="button"
          className="install-notice__later"
          onClick={() => setConfirming(true)}
        >
          Remind me later
        </button>
      </div>

      <ConfirmDialog
        open={confirming}
        title="Dismiss this reminder?"
        message={`Safari can clear website data after seven days without use, which would erase a log stored only in this browser. Adding OdoJournal to your Home Screen (Share → Add to Home Screen) opens a separate app with its own empty storage, so export an OdoJournal archive from Settings before installing if you have records. This reminder will return in ${SNOOZE_DAYS} days.`}
        confirmLabel={`Dismiss for ${SNOOZE_DAYS} days`}
        onConfirm={dismissForLater}
        onCancel={() => setConfirming(false)}
      />
    </>
  )
}
