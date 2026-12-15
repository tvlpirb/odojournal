/** iOS local-workspace install reminder snooze preference. */
export const INSTALL_NOTICE_SNOOZE_KEY =
  'odojournal.iosInstallNoticeSnoozedUntil'
export const INSTALL_NOTICE_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000

/** Return the snooze expiry timestamp, or null when not snoozed. */
export function loadInstallNoticeSnooze(): number | null {
  try {
    const raw = localStorage.getItem(INSTALL_NOTICE_SNOOZE_KEY)
    if (!raw) {
      return null
    }
    const value = Number(raw)
    return Number.isFinite(value) && value > 0 ? value : null
  } catch {
    return null
  }
}

/** Return the snooze expiry only while it is still in the future. */
export function activeInstallNoticeSnooze(
  now: number = Date.now(),
): number | null {
  const until = loadInstallNoticeSnooze()
  return until !== null && until > now ? until : null
}

/** Hide the reminder for seven days and return the expiry timestamp. */
export function snoozeInstallNotice(now: number = Date.now()): number {
  const until = now + INSTALL_NOTICE_SNOOZE_MS
  try {
    localStorage.setItem(INSTALL_NOTICE_SNOOZE_KEY, String(until))
  } catch {
    // A blocked storage API snoozes this session only.
  }
  return until
}
