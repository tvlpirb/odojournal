import {
  useEffect,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'

import { ApiError, errorMessage } from '../api/client'
import { useCreateFillUp, useFillUps, useUpdateFillUp, useVehicle } from '../api/queries'
import { type FillUp, type FillUpInput } from '../api/fill-ups'
import type { Vehicle } from '../api/vehicles'
import { useCurrency } from '../currency-context'
import { ErrorState, LoadingState } from '../components/PageState'
import { SegmentedControl } from '../components/SegmentedControl'
import { VehicleAvatar } from '../components/VehicleAvatar'
import { BackLink } from '../components/BackLink'
import { splitFilledAt, todayISO } from '../dates'
import { deriveLinkedValues, type LinkedField } from '../fillup-math'
import {
  convertDisplayToKilometers,
  convertDisplayToLiters,
  convertPricePerLiterToDisplay,
  convertPricePerUnitToLiter,
  formatOdometer,
  odometerToInput,
  odometerUnitLabel,
  volumeToInput,
  volumeUnitLabel,
  type UnitSystem,
} from '../units'
import { useUnits } from '../units-context'

type Mode = 'create' | 'edit'
type EntryMode = 'odometer' | 'distance'

type FormValues = {
  date: string
  time: string
  mode: EntryMode
  odometer: string
  distance: string
  volume: string
  price: string
  total: string
  is_partial: boolean
  station: string
  notes: string
}

const EMPTY: FormValues = {
  date: '',
  time: '',
  mode: 'odometer',
  odometer: '',
  distance: '',
  volume: '',
  price: '',
  total: '',
  is_partial: false,
  station: '',
  notes: '',
}

const FIELD_IDS: Record<keyof FormValues, string> = {
  date: 'fillup-date',
  time: 'fillup-time',
  mode: 'fillup-mode',
  odometer: 'fillup-odometer',
  distance: 'fillup-distance',
  volume: 'fillup-volume',
  price: 'fillup-price',
  total: 'fillup-total',
  is_partial: 'fillup-partial',
  station: 'fillup-station',
  notes: 'fillup-notes',
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals
  return Math.round(value * factor) / factor
}

function numberToInput(value: number, decimals: number): string {
  if (Number.isInteger(value)) {
    return String(value)
  }
  return value.toFixed(decimals).replace(/\.?0+$/, '')
}

function nowTime(): string {
  const now = new Date()
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
}

function focusFirstError(errors: Record<string, string>): void {
  const first = Object.keys(errors)[0]
  if (!first) {
    return
  }
  const id = FIELD_IDS[first as keyof FormValues]
  if (id) {
    setTimeout(() => document.getElementById(id)?.focus(), 0)
  }
}

function previousFillUp(
  fillUps: FillUp[],
  filledAt: string,
  editing?: FillUp,
): FillUp | null {
  const ordered = [...fillUps].sort((a, b) =>
    a.filled_at === b.filled_at
      ? a.odometer_km - b.odometer_km
      : a.filled_at < b.filled_at
        ? -1
        : 1,
  )
  const candidates = ordered.filter(
    (entry) =>
      entry.id !== editing?.id &&
      (filledAt === '' || entry.filled_at < filledAt),
  )
  return candidates.length > 0 ? candidates[candidates.length - 1] : null
}

/** The odometer a new entry builds on: the previous fill-up, or the vehicle's start. */
function previousOdometerKm(
  fillUps: FillUp[],
  vehicle: Vehicle | null,
  filledAt: string,
  editing?: FillUp,
): number | null {
  return (
    previousFillUp(fillUps, filledAt, editing)?.odometer_km ??
    vehicle?.starting_odometer_km ??
    null
  )
}

function toValues(fillUp: FillUp, units: UnitSystem): FormValues {
  const { date, time } = splitFilledAt(fillUp.filled_at)
  const pricePerUnit = convertPricePerLiterToDisplay(fillUp.price_per_liter, units)
  const total = fillUp.volume_l * fillUp.price_per_liter
  return {
    date,
    time,
    mode: 'odometer',
    odometer: odometerToInput(fillUp.odometer_km, units),
    distance: '',
    volume: volumeToInput(fillUp.volume_l, units),
    price: numberToInput(pricePerUnit, 3),
    total: numberToInput(total, 2),
    is_partial: fillUp.is_partial,
    station: fillUp.station ?? '',
    notes: fillUp.notes ?? '',
  }
}

function validateField(
  field: keyof FormValues,
  values: FormValues,
  baseKm: number | null,
  units: UnitSystem,
  allowOutOfOrder = false,
): string {
  const today = todayISO()
  switch (field) {
    case 'date':
      if (!values.date.trim()) {
        return 'Date is required.'
      }
      if (values.date > today) {
        return 'Date cannot be in the future.'
      }
      return ''
    case 'time':
      if (!values.time.trim()) {
        return 'Time is required.'
      }
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(values.time.trim())) {
        return 'Enter a valid time (HH:MM).'
      }
      if (values.date === today && values.time > nowTime()) {
        return 'Time cannot be in the future.'
      }
      return ''
    case 'odometer': {
      const odometer = Number(values.odometer)
      if (!values.odometer.trim()) {
        return 'Odometer is required.'
      }
      if (!Number.isFinite(odometer) || odometer < 0) {
        return 'Enter an odometer of 0 or greater.'
      }
      // A quarantined entry may not fit the log yet. The server revalidates
      // the whole sequence, so only the client-side ordering comparison is
      // skipped here; finite and non-negative checks stay.
      if (
        !allowOutOfOrder &&
        baseKm !== null &&
        convertDisplayToKilometers(odometer, units) <= baseKm
      ) {
        return `Odometer must be greater than ${formatOdometer(baseKm, units)}.`
      }
      return ''
    }
    case 'distance': {
      const distance = Number(values.distance)
      if (!values.distance.trim()) {
        return 'Distance is required.'
      }
      if (!Number.isFinite(distance) || distance <= 0) {
        return 'Enter a distance greater than 0.'
      }
      return ''
    }
    case 'volume': {
      const volume = Number(values.volume)
      if (!values.volume.trim()) {
        return 'Volume is required.'
      }
      if (!Number.isFinite(volume) || volume <= 0) {
        return 'Enter a volume greater than 0.'
      }
      return ''
    }
    case 'price': {
      const price = Number(values.price)
      if (!values.price.trim()) {
        return 'Price is required.'
      }
      if (!Number.isFinite(price) || price <= 0) {
        return 'Enter a price greater than 0.'
      }
      return ''
    }
    case 'station':
      if (values.station.trim().length > 80) {
        return 'Station must be 80 characters or fewer.'
      }
      return ''
    case 'notes':
      if (values.notes.trim().length > 2000) {
        return 'Notes must be 2000 characters or fewer.'
      }
      return ''
    default:
      return ''
  }
}

