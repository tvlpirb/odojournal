import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { Link } from 'react-router-dom'

import {
  isAnalyticsEnabled,
  setAnalyticsEnabled,
} from '../analytics/analytics'
import { getCurrentAccount } from '../api/account'
import { errorMessage } from '../api/client'
import type { Vehicle } from '../api/vehicles'
import { useAppAuth } from '../auth/useAppAuth'
import {
  BackupTooLargeError,
  exportBackup,
  inspectBackup,
  restoreBackup,
  type BackupInspection,
} from '../attachments/backup'
import { queryClient } from '../query-client'
import {
  ATTACHMENT_HARD_CAP_BYTES,
  ATTACHMENT_SOFT_CAP_BYTES,
} from '../attachments/constants'
import {
  formatBytes,
  readAttachmentUsage,
  readBrowserStorage,
  storageLevel,
  type AttachmentUsage,
  type BrowserStorage,
} from '../attachments/storage'
import {
  listFillUps,
  listVehicles,
  readLocalConflicts,
} from '../data/repository'
import {
  BACKUP_UPDATED_EVENT,
  backupStatusCopy,
  readBackupConfidence,
  type BackupConfidence,
} from '../data/backup-status'
import { resetAllData } from '../data/reset'
import { refreshDefaultSyncStatus, syncNow } from '../data/sync-engine'
import { useOnline } from '../offline/connectivity'
import { useSyncStatus } from '../data/sync-status'
import {
  isLocalWorkspace,
  requestWorkspaceLink,
} from '../local/workspace'
import { usePwaInstall } from '../pwa/install'
import { useStoragePersistence } from '../pwa/storage'
import {
  applyUpdate,
  checkForUpdates,
  forceRefresh,
  type DeployedVersion,
} from '../pwa/updates'
import { startWalkthrough } from '../walkthrough/store'
import { SERVICE_MAP_MODELS } from '../service-map-models'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { IosInstallGuide } from '../components/IosInstallGuide'
import { Modal } from '../components/Modal'
import { NotificationSettingsPanel } from '../components/NotificationSettingsPanel'
import { SearchLink } from '../components/SearchLink'
import { SegmentedControl } from '../components/SegmentedControl'
import { StoragePermission } from '../components/StoragePermission'
import { CURRENCY_OPTIONS } from '../currency'
import { useCurrency } from '../currency-context'
import {
  applyImport,
  computeImportPreview,
  type ImportPreview,
} from '../import-export/apply'
import { parseCsv, serializeFullCsv, type ParsedVehicle } from '../import-export/csv'
import { downloadTextFile } from '../import-export/download'
import {
  applyDensity,
  loadDensity,
  DENSITY_OPTIONS,
  type DensityId,
} from '../density'
import { applyTheme, loadTheme, THEME_OPTIONS, type ThemeId } from '../theme'
import { useUnits } from '../units-context'

type PendingImport = {
  parsed: ParsedVehicle[]
  preview: ImportPreview
}

type PendingRestore = {
  file: File
  inspection: BackupInspection
}

type SettingsSection = 'workspace' | 'preferences' | 'data' | 'about'

const SETTINGS_SECTIONS: Array<{ value: SettingsSection; label: string }> = [
  { value: 'workspace', label: 'Workspace' },
  { value: 'preferences', label: 'Preferences' },
  { value: 'data', label: 'Data' },
  { value: 'about', label: 'About' },
]

