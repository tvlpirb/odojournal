import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'

import { errorMessage } from '../api/client'
import { listFillUps, listMaintenance } from '../data/repository'
import {
  useArchiveVehicle,
  useDeleteVehicle,
  useRestoreVehicle,
  useVehicle,
  useVehicleAttachments,
} from '../api/queries'
import { AttachmentsDialog } from '../attachments/AttachmentsDialog'
import { formatBytes } from '../attachments/storage'
import { ConfirmDialog } from '../components/ConfirmDialog'
import { Modal } from '../components/Modal'
import { SegmentedControl } from '../components/SegmentedControl'
import { FillUpList } from '../components/FillUpList'
import { MaintenanceList } from '../components/MaintenanceList'
import { MaintenanceSchedule } from '../components/MaintenanceSchedule'
import { ErrorState, LoadingState } from '../components/PageState'
import { BackLink } from '../components/BackLink'
import { SyncReviewBanner } from '../components/SyncReviewBanner'
import { VehicleAvatar } from '../components/VehicleAvatar'
import { VehicleReminderSummary } from '../components/VehicleReminderSummary'
import { useCurrency } from '../currency-context'
import { loadEconomyUnit } from '../economy'
import { serializeVehicleCsv } from '../import-export/csv'
import { downloadTextFile } from '../import-export/download'
import {
  buildFuelLogReport,
  buildServiceHistoryReport,
} from '../reports/vehicle-reports'
import { formatOdometer } from '../units'
import { useUnits } from '../units-context'

type Dialog = 'archive' | 'delete' | null
type LogTab = 'fuel' | 'maintenance'
type MaintenanceView = 'history' | 'schedule'
type Exporting = 'csv' | 'fuel-pdf' | 'service-pdf' | null

function logTabKey(vehicleId: string | undefined): string {
  return `odojournal.vehicleLogTab.${vehicleId ?? 'unknown'}`
}

function loadLogTab(vehicleId: string | undefined): LogTab {
  try {
    return sessionStorage.getItem(logTabKey(vehicleId)) === 'maintenance'
      ? 'maintenance'
      : 'fuel'
  } catch {
    return 'fuel'
  }
}

function saveLogTab(vehicleId: string | undefined, tab: LogTab): void {
  try {
    sessionStorage.setItem(logTabKey(vehicleId), tab)
  } catch {
    // A blocked storage API should not break navigation.
  }
}

function maintenanceViewKey(vehicleId: string | undefined): string {
  return `odojournal.vehicleMaintenanceView.${vehicleId ?? 'unknown'}`
}

function loadMaintenanceView(vehicleId: string | undefined): MaintenanceView {
  try {
    return sessionStorage.getItem(maintenanceViewKey(vehicleId)) === 'schedule'
      ? 'schedule'
      : 'history'
  } catch {
    return 'history'
  }
}

function saveMaintenanceView(
  vehicleId: string | undefined,
  view: MaintenanceView,
): void {
  try {
    sessionStorage.setItem(maintenanceViewKey(vehicleId), view)
  } catch {
    // A blocked storage API should not break navigation.
  }
}