function validateAll(
  values: FormValues,
  baseKm: number | null,
  units: UnitSystem,
  allowOutOfOrder = false,
): Record<string, string> {
  const errors: Record<string, string> = {}
  const fields: Array<keyof FormValues> = [
    'date',
    'time',
    values.mode === 'odometer' ? 'odometer' : 'distance',
    'volume',
    'price',
    'station',
    'notes',
  ]
  for (const field of fields) {
    const message = validateField(
      field,
      values,
      baseKm,
      units,
      allowOutOfOrder,
    )
    if (message) {
      errors[field] = message
    }
  }
  return errors
}

function toPayload(
  values: FormValues,
  baseKm: number | null,
  units: UnitSystem,
): FillUpInput {
  let odometerKm: number
  if (values.mode === 'odometer') {
    odometerKm = round(convertDisplayToKilometers(Number(values.odometer), units), 1)
  } else {
    odometerKm = round(
      (baseKm ?? 0) + convertDisplayToKilometers(Number(values.distance), units),
      1,
    )
  }

  return {
    filled_at: `${values.date}T${values.time}:00`,
    odometer_km: odometerKm,
    volume_l: round(convertDisplayToLiters(Number(values.volume), units), 2),
    price_per_liter: round(
      convertPricePerUnitToLiter(Number(values.price), units),
      4,
    ),
    is_partial: values.is_partial,
    station: values.station.trim() || null,
    notes: values.notes.trim() || null,
  }
}

type FieldProps = {
  id: string
  label: string
  required?: boolean
  error?: string
  valid?: boolean
  hint?: string
  full?: boolean
  children: ReactNode
}