export function SettingsPage() {
  const { units, setUnits } = useUnits()
  const { symbol, setSymbol } = useCurrency()
  const { signOut, account } = useAppAuth()
  const { installed, canInstall, ios, install } = usePwaInstall()
  const iosTab = ios && !installed
  const local = isLocalWorkspace()
  const online = useOnline()
  const storage = useStoragePersistence()
  const syncStatus = useSyncStatus()
  const [settingsSection, setSettingsSection] =
    useState<SettingsSection>('workspace')
  const [attachmentUsage, setAttachmentUsage] =
    useState<AttachmentUsage | null>(null)
  const [browserStorage, setBrowserStorage] =
    useState<BrowserStorage | null>(null)
  const [backupScope, setBackupScope] = useState('all')
  const [backupVehicles, setBackupVehicles] = useState<Vehicle[] | null>(null)
  const [backingUp, setBackingUp] = useState(false)
  const [backupStatus, setBackupStatus] = useState('')
  const [backupError, setBackupError] = useState('')
  const [backupConfidence, setBackupConfidence] =
    useState<BackupConfidence | null>(null)
  const [restoreCandidate, setRestoreCandidate] =
    useState<PendingRestore | null>(null)
  const [inspectingRestore, setInspectingRestore] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [isAdmin, setIsAdmin] = useState(false)
  const restoreRef = useRef<HTMLInputElement>(null)

  const loadStorage = async () => {
    const [usage, browser] = await Promise.all([
      readAttachmentUsage(),
      readBrowserStorage(),
    ])
    setAttachmentUsage(usage)
    setBrowserStorage(browser)
  }

  const loadBackupConfidence = async () => {
    if (!local) {
      setBackupConfidence(null)
      return
    }
    try {
      setBackupConfidence(await readBackupConfidence())
    } catch {
      setBackupConfidence(null)
    }
  }

  useEffect(() => {
    void loadStorage()
  }, [])

  useEffect(() => {
    if (!local) {
      setBackupConfidence(null)
      return
    }
    void loadBackupConfidence()
    const refresh = () => void loadBackupConfidence()
    window.addEventListener('odojournal:local-write', refresh)
    window.addEventListener(BACKUP_UPDATED_EVENT, refresh)
    return () => {
      window.removeEventListener('odojournal:local-write', refresh)
      window.removeEventListener(BACKUP_UPDATED_EVENT, refresh)
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [local])
  const accountAvailable = Boolean(import.meta.env.VITE_CLERK_PUBLISHABLE_KEY)
  const accountId = account?.id ?? null

  useEffect(() => {
    if (!local) {
      void refreshDefaultSyncStatus()
    }
  }, [local])

  useEffect(() => {
    if (local || !accountAvailable || !accountId) {
      setIsAdmin(false)
      return
    }
    let cancelled = false
    void getCurrentAccount()
      .then((me) => {
        if (!cancelled) {
          setIsAdmin(me.is_admin)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setIsAdmin(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [local, accountAvailable, accountId])

  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null)
  const [importHandoff, setImportHandoff] = useState<{
    count: number
    entityIds: string[]
  } | null>(null)
  const [updateState, setUpdateState] = useState<
    'idle' | 'checking' | 'current' | 'available' | 'unknown'
  >('idle')
  const [latestVersion, setLatestVersion] = useState<DeployedVersion | null>(
    null,
  )
  const [forceRefreshOpen, setForceRefreshOpen] = useState(false)
  const [forceRefreshing, setForceRefreshing] = useState(false)
  const [resetOpen, setResetOpen] = useState(false)
  const [resetConfirm, setResetConfirm] = useState('')
  const [resetting, setResetting] = useState(false)
  const [resetError, setResetError] = useState('')
  const [theme, setTheme] = useState<ThemeId>(loadTheme)
  const [density, setDensity] = useState<DensityId>(loadDensity)
  const [analyticsEnabled, setAnalyticsEnabledState] = useState(
    isAnalyticsEnabled,
  )

  const chooseTheme = (id: ThemeId) => {
    setTheme(id)
    applyTheme(id)
  }

  const chooseDensity = (id: DensityId) => {
    setDensity(id)
    applyDensity(id)
  }

  const chooseAnalytics = (enabled: boolean) => {
    setAnalyticsEnabled(enabled)
    setAnalyticsEnabledState(enabled)
  }

  const storageDescription = (() => {
    switch (storage.status) {
      case 'checking':
        return 'Checking whether this browser will keep your data…'
      case 'granted':
        return iosTab
          ? 'Persistent storage is on. On iPhone and iPad, add OdoJournal to your Home Screen for the durable app.'
          : 'Persistent storage is on. The browser will not clear OdoJournal data just to free space.'
      case 'not-granted':
        return iosTab
          ? 'Safari tabs do not get persistent storage. Add OdoJournal to your Home Screen for durable storage.'
          : 'Not granted yet. The browser may clear this site’s data under storage pressure. OdoJournal asks after you add records.'
      case 'unsupported':
        return iosTab
          ? 'Safari tabs do not report storage persistence. Add OdoJournal to your Home Screen for durable storage, and export an archive as a backup.'
          : 'This browser does not report storage persistence. Export an OdoJournal archive to keep a full backup.'
    }
  })()

  const exportAll = async () => {
    setBusy(true)
    setStatus('')
    try {
      const vehicles = await listVehicles('all')
      const entries = await Promise.all(
        vehicles.map(async (vehicle) => ({
          vehicle,
          fillUps: await listFillUps(vehicle.id, { includeQuarantined: true }),
        })),
      )
      downloadTextFile('odojournal-fuelio-export.csv', serializeFullCsv(entries))
      setStatus('Fuelio CSV exported.')
    } catch (error) {
      setStatus(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const onImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) {
      return
    }
    setBusy(true)
    setStatus('')
    setImportHandoff(null)
    try {
      const parsed = parseCsv(await file.text())
      if (parsed.vehicles.length === 0) {
        setStatus(parsed.errors.length > 0 ? parsed.errors[0] : 'No vehicles found in that file.')
        return
      }
      const preview = await computeImportPreview(parsed.vehicles)
      setPendingImport({ parsed: parsed.vehicles, preview })
    } catch (error) {
      setStatus(errorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const confirmImport = async () => {
    if (!pendingImport) {
      return
    }
    setBusy(true)
    setImportHandoff(null)
    try {
      const summary = await applyImport(pendingImport.parsed)
      const failed =
        summary.errors > 0
          ? ` ${summary.errors} failed${
              summary.failed[0] ? `: ${summary.failed[0]}` : ''
            }.`
          : ''
      setStatus(
        `Fuelio CSV imported — ${summary.vehiclesAdded} vehicles added, ${summary.vehiclesUpdated} updated; ` +
          `${summary.fillUpsAdded} fill-ups added, ${summary.fillUpsUpdated} updated.${failed}`,
      )

      // A re-import of previously deleted records can conflict. Surface the
      // count and hand off to a conflict-filtered review queue; offline or
      // bootstrap failures leave the normal sync UI to report it later.
      if (!local && summary.entityIds.length > 0) {
        try {
          await syncNow('import')
          const imported = new Set(summary.entityIds)
          const conflicts = await readLocalConflicts()
          const count = conflicts.filter(
            (conflict) =>
              conflict.status === 'open' && imported.has(conflict.entity_id),
          ).length
          if (count > 0) {
            setImportHandoff({ count, entityIds: summary.entityIds })
          }
        } catch {
          // The import itself succeeded; conflicts still arrive through sync.
        }
      }
    } catch (error) {
      setStatus(errorMessage(error))
    } finally {
      setBusy(false)
      setPendingImport(null)
    }
  }

  const checkUpdates = async () => {
    setUpdateState('checking')
    const result = await checkForUpdates()
    setLatestVersion(result.deployed)
    setUpdateState(result.status)
  }

  const confirmForceRefresh = async () => {
    setForceRefreshing(true)
    await forceRefresh()
  }

  const confirmReset = async () => {
    if (resetConfirm.trim().toUpperCase() !== 'DELETE' || (!local && !online)) {
      return
    }
    setResetting(true)
    setResetError('')
    try {
      await resetAllData({ account: !local })
    } catch (error) {
      setResetError(errorMessage(error))
      setResetting(false)
    }
  }

  const runBackup = async () => {
    setBackingUp(true)
    setBackupError('')
    setBackupStatus('')
    try {
      const result = await exportBackup({
        vehicleId: backupScope === 'all' ? null : backupScope,
        onProgress: setBackupStatus,
      })
      const destinationLabel =
        result.destination === 'saved'
          ? 'saved'
          : result.destination === 'shared'
            ? 'shared'
            : 'downloaded'
      setBackupStatus(
        `OdoJournal archive ${destinationLabel} (${formatBytes(result.bytes)}).`,
      )
      void loadBackupConfidence()
    } catch (error) {
      if (error instanceof BackupTooLargeError) {
        setBackupError(error.message)
        if (!backupVehicles) {
          try {
            setBackupVehicles(await listVehicles('all'))
          } catch {
            // The scope select stays hidden if vehicles cannot be loaded.
          }
        }
      } else if ((error as { name?: string } | null)?.name === 'AbortError') {
        setBackupStatus('Archive export cancelled.')
      } else {
        setBackupError(errorMessage(error))
      }
    } finally {
      setBackingUp(false)
    }
  }

  const chooseRestoreFile = async (file: File) => {
    setInspectingRestore(true)
    setBackupError('')
    setBackupStatus('Reading OdoJournal archive…')
    try {
      const inspection = await inspectBackup(file)
      setRestoreCandidate({ file, inspection })
      setBackupStatus('')
    } catch (error) {
      setBackupError(errorMessage(error))
      setBackupStatus('')
    } finally {
      setInspectingRestore(false)
    }
  }

  const confirmRestore = async () => {
    if (!restoreCandidate) {
      return
    }
    setRestoring(true)
    setBackupError('')
    setBackupStatus('')
    try {
      const summary = await restoreBackup(
        restoreCandidate.file,
        setBackupStatus,
      )
      await queryClient.invalidateQueries()
      await loadStorage()
      void loadBackupConfidence()
      const failed =
        summary.failures.length > 0
          ? ` ${summary.failures.length} item(s) could not be restored: ${summary.failures[0]}`
          : ''
      setBackupStatus(
        `OdoJournal archive imported — ${summary.vehicles} vehicle(s), ${summary.fillUps} fill-up(s), ${summary.maintenance} maintenance record(s), ${summary.reminders} reminder(s), and ${summary.attachments} attachment(s).${failed}`,
      )
    } catch (error) {
      setBackupError(errorMessage(error))
    } finally {
      setRestoring(false)
      setRestoreCandidate(null)
    }
  }

  const attachmentBytes = attachmentUsage?.bytes ?? 0
  const attachmentCount = attachmentUsage?.count ?? 0
  const browserLevel = storageLevel(
    browserStorage?.usage ?? null,
    browserStorage?.quota ?? null,
  )
  const usagePercent =
    browserStorage?.usage !== null &&
    browserStorage?.usage !== undefined &&
    browserStorage.quota
      ? Math.round((browserStorage.usage / browserStorage.quota) * 100)
      : null
  const backupCopy = backupConfidence
    ? backupStatusCopy(backupConfidence)
    : null
  const storageWarning =
    attachmentBytes >= ATTACHMENT_HARD_CAP_BYTES
      ? 'Attachments have reached the 500 MB workspace limit. Delete files or export a backup.'
      : attachmentBytes >= ATTACHMENT_SOFT_CAP_BYTES
        ? 'Attachments are above 250 MB. Consider exporting a backup and removing old files.'
        : browserLevel === 'block'
          ? 'This browser is nearly out of storage. Delete files or export a backup before adding more.'
          : browserLevel === 'warn'
            ? 'Browser storage is above 75% of its estimate. Export an OdoJournal archive and clean up files.'
            : browserStorage?.persisted === false
              ? 'Persistent storage is not granted, so the browser may clear attachments under pressure.'
              : ''

  return (
    <section className="page settings-page" data-section={settingsSection}>
      <header className="page-header">
        <div>
          <p className="eyebrow">App</p>
          <h1>Settings</h1>
        </div>
        <div className="header-actions">
          <SearchLink />
          {signOut ? (
            <button
              type="button"
              className="button button--ghost"
              onClick={() => void signOut()}
            >
              Sign out
            </button>
          ) : null}
        </div>
      </header>

      <SegmentedControl<SettingsSection>
        ariaLabel="Settings sections"
        role="group"
        className="settings-sections"
        value={settingsSection}
        onChange={setSettingsSection}
        options={SETTINGS_SECTIONS}
      />

      <div className="panel" hidden={settingsSection === 'preferences'}>
        <fieldset className="fieldset" data-settings-group="workspace">
          <legend>Workspace</legend>
          {local ? (
            <>
              <p className="muted">
                Using this device. Vehicles, fill-ups, maintenance, and
                reminders are stored in this browser. You can sign in to preview
                and link this workspace to an account; the on-device copy stays
                here as a backup.
              </p>
              <button
                type="button"
                className="button button--ghost"
                onClick={requestWorkspaceLink}
                disabled={!accountAvailable}
              >
                Sign in to sync
              </button>
              {accountAvailable ? null : (
                <p className="muted">
                  Sign-in is not configured in this build.
                </p>
              )}
            </>
          ) : (
            <>
              {account ? (
                <div className="account-summary">
                  <p className="account-summary__label">Signed in as</p>
                  <p className="account-summary__name">
                    {account.name ?? account.email ?? 'Account'}
                  </p>
                  {account.name && account.email ? (
                    <p className="account-summary__email">{account.email}</p>
                  ) : null}
                  <p className="account-summary__email">
                    Account ID: {account.id}
                  </p>
                </div>
              ) : null}
              <p className="muted">
                Account workspace. After the first sync, reads and writes use
                the on-device copy and sync in the background.
              </p>
              {isAdmin ? (
                <Link className="button button--ghost" to="/admin" viewTransition>
                  Administration
                </Link>
              ) : null}
            </>
          )}
        </fieldset>

        <fieldset className="fieldset" data-settings-group="workspace">
          <legend>Sync</legend>
          {local ? (
            <p className="muted">
              Local only. This device is the working copy and nothing is sent
              to a server.
            </p>
          ) : (
            <p className="muted" role="status">
              {syncStatus.state === 'synced'
                ? 'Up to date.'
                : syncStatus.state === 'syncing'
                  ? 'Syncing…'
                  : syncStatus.state === 'conflicted'
                    ? `${syncStatus.conflicts} conflict${syncStatus.conflicts === 1 ? '' : 's'} waiting for review.`
                    : syncStatus.state === 'failed'
                      ? `${syncStatus.failed} change${syncStatus.failed === 1 ? '' : 's'} could not be sent.`
                      : syncStatus.pending > 0
                        ? `${syncStatus.pending} change${syncStatus.pending === 1 ? '' : 's'} pending.`
                        : 'Waiting for the first sync.'}
              {syncStatus.quarantined > 0
                ? ` ${syncStatus.quarantined} fill-up${syncStatus.quarantined === 1 ? '' : 's'} quarantined.`
                : ''}
            </p>
          )}
          <Link className="button button--ghost" to="/sync" viewTransition>
            Open Sync
          </Link>
        </fieldset>

        <fieldset className="fieldset" data-settings-group="about">
          <legend>Getting started</legend>
          <p className="muted">
            Take the quick tour again, including storage protection and adding
            a vehicle.
          </p>
          <div className="header-actions">
            <Link
              className="button button--ghost"
              to="/welcome?replay=1"
              viewTransition
            >
              Replay tutorial
            </Link>
            <button
              type="button"
              className="button button--ghost"
              onClick={() =>
                void startWalkthrough({
                  replay: true,
                  returnTo: '/settings',
                })
              }
            >
              Replay walkthrough
            </button>
          </div>
        </fieldset>

        <fieldset className="fieldset" data-settings-group="data">
          <legend>Records &amp; storage</legend>
          <p className="muted">
            {attachmentCount} attachment{attachmentCount === 1 ? '' : 's'} ·{' '}
            {formatBytes(attachmentBytes)}.{' '}
            {local
              ? 'Stored on this device only and included in a backup.'
              : 'Stored on this device and synced to your account when online.'}
          </p>
          <p className="muted">
            {browserStorage?.usage !== null &&
            browserStorage?.usage !== undefined &&
            browserStorage.quota
              ? `Browser storage: ${formatBytes(browserStorage.usage)} of ${formatBytes(browserStorage.quota)}${
                  usagePercent !== null ? ` (${usagePercent}%)` : ''
                }.`
              : 'Browser storage usage is not reported.'}{' '}
            {browserStorage?.persisted === true
              ? 'Persistent storage is on.'
              : browserStorage?.persisted === false
                ? 'Persistent storage is not granted.'
                : ''}
          </p>
          {storageWarning ? (
            <p className="storage-warning" role="status">
              {storageWarning}
            </p>
          ) : null}
          <StoragePermission onFixed={() => void loadStorage()} />
          {local && backupConfidence && backupCopy ? (
            <div
              className={`backup-confidence backup-confidence--${backupConfidence.state}`}
              role="status"
            >
              <p>
                <strong>{backupCopy.headline}</strong> {backupCopy.detail}
              </p>
            </div>
          ) : null}
          <p className="muted">
            <strong>OdoJournal archive</strong> — a full copy of vehicles,
            fill-ups, maintenance, reminders, and attachments. Importing
            updates matching IDs and adds new records; it never deletes.
          </p>
          <p className="field__hint">
            Large archives may need to be exported one vehicle at a time when
            this browser cannot save directly to disk. If a direct save is not
            allowed, the archive falls back to a normal download.
          </p>
          <div className="backup-controls">
            {backupVehicles ? (
              <label className="field">
                <span>Archive scope</span>
                <select
                  value={backupScope}
                  onChange={(event) => setBackupScope(event.target.value)}
                >
                  <option value="all">All vehicles</option>
                  {backupVehicles.map((vehicle) => (
                    <option key={vehicle.id} value={vehicle.id}>
                      {vehicle.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <div className="header-actions">
              <Link
                className="button button--ghost button--sm"
                to="/records"
                viewTransition
              >
                All records
              </Link>
              <button
                type="button"
                className="button button--primary button--sm"
                onClick={() => void runBackup()}
                disabled={backingUp || restoring || inspectingRestore}
              >
                {backingUp ? 'Preparing archive…' : 'Export OdoJournal archive'}
              </button>
              <button
                type="button"
                className="button button--ghost button--sm"
                onClick={() => restoreRef.current?.click()}
                disabled={backingUp || restoring || inspectingRestore}
              >
                {restoring
                  ? 'Importing…'
                  : inspectingRestore
                    ? 'Reading archive…'
                    : 'Import OdoJournal archive'}
              </button>
              <input
                ref={restoreRef}
                type="file"
                accept=".zip,application/zip"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0] ?? null
                  event.target.value = ''
                  if (file) {
                    void chooseRestoreFile(file)
                  }
                }}
              />
            </div>
          </div>
          {backupStatus ? (
            <p className="muted" role="status">
              {backupStatus}
            </p>
          ) : null}
          {backupError ? (
            <p className="field__error" role="alert">
              {backupError}
            </p>
          ) : null}
        </fieldset>

        {local ? (
          <fieldset className="fieldset" data-settings-group="data">
            <legend>Storage</legend>
            <p className="muted" role="status">
              {storageDescription}
            </p>
            <p className="muted">
              Export an OdoJournal archive from Records &amp; storage to keep a full
              backup. Clearing website data or losing the device removes local
              records.
            </p>
          </fieldset>
        ) : null}
      </div>

      <div className="panel" hidden={settingsSection !== 'preferences'}>
        <fieldset className="fieldset" data-settings-group="preferences">
          <legend>Theme</legend>
          <p className="muted">
            Five palettes, from workshop paper to dashboard night.
          </p>
          {THEME_OPTIONS.map((option) => (
            <label className="radio" key={option.id}>
              <input
                type="radio"
                name="theme"
                value={option.id}
                checked={theme === option.id}
                onChange={() => chooseTheme(option.id)}
              />
              <span
                className="theme-swatch"
                style={{ background: option.accent }}
                aria-hidden="true"
              />
              {option.label}
            </label>
          ))}
        </fieldset>

        <fieldset className="fieldset" data-settings-group="preferences">
          <legend>Density</legend>
          <p className="muted">How much space each row and section takes.</p>
          {DENSITY_OPTIONS.map((option) => (
            <label className="radio" key={option.id}>
              <input
                type="radio"
                name="density"
                value={option.id}
                checked={density === option.id}
                onChange={() => chooseDensity(option.id)}
              />
              {option.label}
              <span className="field__hint">— {option.hint}</span>
            </label>
          ))}
        </fieldset>

        <fieldset className="fieldset" data-settings-group="preferences">
          <legend>Privacy</legend>
          <label className="radio">
            <input
              type="checkbox"
              checked={analyticsEnabled}
              onChange={(event) => chooseAnalytics(event.target.checked)}
            />
            Share anonymous usage analytics
          </label>
          <p className="muted">
            On by default. Sends app opens, active hours, and rough totals for
            vehicles and odometer so OdoJournal can be improved. No vehicle
            names, notes, locations, or personal details are sent. Turn this
            off at any time; queued analytics are discarded.
          </p>
        </fieldset>
      </div>

      <div className="panel" hidden={settingsSection === 'workspace'}>
        <fieldset className="fieldset" data-settings-group="preferences">
          <legend>Units</legend>
          <p className="muted">
            Used across every vehicle for distances, volumes, and prices.
          </p>
          <label className="radio">
            <input
              type="radio"
              name="units"
              value="metric"
              checked={units === 'metric'}
              onChange={() => setUnits('metric')}
            />
            Metric (km, L)
          </label>
          <label className="radio">
            <input
              type="radio"
              name="units"
              value="imperial"
              checked={units === 'imperial'}
              onChange={() => setUnits('imperial')}
            />
            Imperial (mi, gal)
          </label>
        </fieldset>

        <fieldset className="fieldset" data-settings-group="preferences">
          <legend>Currency</legend>
          <p className="muted">Shown before prices; amounts are stored as numbers.</p>
          {CURRENCY_OPTIONS.map((option) => (
            <label className="radio" key={option.symbol}>
              <input
                type="radio"
                name="currency"
                value={option.symbol}
                checked={symbol === option.symbol}
                onChange={() => setSymbol(option.symbol)}
              />
              {option.label}
            </label>
          ))}
        </fieldset>

        <fieldset className="fieldset" data-settings-group="preferences">
          <legend>Notifications</legend>
          <NotificationSettingsPanel
            local={local}
            signedIn={Boolean(account)}
            active={settingsSection === 'preferences'}
          />
        </fieldset>

        <fieldset className="fieldset" data-settings-group="data">
          <legend>Fuelio compatibility</legend>
          <p className="muted">
            Fuelio CSV is a compatibility format for moving vehicles and
            fill-ups to or from Fuelio. It does not include maintenance,
            reminders, attachments, or preferences — use an OdoJournal archive for a
            full copy.
          </p>
          <div className="form-actions">
            <button
              type="button"
              className="button button--ghost"
              onClick={() => void exportAll()}
              disabled={busy}
            >
              Export Fuelio CSV
            </button>
            <button
              type="button"
              className="button button--primary"
              onClick={() => fileRef.current?.click()}
              disabled={busy}
            >
              Import Fuelio CSV
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              hidden
              onChange={(event) => void onImportFile(event)}
            />
          </div>
          {status ? (
            <p className="muted" role="status">
              {status}
            </p>
          ) : null}
          {importHandoff ? (
            <p className="muted" role="status">
              {importHandoff.count} conflict
              {importHandoff.count === 1 ? '' : 's'} from this import need
              review.{' '}
              <Link
                to="/sync"
                state={{
                  conflictFilter: {
                    entityIds: importHandoff.entityIds,
                    label: 'this import',
                  },
                }}
              >
                Review conflicts
              </Link>
            </p>
          ) : null}
        </fieldset>

        <fieldset className="fieldset" data-settings-group="about">
          <legend>Install app</legend>
          {installed ? (
            <p className="muted">
              Installed. You're using the standalone app, without a browser bar.
            </p>
          ) : canInstall ? (
            <>
              <p className="muted">
                Install OdoJournal to open it full-screen, without the browser bar.
              </p>
              <button
                type="button"
                className="button button--primary"
                onClick={() => void install()}
              >
                Install OdoJournal
              </button>
            </>
          ) : ios ? (
            <>
              <p className="muted">
                Safari can clear a tab’s data after seven days without use, and
                iPhone and iPad Safari do not offer persistent storage to tabs.
                Add OdoJournal to your Home Screen to open it full-screen and
                keep the durable app:
              </p>
              <IosInstallGuide />
            </>
          ) : (
            <p className="muted">
              Use your browser menu, then “Install app” or “Add to Home screen”.
            </p>
          )}
        </fieldset>

        <fieldset className="fieldset" data-settings-group="about">
          <legend>About</legend>
          <p className="muted">
            OdoJournal {__APP_VERSION__} · build {__BUILD_SHA__}
          </p>
          <p className="muted">API surface: /api/v1</p>
          <div className="form-actions">
            <button
              type="button"
              className="button button--ghost"
              disabled={updateState === 'checking'}
              onClick={() => void checkUpdates()}
            >
              {updateState === 'checking' ? 'Checking…' : 'Check for updates'}
            </button>
            {updateState === 'available' ? (
              <button
                type="button"
                className="button button--primary"
                onClick={() => void applyUpdate()}
              >
                Reload
              </button>
            ) : null}
            <button
              type="button"
              className="button button--ghost"
              onClick={() => setForceRefreshOpen(true)}
            >
              Force refresh
            </button>
          </div>
          {updateState === 'current' || updateState === 'available' || updateState === 'unknown' ? (
            <p className="muted" role="status">
              {updateState === 'current'
                ? "You're running the latest build."
                : updateState === 'available'
                  ? `A new build is available${
                      latestVersion
                        ? ` (${latestVersion.version} · ${latestVersion.build})`
                        : ''
                    }. Reload to update.`
                  : "Couldn't check for updates. Check your connection and try again."}
            </p>
          ) : null}
          {latestVersion ? (
            <p className="muted">
              Latest available: {latestVersion.version} · {latestVersion.build}
            </p>
          ) : null}
          {SERVICE_MAP_MODELS.map((model) => (
            <p className="muted" key={model.id}>
              3D model: <a href={model.credit.sourceUrl} target="_blank" rel="noreferrer">“{model.credit.title}”</a>{' '}
              by{' '}
              <a href={model.credit.authorUrl} target="_blank" rel="noreferrer">
                {model.credit.author}
              </a>
              ,{' '}
              <a href={model.credit.licenseUrl} target="_blank" rel="noreferrer">
                {model.credit.license}
              </a>
              . Modified (optimised for the app).
            </p>
          ))}
        </fieldset>

        <fieldset className="fieldset" data-settings-group="data">
          <legend>Danger zone</legend>
          <p className="muted">
            Permanently erase every vehicle, fill-up, service, reminder,
            attachment, conflict, and queued change{' '}
            {local
              ? 'from this device'
              : 'from this account and this device'}
            .{local ? ' ' : ' Other devices clear their local copy on the next sync. '}
            The account and sign-in stay.
          </p>
          {!local && !online ? (
            <p className="muted">
              Connect to the internet to reset account data.
            </p>
          ) : null}
          <button
            type="button"
            className="button button--danger"
            disabled={!local && !online}
            onClick={() => {
              setResetConfirm('')
              setResetError('')
              setResetOpen(true)
            }}
          >
            Clear all data
          </button>
        </fieldset>
      </div>

      <Modal
        open={resetOpen}
        title="Clear all data?"
        onClose={() => {
          if (!resetting) {
            setResetOpen(false)
          }
        }}
      >
        <p>
          This permanently deletes the data listed above. There is no undo.
          {local
            ? ''
            : ' Other signed-in devices will remove their local copy on their next sync.'}
        </p>
        <label className="field">
          <span>Type DELETE to confirm</span>
          <input
            value={resetConfirm}
            onChange={(event) => setResetConfirm(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            aria-label="Type DELETE to confirm"
          />
        </label>
        {resetError ? (
          <p className="field__error" role="alert">
            {resetError}
          </p>
        ) : null}
        <div className="dialog-actions">
          <button
            type="button"
            className="button button--ghost"
            onClick={() => setResetOpen(false)}
            disabled={resetting}
          >
            Cancel
          </button>
          <button
            type="button"
            className="button button--danger"
            onClick={() => void confirmReset()}
            disabled={
              resetting ||
              resetConfirm.trim().toUpperCase() !== 'DELETE' ||
              (!local && !online)
            }
          >
            {resetting ? 'Clearing…' : 'Clear all data'}
          </button>
        </div>
      </Modal>

      <ConfirmDialog
        open={forceRefreshOpen}
        title="Force refresh the app?"
        message="Reload the app shell and re-download its cached files. Your vehicles, records, attachments, and settings stay on this device."
        confirmLabel="Force refresh"
        busy={forceRefreshing}
        destructive
        onConfirm={() => void confirmForceRefresh()}
        onCancel={() => {
          if (!forceRefreshing) {
            setForceRefreshOpen(false)
          }
        }}
      />

      <ConfirmDialog
        open={pendingImport !== null}
        title="Import this Fuelio CSV?"
        message={
          pendingImport
            ? `Add ${pendingImport.preview.vehiclesAdded} vehicle(s) and ${pendingImport.preview.fillUpsAdded} fill-up(s); ` +
              `overwrite ${pendingImport.preview.vehiclesUpdated} vehicle(s) and ${pendingImport.preview.fillUpsUpdated} fill-up(s). ` +
              'Only vehicles and fill-ups are imported.'
            : ''
        }
        confirmLabel="Import Fuelio CSV"
        busy={busy}
        onConfirm={() => void confirmImport()}
        onCancel={() => setPendingImport(null)}
      />

      <ConfirmDialog
        open={restoreCandidate !== null}
        title="Import this OdoJournal archive?"
        message={
          restoreCandidate
            ? `This archive contains ${restoreCandidate.inspection.vehicles} vehicle(s), ` +
              `${restoreCandidate.inspection.fillUps} fill-up(s), ` +
              `${restoreCandidate.inspection.maintenance} maintenance record(s), ` +
              `${restoreCandidate.inspection.reminders} reminder(s), and ` +
              `${restoreCandidate.inspection.attachments} attachment(s). ` +
              'Records with matching IDs will be updated and attachments will be added. Nothing is deleted.'
            : ''
        }
        confirmLabel="Import OdoJournal archive"
        busy={restoring}
        onConfirm={() => void confirmRestore()}
        onCancel={() => {
          if (!restoring) {
            setRestoreCandidate(null)
          }
        }}
      />
    </section>
  )
}
