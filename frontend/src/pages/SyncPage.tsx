import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'

import { errorMessage } from '../api/client'
import { formatDateShort } from '../dates'
import {
  ENTITY_LABELS,
  ACTION_LABELS,
  conflictLabel,
  resolutionLabel,
} from '../data/conflict-diff'
import {
  groupConflicts,
  type ConflictVehicleGroup,
} from '../data/conflict-groups'
import {
  resolveConflictBatch,
  type ConflictBatchSummary,
  type ConflictChoice,
} from '../data/conflict-resolution'
import {
  deleteFillUp,
  discardFailedOperations,
  discardOutboxOperation,
  readAllQuarantinedFillUps,
  readLocalConflicts,
  readOutboxRecords,
  readResolvedConflicts,
  retryFailedOperations,
} from '../data/repository'
import { syncNow, refreshDefaultSyncStatus } from '../data/sync-engine'
import { useSyncStatus } from '../data/sync-status'
import type {
  LocalFillUp,
  LocalVehicle,
  OutboxRecord,
  SyncConflict,
} from '../local/types'
import { isLocalWorkspace } from '../local/workspace'
import { BackLink } from '../components/BackLink'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { IosInstallGuide } from '../components/IosInstallGuide'
import { ErrorState, LoadingState } from '../components/PageState'
import { listVehicles } from '../data/repository'
import { useOnline } from '../offline/connectivity'
import { usePwaInstall } from '../pwa/install'
import { useStoragePersistence } from '../pwa/storage'
import { formatOdometer } from '../units'
import { useUnits } from '../units-context'

function operationLabel(record: OutboxRecord): string {
  return `${ACTION_LABELS[record.action] ?? record.action} ${
    ENTITY_LABELS[record.entity] ?? record.entity
  }`
}

const FAILED_ERROR_LABELS: Record<string, string> = {
  access_revoked:
    'The vehicle is not available on the server. Resolve its conflict, then retry.',
  missing_record: 'The record no longer exists.',
  not_archived: 'Archive the vehicle before deleting it.',
}

function failedErrorLabel(code: string): string {
  return FAILED_ERROR_LABELS[code] ?? code
}

const BULK_FAILURE_LABELS: Record<
  'stale' | 'forbidden' | 'missing' | 'failed',
  string
> = {
  stale: 'changed on another device',
  forbidden: 'not permitted',
  missing: 'no longer exists',
  failed: 'not sent',
}

function bulkSummaryMessage(summary: ConflictBatchSummary): string {
  const parts = [
    `Resolved ${summary.resolved.length} conflict${
      summary.resolved.length === 1 ? '' : 's'
    }.`,
  ]
  if (summary.failures.length > 0) {
    const breakdown = (
      ['stale', 'forbidden', 'missing', 'failed'] as const
    )
      .map((reason) => ({
        reason,
        count: summary.failures.filter(
          (failure) => failure.reason === reason,
        ).length,
      }))
      .filter((entry) => entry.count > 0)
      .map((entry) => `${entry.count} ${BULK_FAILURE_LABELS[entry.reason]}`)
    parts.push(
      `${summary.failures.length} need another look (${breakdown.join(', ')}).`,
    )
  }
  if (summary.retriedOperations > 0) {
    parts.push(
      `${summary.retriedOperations} blocked change${
        summary.retriedOperations === 1 ? '' : 's'
      } requeued.`,
    )
  }
  return parts.join(' ')
}

type ConflictGroupSectionProps = {
  group: ConflictVehicleGroup
  selected: Set<string>
  onToggle: (id: string) => void
  onSelect: (conflicts: SyncConflict[], select: boolean) => void
  onBulk: (choice: ConflictChoice, conflicts: SyncConflict[]) => void
}

