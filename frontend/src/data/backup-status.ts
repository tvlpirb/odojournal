import { openLocalDatabase } from '../local/db'
import { readSyncMeta, writeSyncMeta } from '../local/sync-meta'

export const BACKUP_META_KEY = 'backup_last_export'
export const BACKUP_UPDATED_EVENT = 'odojournal:backup-updated'
export const BACKUP_ALERT_SNOOZE_KEY = 'odojournal.backupAlertSnoozedUntil'
export const BACKUP_ALERT_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000
export const BACKUP_STALE_DAYS = 7
export const BACKUP_STALE_CHANGES = 10
export const BACKUP_NUDGE_MIN_RECORDS = 3

const DAY_MS = 24 * 60 * 60 * 1000

export type BackupRecord = {
  at: string
  bytes: number
  filename: string
}

export type BackupState = 'empty' | 'never' | 'current' | 'changed' | 'stale'

export type BackupConfidence = {
  lastBackup: BackupRecord | null
  totalRecords: number
  changedRecords: number
  daysSinceBackup: number | null
  state: BackupState
  nudge: boolean
}

type BackupRow = {
  deleted_at?: string | null
  created_at?: string
  updated_at?: string
}

function recordLabel(count: number): string {
  return `${count} record${count === 1 ? '' : 's'}`
}

function backupAgeLabel(at: string, now: number): string {
  const stamp = Date.parse(at)
  if (!Number.isFinite(stamp)) {
    return 'recently'
  }
  const days = Math.max(0, Math.floor((now - stamp) / DAY_MS))
  if (days === 0) {
    return 'today'
  }
  if (days === 1) {
    return '1 day ago'
  }
  return `${days} days ago`
}

/** Read backup metadata and compare it with the records currently stored. */
export async function readBackupConfidence(
  now: number = Date.now(),
): Promise<BackupConfidence> {
  const stored = await readSyncMeta<BackupRecord>(BACKUP_META_KEY)
  const lastBackup =
    stored && typeof stored.at === 'string' && typeof stored.bytes === 'number'
      ? stored
      : null
  const db = await openLocalDatabase()
  const [vehicles, fillUps, maintenance, reminders] = await Promise.all([
    db.getAll('vehicles'),
    db.getAll('fill_ups'),
    db.getAll('maintenance'),
    db.getAll('reminders'),
  ])
  const rows: BackupRow[] = [
    ...vehicles,
    ...fillUps,
    ...maintenance,
    ...reminders,
  ]
  const live = rows.filter((row) => !row.deleted_at)
  const totalRecords = live.length
  const lastStamp = lastBackup ? Date.parse(lastBackup.at) : Number.NaN
  const cutoff = Number.isFinite(lastStamp) ? lastStamp : Number.NaN
  const changedRecords =
    !lastBackup || !Number.isFinite(cutoff)
      ? totalRecords
      : live.filter((row) => {
          const stamp = Date.parse(row.updated_at ?? row.created_at ?? '')
          return Number.isFinite(stamp) && stamp > cutoff
        }).length
  const daysSinceBackup =
    lastBackup && Number.isFinite(lastStamp)
      ? Math.max(0, Math.floor((now - lastStamp) / DAY_MS))
      : null

  let state: BackupState
  if (totalRecords === 0) {
    state = 'empty'
  } else if (!lastBackup) {
    state = 'never'
  } else if (changedRecords === 0) {
    state = 'current'
  } else if (
    (daysSinceBackup ?? 0) >= BACKUP_STALE_DAYS ||
    changedRecords >= BACKUP_STALE_CHANGES
  ) {
    state = 'stale'
  } else {
    state = 'changed'
  }

  const nudge =
    state === 'stale' ||
    (state === 'never' && totalRecords >= BACKUP_NUDGE_MIN_RECORDS)

  return {
    lastBackup,
    totalRecords,
    changedRecords,
    daysSinceBackup,
    state,
    nudge,
  }
}

/** Record a completed full-workspace archive export. */
export async function recordBackupExport(input: {
  filename: string
  bytes: number
  at?: string
}): Promise<BackupRecord> {
  const record: BackupRecord = {
    at: input.at ?? new Date().toISOString(),
    bytes: input.bytes,
    filename: input.filename,
  }
  try {
    await writeSyncMeta(BACKUP_META_KEY, record)
  } catch {
    // A blocked meta write must not fail the archive export itself.
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(BACKUP_UPDATED_EVENT))
  }
  return record
}

/** User-facing headline and detail for backup confidence status. */
export function backupStatusCopy(
  confidence: BackupConfidence,
  now: number = Date.now(),
): { headline: string; detail: string } {
  const age = confidence.lastBackup
    ? backupAgeLabel(confidence.lastBackup.at, now)
    : 'recently'
  switch (confidence.state) {
    case 'empty':
      return {
        headline: 'No records to back up yet.',
        detail: 'Add a vehicle or log a record, then export an archive.',
      }
    case 'never':
      return {
        headline: 'No backup yet.',
        detail: `${recordLabel(confidence.totalRecords)} stored only in this browser. Export an archive to keep a copy outside this browser.`,
      }
    case 'current':
      return {
        headline: `Backed up ${age}.`,
        detail: `${recordLabel(confidence.totalRecords)}. Nothing changed since your last backup.`,
      }
    case 'changed':
      return {
        headline: `Last backup ${age}.`,
        detail: `${recordLabel(confidence.changedRecords)} changed since then. Export a fresh archive to include ${confidence.changedRecords === 1 ? 'it' : 'them'}.`,
      }
    case 'stale':
      return {
        headline: 'Time for a fresh backup.',
        detail: `Last backup ${age}; ${recordLabel(confidence.changedRecords)} changed since then. ${recordLabel(confidence.totalRecords)} stored only in this browser.`,
      }
  }
}

function readSnooze(): number | null {
  try {
    const raw = localStorage.getItem(BACKUP_ALERT_SNOOZE_KEY)
    if (!raw) {
      return null
    }
    const value = Number(raw)
    return Number.isFinite(value) && value > 0 ? value : null
  } catch {
    return null
  }
}

export function activeBackupAlertSnooze(now: number = Date.now()): number | null {
  const until = readSnooze()
  return until !== null && until > now ? until : null
}

export function snoozeBackupAlert(now: number = Date.now()): number {
  const until = now + BACKUP_ALERT_SNOOZE_MS
  try {
    localStorage.setItem(BACKUP_ALERT_SNOOZE_KEY, String(until))
  } catch {
    // A blocked storage API snoozes this session only.
  }
  return until
}