function Field({ id, label, required, error, valid, hint, full, children }: FieldProps) {
  return (
    <div
      className={`field${full ? ' field--full' : ''}${
        error ? ' field--invalid' : ''
      }${valid ? ' field--valid' : ''}`}
    >
      <label htmlFor={id}>
        {label}
        {required ? <span aria-hidden="true"> *</span> : null}
      </label>
      {children}
      {hint ? <p className="field__hint">{hint}</p> : null}
      {error ? (
        <p className="field__error" id={`${id}-error`} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  )
}

export function FillUpFormPage({ mode }: { mode: Mode }) {
  const isEdit = mode === 'edit'
  const { vehicleId, fillUpId } = useParams()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const fromSync = searchParams.get('from') === 'sync'
  const { units } = useUnits()
  const { symbol } = useCurrency()

  const vehicleQuery = useVehicle(vehicleId)
  // The form needs quarantined entries too: it derives the previous odometer
  // and must be able to open an entry that is awaiting review.
  const fillUpsQuery = useFillUps(vehicleId, { includeQuarantined: true })
  const vehicle = vehicleQuery.data ?? null
  const fillUps = fillUpsQuery.data ?? []

  const [values, setValues] = useState<FormValues>(EMPTY)
  const [derivedField, setDerivedField] = useState<LinkedField | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [validFields, setValidFields] = useState<Record<string, boolean>>({})
  const [formError, setFormError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const createMutation = useCreateFillUp(vehicleId ?? '')
  const updateMutation = useUpdateFillUp(vehicleId ?? '', fillUpId ?? '')

  const editing = isEdit
    ? (fillUps.find((entry) => entry.id === fillUpId) ?? null)
    : null
  const quarantined = Boolean(isEdit && editing?.quarantined_at)
  const quarantineReason =
    editing?.quarantine_reason ?? 'Out of odometer order.'
  const loading = vehicleQuery.isPending || fillUpsQuery.isPending
  const loadError = vehicleQuery.isError
    ? errorMessage(vehicleQuery.error)
    : fillUpsQuery.isError
      ? errorMessage(fillUpsQuery.error)
      : isEdit && !loading && !editing
        ? 'Fill-up not found.'
        : ''

  // Sync freshly-loaded data into the editable form state once it is ready.
  // oxlint-disable react/set-state-in-effect
  useEffect(() => {
    if (loading || loadError) {
      return
    }
    setDerivedField(null)
    if (isEdit && editing) {
      setValues(toValues(editing, units))
    } else if (!isEdit) {
      const date = todayISO()
      const time = nowTime()
      const previous = previousFillUp(fillUps, `${date}T${time}:00`)
      setValues({
        ...EMPTY,
        date,
        time,
        station: previous?.station ?? '',
        price: previous
          ? numberToInput(
              convertPricePerLiterToDisplay(previous.price_per_liter, units),
              3,
            )
          : '',
      })
    }
    // Fill-ups are read only when loading finishes; refetches while editing
    // must not overwrite the form.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, loadError, isEdit, editing, units])
  // oxlint-enable react/set-state-in-effect

  const entryAt =
    values.date && values.time
      ? `${values.date}T${values.time}:00`
      : (editing?.filled_at ?? '')
  const baseKm =
    !loading && !loadError
      ? previousOdometerKm(fillUps, vehicle, entryAt, editing ?? undefined)
      : null
  const distanceEnabled = baseKm !== null

  const applyValue = (next: FormValues) => {
    setValues(next)
    setFieldErrors((current) => {
      const copy = { ...current }
      for (const key of Object.keys(copy)) {
        if (
          copy[key] &&
          !validateField(
            key as keyof FormValues,
            next,
            baseKm,
            units,
            quarantined,
          )
        ) {
          delete copy[key]
        }
      }
      return copy
    })
  }

  const markField = (field: keyof FormValues, next: FormValues) => {
    const error = validateField(field, next, baseKm, units, quarantined)
    setFieldErrors((current) => {
      const copy = { ...current }
      if (error) {
        copy[field] = error
      } else {
        delete copy[field]
      }
      return copy
    })
    setValidFields((current) => {
      const copy = { ...current }
      if (!error && String(next[field] ?? '').trim() !== '') {
        copy[field] = true
      } else {
        delete copy[field]
      }
      return copy
    })
  }

  const handleChange =
    (field: keyof FormValues) =>
    (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const next = { ...values, [field]: event.target.value }
      applyValue(next)
      markField(field, next)
    }

  const handleLinkedChange =
    (field: LinkedField) => (event: ChangeEvent<HTMLInputElement>) => {
      const result = deriveLinkedValues(
        { volume: values.volume, price: values.price, total: values.total },
        field,
        event.target.value,
        derivedField,
      )
      setDerivedField(result.derivedField)
      const next = {
        ...values,
        volume: result.values.volume,
        price: result.values.price,
        total: result.values.total,
      }
      applyValue(next)
      markField(field, next)
    }

  const switchMode = (nextMode: EntryMode) => {
    setValues((current) => ({ ...current, mode: nextMode }))
    setFieldErrors((current) => {
      const copy = { ...current }
      delete copy.odometer
      delete copy.distance
      return copy
    })
    setValidFields((current) => {
      const copy = { ...current }
      delete copy.odometer
      delete copy.distance
      return copy
    })
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const errors = validateAll(values, baseKm, units, quarantined)
    setFieldErrors(errors)
    setValidFields({})
    setFormError('')
    if (Object.keys(errors).length > 0) {
      focusFirstError(errors)
      return
    }

    if (!vehicleId) {
      return
    }

    setSubmitting(true)
    try {
      const payload = toPayload(values, baseKm, units)
      if (isEdit && fillUpId) {
        await updateMutation.mutateAsync(payload)
      } else {
        await createMutation.mutateAsync(payload)
      }
      // A quarantined row keeps its server-owned flag until the push result.
      // Return to review rather than implying the correction already cleared
      // it; `?from=sync` also returns there even for a normal row.
      if (fromSync || quarantined) {
        navigate('/sync', { replace: true, viewTransition: true })
      } else {
        navigate(`/vehicles/${vehicleId}`, { replace: true, viewTransition: true })
      }
    } catch (submitError) {
      if (submitError instanceof ApiError) {
        setFieldErrors(submitError.fieldErrors)
        setFormError(submitError.detail)
        focusFirstError(submitError.fieldErrors)
      } else {
        setFormError(errorMessage(submitError))
      }
    } finally {
      setSubmitting(false)
    }
  }

  if (loading) {
    return <LoadingState label="Loading fill-up…" />
  }

  // Correcting from review returns to review; the normal route returns to the
  // vehicle log.
  const backTo = fromSync ? '/sync' : `/vehicles/${vehicleId ?? ''}`

  if (loadError) {
    return (
      <section className="page">
        <p className="breadcrumb">
          <BackLink to={backTo}>← Back</BackLink>
        </p>
        <ErrorState message={loadError} />
      </section>
    )
  }
  const odometerLabel = odometerUnitLabel(units)
  const volumeLabel = volumeUnitLabel(units)

  return (
    <section className="page">
      <p className="breadcrumb">
        <BackLink to={backTo}>← Back</BackLink>
      </p>

      <header className="page-header">
        <div>
          <p className="eyebrow">Fill-up</p>
          <h1>{isEdit ? 'Edit fill-up' : 'Add fill-up'}</h1>
          {vehicle ? (
            <p className="fillup-vehicle">
              <VehicleAvatar vehicle={vehicle} size="sm" />
              <span>
                {vehicle.name}
                {vehicle.make || vehicle.model
                  ? ` · ${[vehicle.make, vehicle.model].filter(Boolean).join(' ')}`
                  : ''}
              </span>
            </p>
          ) : null}
        </div>
        <button
          type="submit"
          form="fillup-form"
          className="button button--primary"
          disabled={submitting}
        >
          ✓ Save
        </button>
      </header>

      {quarantined ? (
        <div className="quarantine-callout" role="status">
          <p>
            <strong>This fill-up is quarantined:</strong> {quarantineReason}
          </p>
          <p className="muted">
            It stays out of totals and charts until it fits the log. Change the
            date or odometer, or discard it from{' '}
            <Link to="/sync">Sync</Link>.
          </p>
          <p className="muted">
            You can save other corrections first; the server rechecks the whole
            log.
          </p>
        </div>
      ) : null}

      {formError ? (
        <div className="alert" role="alert">
          {formError}
        </div>
      ) : null}

      <form
        id="fillup-form"
        className="panel form"
        noValidate
        onSubmit={(event) => void handleSubmit(event)}
      >
        <div className="field-grid">
          <Field
            id="fillup-mode"
            label="Entry"
            full
            hint={
              baseKm !== null
                ? `Last known odometer: ${formatOdometer(baseKm, units)}`
                : 'Enter the full odometer for your first fill-up.'
            }
          >
            <SegmentedControl
              role="group"
              ariaLabel="Entry mode"
              value={values.mode}
              onChange={switchMode}
              options={[
                { value: 'odometer', label: 'Odometer' },
                {
                  value: 'distance',
                  label: 'Distance driven',
                  disabled: !distanceEnabled,
                },
              ]}
            />
          </Field>

          {values.mode === 'odometer' ? (
            <Field
              id="fillup-odometer"
              label={`Odometer (${odometerLabel})`}
              required
              error={fieldErrors.odometer}
              valid={validFields.odometer}
            >
              <input
                id="fillup-odometer"
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                value={values.odometer}
                onChange={handleChange('odometer')}
                aria-invalid={Boolean(fieldErrors.odometer)}
                aria-describedby={
                  fieldErrors.odometer ? 'fillup-odometer-error' : undefined
                }
              />
            </Field>
          ) : (
            <Field
              id="fillup-distance"
              label={`Distance driven (${odometerLabel})`}
              required
              error={fieldErrors.distance}
              valid={validFields.distance}
            >
              <input
                id="fillup-distance"
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                value={values.distance}
                onChange={handleChange('distance')}
                aria-invalid={Boolean(fieldErrors.distance)}
                aria-describedby={
                  fieldErrors.distance ? 'fillup-distance-error' : undefined
                }
              />
            </Field>
          )}

          <div className="linked-fields">
            <Field
              id="fillup-volume"
              label={`Volume (${volumeLabel})`}
              required
              error={fieldErrors.volume}
              valid={validFields.volume}
            >
              <input
                id="fillup-volume"
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                value={values.volume}
                onChange={handleLinkedChange('volume')}
                aria-invalid={Boolean(fieldErrors.volume)}
                aria-describedby={
                  fieldErrors.volume ? 'fillup-volume-error' : undefined
                }
              />
            </Field>

            <Field
              id="fillup-price"
              label={`Price (${symbol}/${volumeLabel})`}
              required
              error={fieldErrors.price}
              valid={validFields.price}
            >
              <input
                id="fillup-price"
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                placeholder={`${symbol} /${volumeLabel}`}
                value={values.price}
                onChange={handleLinkedChange('price')}
                aria-invalid={Boolean(fieldErrors.price)}
                aria-describedby={
                  fieldErrors.price ? 'fillup-price-error' : undefined
                }
              />
            </Field>

            <Field id="fillup-total" label="Total cost" full>
              <input
                id="fillup-total"
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                placeholder={`${symbol}0.00`}
                value={values.total}
                onChange={handleLinkedChange('total')}
              />
            </Field>
          </div>

          <Field id="fillup-date" label="Date" required error={fieldErrors.date} valid={validFields.date}>
            <input
              id="fillup-date"
              type="date"
              value={values.date}
              max={todayISO()}
              onChange={handleChange('date')}
              aria-invalid={Boolean(fieldErrors.date)}
              aria-describedby={fieldErrors.date ? 'fillup-date-error' : undefined}
            />
          </Field>

          <Field id="fillup-time" label="Time" required error={fieldErrors.time} valid={validFields.time}>
            <input
              id="fillup-time"
              type="time"
              value={values.time}
              onChange={handleChange('time')}
              aria-invalid={Boolean(fieldErrors.time)}
              aria-describedby={fieldErrors.time ? 'fillup-time-error' : undefined}
            />
          </Field>

          <Field id="fillup-partial" label="Tank" full>
            <label className="switch">
              <input
                id="fillup-partial"
                type="checkbox"
                checked={values.is_partial}
                onChange={(event) =>
                  setValues((current) => ({
                    ...current,
                    is_partial: event.target.checked,
                  }))
                }
              />
              <span>This was a partial fill</span>
            </label>
          </Field>

          <Field id="fillup-station" label="Station" error={fieldErrors.station} valid={validFields.station}>
            <input
              id="fillup-station"
              value={values.station}
              onChange={handleChange('station')}
              autoComplete="off"
              aria-invalid={Boolean(fieldErrors.station)}
              aria-describedby={
                fieldErrors.station ? 'fillup-station-error' : undefined
              }
            />
          </Field>

          <Field id="fillup-notes" label="Notes" error={fieldErrors.notes} valid={validFields.notes} full>
            <textarea
              id="fillup-notes"
              rows={3}
              value={values.notes}
              onChange={handleChange('notes')}
              aria-invalid={Boolean(fieldErrors.notes)}
              aria-describedby={
                fieldErrors.notes ? 'fillup-notes-error' : undefined
              }
            />
          </Field>
        </div>

        <div className="form-actions">
          <BackLink className="button button--ghost" to={backTo}>
            Cancel
          </BackLink>
          <button
            type="submit"
            className="button button--primary"
            disabled={submitting}
          >
            {submitting ? 'Saving…' : 'Save fill-up'}
          </button>
        </div>
      </form>
    </section>
  )
}