function ConflictGroupSection({
  group,
  selected,
  onToggle,
  onSelect,
  onBulk,
}: ConflictGroupSectionProps) {
  const allSelected = group.conflicts.every((conflict) =>
    selected.has(conflict.id),
  )
  return (
    <section
      className="conflict-group"
      aria-label={`${group.vehicleName} conflicts`}
    >
      <header className="conflict-group__header">
        <label className="conflict-select">
          <input
            type="checkbox"
            checked={allSelected}
            onChange={(event) =>
              onSelect(group.conflicts, event.target.checked)
            }
            aria-label={`Select all conflicts for ${group.vehicleName}`}
          />
          <strong>{group.vehicleName}</strong>
          <span className="muted">({group.conflicts.length})</span>
        </label>
        <span className="conflict-group__actions">
          <button
            type="button"
            className="button button--ghost button--sm"
            onClick={() => onBulk('server', group.conflicts)}
          >
            Keep server for all
          </button>
          <button
            type="button"
            className="button button--ghost button--sm"
            onClick={() => onBulk('local', group.conflicts)}
          >
            Keep device for all
          </button>
        </span>
      </header>
      {group.categories.map((category) => (
        <div className="conflict-category" key={category.key}>
          <header className="conflict-category__header">
            <span>
              {category.label}{' '}
              <span className="muted">({category.conflicts.length})</span>
            </span>
            <span className="conflict-group__actions">
              <button
                type="button"
                className="button button--ghost button--sm"
                onClick={() => onBulk('server', category.conflicts)}
              >
                Keep server
              </button>
              <button
                type="button"
                className="button button--ghost button--sm"
                onClick={() => onBulk('local', category.conflicts)}
              >
                Keep device
              </button>
            </span>
          </header>
          <ul className="sync-page__list">
            {category.conflicts.map((conflict) => (
              <li
                key={conflict.id}
                className="sync-page__row sync-page__conflict-row"
              >
                <input
                  type="checkbox"
                  className="conflict-select__box"
                  checked={selected.has(conflict.id)}
                  onChange={() => onToggle(conflict.id)}
                  aria-label={`Select ${conflictLabel(conflict)} for ${
                    group.vehicleName
                  }`}
                />
                <Link
                  className="sync-page__row-link"
                  to={`/sync/conflicts/${conflict.id}`}
                  viewTransition
                >
                  <span>{conflictLabel(conflict)}</span>
                  <span className="muted">
                    {formatDateShort(conflict.created_at)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  )
}

export function SyncPage() {
  const location = useLocation()
  const local = isLocalWorkspace()
  const online = useOnline()
  const status = useSyncStatus()
  const storage = useStoragePersistence()
  const { ios, installed } = usePwaInstall()
  const iosTab = ios && !installed
  const { units } = useUnits()
  const queryClient = useQueryClient()
  const routeState = location.state as {
    syncNotice?: unknown
    conflictFilter?: { entityIds?: unknown; label?: unknown }
  } | null
  const notice = routeState?.syncNotice
  const conflictFilter = useMemo(() => {
    const raw = routeState?.conflictFilter
    if (!raw || !Array.isArray(raw.entityIds)) {
      return null
    }
    const entityIds = raw.entityIds.filter(
      (id): id is string => typeof id === 'string',
    )
    if (entityIds.length === 0) {
      return null
    }
    return {
      entityIds: new Set(entityIds),
      label:
        typeof raw.label === 'string' && raw.label.trim()
          ? raw.label.trim()
          : 'this import',
    }
  }, [routeState])

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [outbox, setOutbox] = useState<OutboxRecord[]>([])
  const [conflicts, setConflicts] = useState<SyncConflict[]>([])
  const [resolved, setResolved] = useState<SyncConflict[]>([])
  const [quarantined, setQuarantined] = useState<LocalFillUp[]>([])
  const [vehicles, setVehicles] = useState<LocalVehicle[]>([])
  const [discardTarget, setDiscardTarget] = useState<LocalFillUp | null>(null)
  const [discarding, setDiscarding] = useState(false)
  const [discardError, setDiscardError] = useState('')
  const [dismissFailedOpen, setDismissFailedOpen] = useState(false)
  const [dismissingFailed, setDismissingFailed] = useState(false)
  const [selectedConflictIds, setSelectedConflictIds] = useState<Set<string>>(
    new Set(),
  )
  const [showAllConflicts, setShowAllConflicts] = useState(false)
  const [bulkChoice, setBulkChoice] = useState<ConflictChoice | null>(null)
  const [bulkTargets, setBulkTargets] = useState<SyncConflict[]>([])
  const [bulkBusy, setBulkBusy] = useState(false)
  const [bulkProgress, setBulkProgress] = useState<{
    done: number
    total: number
  } | null>(null)
  const [bulkNotice, setBulkNotice] = useState('')
  const [bulkError, setBulkError] = useState('')

  const load = async () => {
    try {
      const [ops, conflictRows, resolvedRows, quarantinedRows, vehicleRows] =
        await Promise.all([
          readOutboxRecords(),
          readLocalConflicts(),
          readResolvedConflicts(),
          readAllQuarantinedFillUps(),
          listVehicles('all') as Promise<LocalVehicle[]>,
        ])
      setOutbox(ops)
      setConflicts(conflictRows)
      setResolved(resolvedRows)
      setQuarantined(quarantinedRows)
      setVehicles(vehicleRows)
      setError('')
      await refreshDefaultSyncStatus()
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not read sync state.')
    } finally {
      setLoading(false)
    }
  }

  // oxlint-disable react/set-state-in-effect
  useEffect(() => {
    void load()
    // Poll while the page is open so counts follow background syncs.
    const timer = setInterval(() => void load(), 5_000)
    return () => clearInterval(timer)
  }, [])
  // oxlint-enable react/set-state-in-effect

  const sync = async () => {
    setBusy(true)
    try {
      await syncNow('manual')
      await load()
    } finally {
      setBusy(false)
    }
  }

  const discard = async (id: string) => {
    await discardOutboxOperation(id)
    await load()
  }

  const retry = async () => {
    setBusy(true)
    try {
      await retryFailedOperations()
      await syncNow('manual')
      await load()
    } finally {
      setBusy(false)
    }
  }

  const confirmDismissFailed = async () => {
    setDismissingFailed(true)
    try {
      await discardFailedOperations()
      await load()
    } finally {
      setDismissingFailed(false)
      setDismissFailedOpen(false)
    }
  }

  const confirmDiscard = async () => {
    const target = discardTarget
    if (!target) {
      return
    }
    setDiscarding(true)
    setDiscardError('')
    try {
      // The repository owns the local-first versus REST decision: after
      // `sync_ready` this removes the row and queues a delete, which works
      // offline; during bootstrap it calls DELETE and can fail.
      await deleteFillUp(target.vehicle_id, target.id)
      await queryClient.invalidateQueries({ queryKey: ['fill-ups'] })
      await queryClient.invalidateQueries({ queryKey: ['vehicles'] })
      await refreshDefaultSyncStatus()
      await syncNow('quarantine-discarded')
      await load()
      setDiscardTarget(null)
    } catch (discardFailure) {
      // The row is still there; close the dialog and report the error above
      // the quarantine list so the user can retry if they want.
      setDiscardTarget(null)
      setDiscardError(errorMessage(discardFailure))
    } finally {
      setDiscarding(false)
    }
  }

  const vehicleName = (vehicleId: string | null): string =>
    vehicles.find((vehicle) => vehicle.id === vehicleId)?.name ??
    (vehicleId ? 'Vehicle' : 'Unknown vehicle')

  const hasVehicle = (vehicleId: string): boolean =>
    vehicles.some((vehicle) => vehicle.id === vehicleId)

  const pending = outbox.filter(
    (record) => record.status === 'pending' || record.status === 'sending',
  )
  const failed = outbox.filter((record) => record.status === 'failed')
  const openConflicts = conflicts.filter((conflict) => conflict.status === 'open')
  const activeFilter =
    conflictFilter && !showAllConflicts ? conflictFilter : null
  const visibleConflicts = activeFilter
    ? openConflicts.filter((conflict) =>
        activeFilter.entityIds.has(conflict.entity_id),
      )
    : openConflicts
  const selectedConflicts = visibleConflicts.filter((conflict) =>
    selectedConflictIds.has(conflict.id),
  )
  const allVisibleSelected =
    visibleConflicts.length > 0 &&
    visibleConflicts.every((conflict) =>
      selectedConflictIds.has(conflict.id),
    )
  const lookupVehicleName = (vehicleId: string | null): string | null =>
    vehicleId
      ? (vehicles.find((vehicle) => vehicle.id === vehicleId)?.name ?? null)
      : null
  const conflictGroups = groupConflicts(visibleConflicts, lookupVehicleName)

  const toggleConflict = (id: string) => {
    setSelectedConflictIds((current) => {
      const next = new Set(current)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  const selectConflicts = (
    targets: SyncConflict[],
    select: boolean,
  ): void => {
    setSelectedConflictIds((current) => {
      const next = new Set(current)
      for (const target of targets) {
        if (select) {
          next.add(target.id)
        } else {
          next.delete(target.id)
        }
      }
      return next
    })
  }

  const openBulk = (
    choice: ConflictChoice,
    targets: SyncConflict[],
  ): void => {
    if (!online || bulkBusy || targets.length === 0) {
      return
    }
    setBulkNotice('')
    setBulkError('')
    setBulkTargets(targets)
    setBulkChoice(choice)
  }

  const confirmBulk = async (): Promise<void> => {
    if (!bulkChoice || bulkTargets.length === 0) {
      return
    }
    setBulkBusy(true)
    setBulkError('')
    setBulkProgress({ done: 0, total: bulkTargets.length })
    try {
      const summary = await resolveConflictBatch(
        bulkTargets,
        bulkChoice,
        (done, total) => setBulkProgress({ done, total }),
      )
      setBulkNotice(bulkSummaryMessage(summary))
      setSelectedConflictIds(new Set())
    } catch (bulkFailure) {
      setBulkError(errorMessage(bulkFailure))
    } finally {
      setBulkBusy(false)
      setBulkChoice(null)
      setBulkTargets([])
      setBulkProgress(null)
    }
    await load()
    await refreshDefaultSyncStatus()
  }

  const bulkCopy =
    bulkChoice === null
      ? null
      : bulkChoice === 'server'
        ? {
            title: `Keep the server version for ${bulkTargets.length} conflict${
              bulkTargets.length === 1 ? '' : 's'
            }?`,
            message:
              'The device versions of the selected records will be discarded; the server versions stay. The losing versions remain on the server for 30 days.' +
              (bulkTargets.some((conflict) => conflict.entity === 'vehicle')
                ? ' A vehicle deleted on the server stays deleted.'
                : ''),
          }
        : {
            title: `Keep this device's version for ${bulkTargets.length} conflict${
              bulkTargets.length === 1 ? '' : 's'
            }?`,
            message:
              'The selected device versions replace the server versions. The server versions remain on the server for 30 days.' +
              (bulkTargets.some((conflict) => conflict.entity === 'vehicle')
                ? ' Keeping a deleted vehicle restores it and requeues its blocked changes.'
                : ''),
          }

  if (loading) {
    return <LoadingState label="Reading sync state…" />
  }

  return (
    <section className="page sync-page">
      <p className="breadcrumb">
        <BackLink to="/settings">← Back</BackLink>
      </p>

      <header className="page-header">
        <div>
          <p className="eyebrow">Sync</p>
          <h1>Sync &amp; review</h1>
        </div>
        {local ? null : (
          <button
            type="button"
            className="button button--primary"
            onClick={() => void sync()}
            disabled={busy || !online || status.syncing}
          >
            {status.syncing || busy ? 'Syncing…' : 'Sync now'}
          </button>
        )}
      </header>

      {typeof notice === 'string' && notice ? (
        <p className="sync-page__notice" role="status">
          {notice}
        </p>
      ) : null}

      {error ? <ErrorState message={error} onRetry={() => void load()} /> : null}

      {local ? (
        <div className="panel">
          <p className="muted">
            This workspace is stored only on this device. Sign in from Settings
            to preview and link it to an account; the on-device copy stays here
            as a backup.
          </p>
        </div>
      ) : null}

      <div className="panel">
        <fieldset className="fieldset">
          <legend>Status</legend>
          <p className="muted" role="status">
            {status.state === 'synced'
              ? 'Up to date.'
              : status.state === 'syncing'
                ? 'Syncing with the server…'
                : status.state === 'conflicted'
                  ? `${status.conflicts} record${status.conflicts === 1 ? '' : 's'} need review.`
                  : status.state === 'failed'
                    ? `${status.failed} change${status.failed === 1 ? '' : 's'} could not be sent.`
                    : status.pending > 0
                      ? `${status.pending} change${status.pending === 1 ? '' : 's'} waiting to sync.`
                      : 'Waiting for the first sync.'}
            {!online ? ' You are offline; changes stay on this device.' : ''}
          </p>
          {status.lastSyncedAt ? (
            <p className="muted">
              Last synced {new Date(status.lastSyncedAt).toLocaleString()}.
            </p>
          ) : null}
          {status.lastError ? (
            <p className="field__error" role="alert">
              {status.lastError}
            </p>
          ) : null}
        </fieldset>

        <fieldset className="fieldset">
          <legend>Pending changes</legend>
          {pending.length === 0 ? (
            <p className="muted">Nothing waiting to sync.</p>
          ) : (
            <ul className="sync-page__list">
              {pending.map((record) => (
                <li key={record.id} className="sync-page__row">
                  <span>{operationLabel(record)}</span>
                  <button
                    type="button"
                    className="button button--ghost button--sm"
                    onClick={() => void discard(record.id)}
                  >
                    Discard
                  </button>
                </li>
              ))}
            </ul>
          )}
        </fieldset>

        <fieldset className="fieldset">
          <legend>Failed changes</legend>
          {failed.length === 0 ? (
            <p className="muted">No failed changes.</p>
          ) : (
            <>
              <ul className="sync-page__list">
                {failed.map((record) => (
                  <li key={record.id} className="sync-page__row">
                    <span>
                      {operationLabel(record)}
                      {record.last_error
                        ? ` — ${failedErrorLabel(record.last_error)}`
                        : ''}
                    </span>
                    <button
                      type="button"
                      className="button button--ghost button--sm"
                      onClick={() => void discard(record.id)}
                    >
                      Dismiss
                    </button>
                  </li>
                ))}
              </ul>
              {failed.some(
                (record) => record.last_error === 'access_revoked',
              ) ? (
                <p className="muted">
                  Retry after the vehicle syncs or access is restored;
                  otherwise dismiss the change.
                </p>
              ) : null}
              <div className="header-actions">
                <button
                  type="button"
                  className="button button--ghost"
                  onClick={() => void retry()}
                  disabled={busy || !online}
                >
                  Retry failed changes
                </button>
                <button
                  type="button"
                  className="button button--ghost"
                  onClick={() => setDismissFailedOpen(true)}
                  disabled={busy}
                >
                  Dismiss failed changes
                </button>
              </div>
            </>
          )}
        </fieldset>
      </div>

      <div className="panel">
        <fieldset className="fieldset">
          <legend>Conflicts ({openConflicts.length})</legend>
          {bulkNotice ? (
            <p className="sync-page__notice" role="status">
              {bulkNotice}
            </p>
          ) : null}
          {bulkError ? (
            <p className="field__error" role="alert">
              {bulkError}
            </p>
          ) : null}
          {openConflicts.length === 0 ? (
            <p className="muted">
              No record was edited on two devices. Resolved history is kept for
              30 days.
            </p>
          ) : (
            <>
              {conflictFilter ? (
                <div className="sync-page__notice" role="status">
                  <p>
                    Showing {visibleConflicts.length} of {openConflicts.length}{' '}
                    open conflict{openConflicts.length === 1 ? '' : 's'} from{' '}
                    {conflictFilter.label}.
                  </p>
                  <button
                    type="button"
                    className="button button--ghost button--sm"
                    onClick={() => setShowAllConflicts((current) => !current)}
                  >
                    {showAllConflicts
                      ? 'Show import conflicts only'
                      : 'Show all conflicts'}
                  </button>
                </div>
              ) : null}

              {visibleConflicts.length === 0 ? (
                <p className="muted">
                  No open conflicts from {conflictFilter?.label ?? 'this import'}.
                </p>
              ) : (
                <>
                  <div className="conflict-bulk">
                    <label className="conflict-select">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        onChange={(event) =>
                          selectConflicts(
                            visibleConflicts,
                            event.target.checked,
                          )
                        }
                        aria-label="Select all open conflicts"
                      />
                      Select all ({visibleConflicts.length})
                    </label>
                    {selectedConflicts.length > 0 ? (
                      <div className="conflict-bulk__actions">
                        <span className="muted">
                          {selectedConflicts.length} selected
                        </span>
                        <button
                          type="button"
                          className="button button--ghost button--sm"
                          disabled={!online || bulkBusy}
                          onClick={() => openBulk('server', selectedConflicts)}
                        >
                          Keep server version
                        </button>
                        <button
                          type="button"
                          className="button button--primary button--sm"
                          disabled={!online || bulkBusy}
                          onClick={() => openBulk('local', selectedConflicts)}
                        >
                          Keep this device's version
                        </button>
                        <button
                          type="button"
                          className="button button--ghost button--sm"
                          onClick={() => setSelectedConflictIds(new Set())}
                        >
                          Clear
                        </button>
                      </div>
                    ) : null}
                  </div>

                  <div className="conflict-groups">
                    {conflictGroups.map((group) => (
                      <ConflictGroupSection
                        key={group.key}
                        group={group}
                        selected={selectedConflictIds}
                        onToggle={toggleConflict}
                        onSelect={selectConflicts}
                        onBulk={openBulk}
                      />
                    ))}
                  </div>
                </>
              )}

              <p className="muted">
                Both versions are kept until you choose one. Open a record to
                compare the fields, or resolve a category in bulk.
              </p>
            </>
          )}
        </fieldset>

        {resolved.length > 0 ? (
          <fieldset className="fieldset">
            <legend>Recently resolved ({resolved.length})</legend>
            <ul className="sync-page__list">
              {resolved.map((conflict) => (
                <li key={conflict.id} className="sync-page__row">
                  <span>{conflictLabel(conflict)}</span>
                  <span className="muted">
                    {resolutionLabel(conflict.resolution)} ·{' '}
                    {formatDateShort(conflict.resolved_at ?? '')}
                  </span>
                </li>
              ))}
            </ul>
            <p className="muted">
              Resolved history is read-only and kept for 30 days after the
              choice.
            </p>
          </fieldset>
        ) : null}

        <fieldset className="fieldset">
          <legend>Quarantined fill-ups ({quarantined.length})</legend>
          {discardError ? (
            <p className="field__error" role="alert">
              {discardError}
            </p>
          ) : null}
          {quarantined.length === 0 ? (
            <p className="muted">No fill-ups are waiting for review.</p>
          ) : (
            <ul className="sync-page__list">
              {quarantined.map((fillUp) => (
                <li key={fillUp.id} className="sync-page__row">
                  <span>
                    {vehicleName(fillUp.vehicle_id)} ·{' '}
                    {formatDateShort(fillUp.filled_at)} ·{' '}
                    {formatOdometer(fillUp.odometer_km, units)} ·{' '}
                    <span className="muted">
                      {fillUp.quarantine_reason ?? 'Out of odometer order'}
                    </span>
                  </span>
                  {fillUp.sync_state === 'conflict' ? (
                    <span className="muted">
                      Resolve this record&rsquo;s conflict first.
                    </span>
                  ) : (
                    <span className="sync-page__actions">
                      {hasVehicle(fillUp.vehicle_id) ? (
                        <Link
                          className="button button--ghost button--sm"
                          to={`/vehicles/${fillUp.vehicle_id}/fill-ups/${fillUp.id}/edit?from=sync`}
                          viewTransition
                        >
                          Correct
                        </Link>
                      ) : (
                        <span className="muted">Vehicle no longer available</span>
                      )}
                      <button
                        type="button"
                        className="button button--ghost button--sm"
                        onClick={() => {
                          setDiscardError('')
                          setDiscardTarget(fillUp)
                        }}
                      >
                        Discard
                      </button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          <p className="muted">
            Quarantined fill-ups are excluded from totals and charts until they
            are corrected or discarded.
          </p>
        </fieldset>
      </div>

      <div className="panel">
        <fieldset className="fieldset">
          <legend>Storage &amp; backup</legend>
          <p className="muted" role="status">
            {storage.status === 'granted'
              ? 'Persistent storage is on.'
              : storage.status === 'not-granted'
                ? 'Persistent storage is not granted; the browser may clear this data under pressure.'
                : storage.status === 'unsupported'
                  ? 'This browser does not report storage persistence.'
                  : 'Checking storage persistence…'}
          </p>
          {iosTab ? (
            <>
              <p className="muted">
                On iPhone and iPad, Safari can clear a tab’s data after seven
                days without use and does not offer persistent storage to
                tabs. Add OdoJournal to your Home Screen for the durable app:
              </p>
              <IosInstallGuide compact />
            </>
          ) : null}
          <p className="muted">
            Export an OdoJournal archive from <Link to="/settings">Settings</Link>{' '}
            for a full backup.
          </p>
        </fieldset>
      </div>

      <ConfirmDialog
        open={dismissFailedOpen}
        title={`Dismiss ${failed.length} failed change${
          failed.length === 1 ? '' : 's'
        }?`}
        message="They will be removed from the sync queue. Records they added or edited stay on this device; a create that never reached the server will not sync."
        confirmLabel="Dismiss changes"
        busy={dismissingFailed}
        destructive
        onConfirm={() => void confirmDismissFailed()}
        onCancel={() => {
          if (!dismissingFailed) {
            setDismissFailedOpen(false)
          }
        }}
      />

      <ConfirmDialog
        open={bulkChoice !== null}
        title={bulkCopy?.title ?? ''}
        message={
          bulkCopy
            ? `${bulkCopy.message}${
                bulkBusy && bulkProgress
                  ? ` Resolving ${bulkProgress.done} of ${bulkProgress.total}…`
                  : ''
              }`
            : ''
        }
        confirmLabel={
          bulkChoice === 'server' ? 'Keep server' : 'Keep this device'
        }
        busy={bulkBusy}
        destructive={bulkChoice === 'server'}
        onConfirm={() => void confirmBulk()}
        onCancel={() => {
          if (!bulkBusy) {
            setBulkChoice(null)
            setBulkTargets([])
          }
        }}
      />

      <ConfirmDialog
        open={discardTarget !== null}
        title="Discard this fill-up?"
        message="It will be deleted on every device and removed from your log. This cannot be undone."
        confirmLabel="Discard"
        busy={discarding}
        destructive
        onConfirm={() => void confirmDiscard()}
        onCancel={() => {
          if (!discarding) {
            setDiscardTarget(null)
            setDiscardError('')
          }
        }}
      />
    </section>
  )
}