export function VehicleDetailPage() {
  const { vehicleId } = useParams()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { units } = useUnits()
  const { symbol } = useCurrency()

  const vehicleQuery = useVehicle(vehicleId)
  const vehicle = vehicleQuery.data ?? null

  const archiveMutation = useArchiveVehicle(vehicleId ?? '')
  const restoreMutation = useRestoreVehicle(vehicleId ?? '')
  const deleteMutation = useDeleteVehicle(vehicleId ?? '')

  const [dialog, setDialog] = useState<Dialog>(null)
  const [logTab, setLogTab] = useState<LogTab>(() => {
    const requested = searchParams.get('log')
    if (requested === 'maintenance' || requested === 'fuel') {
      return requested
    }
    return loadLogTab(vehicleId)
  })
  const [maintenanceView, setMaintenanceView] = useState<MaintenanceView>(
    () =>
      searchParams.get('service')
        ? 'schedule'
        : loadMaintenanceView(vehicleId),
  )
  const [exporting, setExporting] = useState<Exporting>(null)
  const [exportError, setExportError] = useState('')
  const [pdfDialogOpen, setPdfDialogOpen] = useState(false)
  const [documentsOpen, setDocumentsOpen] = useState(false)
  const attachmentsQuery = useVehicleAttachments(vehicleId)
  const vehicleDocuments = (attachmentsQuery.data ?? []).filter(
    (attachment) =>
      attachment.entity_type === 'vehicle' &&
      attachment.entity_id === vehicleId,
  )

  const busy =
    archiveMutation.isPending ||
    restoreMutation.isPending ||
    deleteMutation.isPending
  const actionError =
    archiveMutation.error ?? restoreMutation.error ?? deleteMutation.error

  if (!vehicleId) {
    return (
      <section className="page">
        <p className="breadcrumb">
          <BackLink to="/vehicles">← Back</BackLink>
        </p>
        <ErrorState message="Vehicle not found." />
      </section>
    )
  }

  if (vehicleQuery.isPending) {
    return <LoadingState label="Loading vehicle…" />
  }

  if (vehicleQuery.isError || !vehicle) {
    return (
      <section className="page">
        <p className="breadcrumb">
          <BackLink to="/vehicles">← Back</BackLink>
        </p>
        <ErrorState
          message={errorMessage(vehicleQuery.error)}
          onRetry={() => void vehicleQuery.refetch()}
        />
      </section>
    )
  }

  const confirmArchive = () => {
    archiveMutation.mutate(undefined, { onSuccess: () => setDialog(null) })
  }

  const restore = () => {
    restoreMutation.mutate(undefined, { onSuccess: () => setDialog(null) })
  }

  const confirmDelete = () => {
    deleteMutation.mutate(undefined, {
      onSuccess: () => navigate('/vehicles', { replace: true, viewTransition: true }),
    })
  }

  const exportVehicle = async () => {
    setExporting('csv')
    setExportError('')
    try {
      const fillUps = await listFillUps(vehicle.id, { includeQuarantined: true })
      const slug =
        vehicle.name
          .replace(/[^a-z0-9]+/gi, '-')
          .replace(/^-+|-+$/g, '')
          .toLowerCase() || 'vehicle'
      downloadTextFile(`${slug}.csv`, serializeVehicleCsv({ vehicle, fillUps }))
    } catch (error) {
      setExportError(errorMessage(error))
    } finally {
      setExporting(null)
    }
  }

  const exportPdf = async (kind: 'fuel' | 'service') => {
    setPdfDialogOpen(false)
    setExporting(kind === 'fuel' ? 'fuel-pdf' : 'service-pdf')
    setExportError('')
    try {
      const options = {
        units,
        symbol,
        economyUnit: loadEconomyUnit(units),
      }
      if (kind === 'fuel') {
        const fillUps = await listFillUps(vehicle.id)
        const report = buildFuelLogReport(vehicle, fillUps)
        const { downloadFuelLogPdf } = await import('../reports/report-pdf')
        await downloadFuelLogPdf(report, options)
      } else {
        const records = await listMaintenance(vehicle.id)
        const report = buildServiceHistoryReport(vehicle, records)
        const { downloadServiceHistoryPdf } = await import(
          '../reports/report-pdf'
        )
        await downloadServiceHistoryPdf(report, options)
      }
    } catch (error) {
      setExportError(errorMessage(error))
    } finally {
      setExporting(null)
    }
  }

  return (
    <section className="page">
      <p className="breadcrumb">
        <BackLink to="/vehicles">← Back</BackLink>
      </p>

      {actionError ? (
        <div className="alert" role="alert">
          {errorMessage(actionError)}
        </div>
      ) : null}

      {exportError ? (
        <div className="alert" role="alert">
          {exportError}
        </div>
      ) : null}

      <header className="detail-header">
        <VehicleAvatar vehicle={vehicle} size="lg" />
        <div>
          <h1>{vehicle.name}</h1>
          <p className="subtitle">
            {vehicle.make} {vehicle.model} · {vehicle.year}
          </p>
          {vehicle.archived_at ? <span className="badge">Archived</span> : null}
        </div>
        <div className="detail-actions">
          <Link
            className="button button--ghost"
            to={`/vehicles/${vehicle.id}/edit`}
            viewTransition
          >
            Edit
          </Link>
          {!vehicle.archived_at ? (
            <Link
              className="button button--primary"
              to={`/vehicles/${vehicle.id}/maintenance/new`}
              data-walkthrough="vehicle-log-service"
              viewTransition
            >
              Log service
            </Link>
          ) : null}
          <Link
            className="button button--ghost"
            to={`/vehicles/${vehicle.id}/diagram`}
            viewTransition
          >
            Service map
          </Link>
          <Link
            className="button button--ghost"
            to={`/vehicles/${vehicle.id}/stats`}
            viewTransition
          >
            Statistics
          </Link>
          <button
            type="button"
            className="button button--ghost"
            onClick={() => setPdfDialogOpen(true)}
            disabled={exporting !== null}
          >
            {exporting === 'fuel-pdf' || exporting === 'service-pdf'
              ? 'Preparing PDF…'
              : 'Export PDF'}
          </button>
          <button
            type="button"
            className="button button--ghost"
            onClick={() => void exportVehicle()}
            disabled={exporting !== null}
          >
            {exporting === 'csv' ? 'Exporting…' : 'Export CSV'}
          </button>
          {vehicle.archived_at ? (
            <>
              <button
                type="button"
                className="button button--ghost"
                onClick={restore}
                disabled={busy}
              >
                Restore
              </button>
              <button
                type="button"
                className="button button--danger"
                onClick={() => setDialog('delete')}
                disabled={busy}
              >
                Delete permanently
              </button>
            </>
          ) : (
            <button
              type="button"
              className="button button--ghost"
              onClick={() => setDialog('archive')}
              disabled={busy}
            >
              Archive
            </button>
          )}
        </div>
      </header>

      <SyncReviewBanner vehicleId={vehicle.id} />

      <dl className="detail-grid">
        <div>
          <dt>License plate</dt>
          <dd>
            {vehicle.license_plate ? (
              <span className="plate">{vehicle.license_plate}</span>
            ) : (
              '—'
            )}
          </dd>
        </div>
        <div>
          <dt>Starting odometer</dt>
          <dd className="readout">
            {formatOdometer(vehicle.starting_odometer_km, units)}
          </dd>
        </div>
        <div className="detail-grid__wide">
          <dt>Notes</dt>
          <dd>{vehicle.notes ?? '—'}</dd>
        </div>
      </dl>

      <section className="panel vehicle-documents">
        <header className="vehicle-documents__header">
          <h2>Documents</h2>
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
              className="button button--ghost button--sm"
              onClick={() => setDocumentsOpen(true)}
            >
              {vehicle.archived_at ? 'View documents' : 'Add or manage'}
            </button>
          </div>
        </header>
        <p className="muted">
          Registration, insurance, inspection, and other vehicle files. Stored
          on this device only and included in a backup.
        </p>
        {vehicleDocuments.length === 0 ? (
          <p className="muted">No vehicle documents yet.</p>
        ) : (
          <ul className="attachment-list">
            {vehicleDocuments.map((attachment) => (
              <li className="attachment-row" key={attachment.id}>
                <button
                  type="button"
                  className="attachment-row__open"
                  onClick={() => setDocumentsOpen(true)}
                >
                  <span className="attachment-row__text">
                    <span className="attachment-row__title">
                      {attachment.caption ?? attachment.filename}
                    </span>
                    <span className="muted">
                      {attachment.kind} · {formatBytes(attachment.size_bytes)}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <VehicleReminderSummary vehicle={vehicle} />

      <SegmentedControl
        className="vehicle-logs"
        ariaLabel="Vehicle log"
        value={logTab}
        onChange={(tab) => {
          setLogTab(tab)
          saveLogTab(vehicleId, tab)
        }}
        options={[
          { value: 'fuel', label: 'Mileage log' },
          { value: 'maintenance', label: 'Maintenance' },
        ]}
      />

      {logTab === 'fuel' ? (
        <FillUpList vehicle={vehicle} />
      ) : (
        <>
          <SegmentedControl
            className="maintenance-views"
            ariaLabel="Maintenance view"
            role="group"
            value={maintenanceView}
            onChange={(view) => {
              setMaintenanceView(view)
              saveMaintenanceView(vehicleId, view)
            }}
            options={[
              { value: 'history', label: 'Service history' },
              { value: 'schedule', label: 'Schedule' },
            ]}
          />
          {maintenanceView === 'schedule' ? (
            <MaintenanceSchedule
              vehicle={vehicle}
              highlightService={searchParams.get('service')}
            />
          ) : (
            <MaintenanceList vehicle={vehicle} />
          )}
        </>
      )}

      <ConfirmDialog
        open={dialog === 'archive'}
        title={`Archive ${vehicle.name}?`}
        message="The vehicle will be hidden from the active list. You can restore it from the archived list."
        confirmLabel="Archive"
        busy={busy}
        onConfirm={confirmArchive}
        onCancel={() => setDialog(null)}
      />
      <ConfirmDialog
        open={dialog === 'delete'}
        title={`Permanently delete ${vehicle.name}?`}
        message="Its fill-ups, maintenance records, and trips will also be permanently deleted. This cannot be undone."
        confirmLabel="Delete permanently"
        busy={busy}
        destructive
        onConfirm={confirmDelete}
        onCancel={() => setDialog(null)}
      />

      <AttachmentsDialog
        open={documentsOpen}
        onClose={() => setDocumentsOpen(false)}
        vehicleId={vehicle.id}
        entityType="vehicle"
        entityId={vehicle.id}
        entityLabel={vehicle.name}
        defaultKind="document"
        readOnly={Boolean(vehicle.archived_at)}
      />

      <Modal
        open={pdfDialogOpen}
        title="Export PDF"
        onClose={() => setPdfDialogOpen(false)}
      >
        <p className="muted">
          Download a buyer-ready history for {vehicle.name}. Attachments and
          receipts are not included in this version.
        </p>
        <div className="export-pdf-options">
          <button
            type="button"
            className="export-pdf-option"
            onClick={() => void exportPdf('fuel')}
          >
            <strong>Fuel log</strong>
            <span>Fill-ups, mileage, fuel use, costs, and economy.</span>
          </button>
          <button
            type="button"
            className="export-pdf-option"
            onClick={() => void exportPdf('service')}
          >
            <strong>Service history</strong>
            <span>Services, vendors, totals, line items, and notes.</span>
          </button>
        </div>
      </Modal>
    </section>
  )
}
