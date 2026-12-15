import { useEffect, useState } from 'react'

import { ApiError, errorMessage } from '../api/client'
import {
  createAdminInvite,
  getAdminAnalytics,
  getAdminRegistration,
  listAdminUsers,
  revokeAdminInvite,
  setRegistrationEnabled,
  updateAdminUserQuota,
  type AdminAnalytics,
  type AdminInvite,
  type AdminRegistration,
  type AdminUser,
} from '../api/admin'
import { formatBytes } from '../attachments/storage'
import { BackLink } from '../components/BackLink'
import { ErrorState, LoadingState } from '../components/PageState'
import { TrendChart } from '../components/TrendChart'
import { formatDateShort } from '../dates'
import { formatNumber, formatOdometer } from '../units'
import { useUnits } from '../units-context'

const MIB = 1024 * 1024

function quotaMb(bytes: number): string {
  return String(Math.round((bytes / MIB) * 10) / 10)
}

function lastSync(value: string | null): string {
  return value ? new Date(value).toLocaleString() : 'Never'
}

const INVITE_STATUS_LABEL: Record<AdminInvite['status'], string> = {
  active: 'Active',
  used: 'Used',
  revoked: 'Revoked',
}

function RegistrationPanel({
  registration,
  onChange,
}: {
  registration: AdminRegistration
  onChange: (registration: AdminRegistration) => void
}) {
  const [saving, setSaving] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [revoking, setRevoking] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [error, setError] = useState('')

  const toggle = async () => {
    setSaving(true)
    setError('')
    try {
      const state = await setRegistrationEnabled(
        !registration.registration_enabled,
      )
      onChange({
        ...registration,
        registration_enabled: state.registration_enabled,
      })
    } catch (toggleError) {
      setError(errorMessage(toggleError))
    } finally {
      setSaving(false)
    }
  }

  const generate = async () => {
    setGenerating(true)
    setError('')
    try {
      const invite = await createAdminInvite()
      onChange({
        ...registration,
        invites: [invite, ...registration.invites],
      })
    } catch (generateError) {
      setError(errorMessage(generateError))
    } finally {
      setGenerating(false)
    }
  }

  const revoke = async (invite: AdminInvite) => {
    setRevoking(invite.id)
    setError('')
    try {
      await revokeAdminInvite(invite.id)
      onChange({
        ...registration,
        invites: registration.invites.map((entry) =>
          entry.id === invite.id
            ? { ...entry, status: 'revoked', used_at: null }
            : entry,
        ),
      })
    } catch (revokeError) {
      setError(errorMessage(revokeError))
    } finally {
      setRevoking(null)
    }
  }

  const copy = async (invite: AdminInvite) => {
    setError('')
    try {
      await navigator.clipboard.writeText(invite.code)
      setCopied(invite.id)
      window.setTimeout(() => setCopied(null), 2000)
    } catch {
      setError('Could not copy the code. Select it and copy it manually.')
    }
  }

  return (
    <section className="panel admin-registration" aria-label="Registration">
      <div className="admin-registration__head">
        <div>
          <h2>Registration</h2>
          <p className="muted">
            {registration.registration_enabled
              ? 'New sign-ins create an account automatically.'
              : 'New sign-ins need a valid invite code before an account can sync.'}{' '}
            Existing accounts always sign in.
          </p>
        </div>
        <label className="admin-registration__toggle">
          <input
            type="checkbox"
            checked={registration.registration_enabled}
            onChange={() => void toggle()}
            disabled={saving}
          />
          <span>Allow new sign-ups</span>
        </label>
      </div>

      <div className="header-actions">
        <button
          type="button"
          className="button button--primary button--sm"
          onClick={() => void generate()}
          disabled={generating}
        >
          {generating ? 'Generating…' : 'Generate invite code'}
        </button>
      </div>

      {error ? (
        <p className="field__error" role="alert">
          {error}
        </p>
      ) : null}

      {registration.invites.length === 0 ? (
        <p className="muted">
          No invite codes yet. Generate one to invite someone while sign-ups
          are closed.
        </p>
      ) : (
        <ul className="invite-list" aria-label="Invite codes">
          {registration.invites.map((invite) => (
            <li key={invite.id} className="invite-row">
              <div className="invite-row__head">
                <code className="invite-row__code">{invite.code}</code>
                <span
                  className={`invite-status invite-status--${invite.status}`}
                >
                  {INVITE_STATUS_LABEL[invite.status]}
                </span>
              </div>
              <p className="invite-row__meta">
                Created {lastSync(invite.created_at)}
                {invite.created_by_email
                  ? ` by ${invite.created_by_email}`
                  : ''}
                {invite.used_at
                  ? ` · Used ${lastSync(invite.used_at)}${
                      invite.used_by_email ? ` by ${invite.used_by_email}` : ''
                    }`
                  : ''}
              </p>
              {invite.status === 'active' ? (
                <div className="header-actions">
                  <button
                    type="button"
                    className="button button--ghost button--sm"
                    onClick={() => void copy(invite)}
                  >
                    {copied === invite.id ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    className="button button--ghost button--sm"
                    onClick={() => void revoke(invite)}
                    disabled={revoking === invite.id}
                  >
                    {revoking === invite.id ? 'Revoking…' : 'Revoke'}
                  </button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function formatHours(seconds: number): string {
  return `${formatNumber(seconds / 3600, 1)} h`
}

function AdminAnalyticsPanel({ analytics }: { analytics: AdminAnalytics }) {
  const { units } = useUnits()
  const { totals, daily } = analytics
  const opensPoints = daily.map((day) => ({
    date: day.date,
    label: formatDateShort(day.date),
    value: day.opens,
  }))
  const hoursPoints = daily.map((day) => ({
    date: day.date,
    label: formatDateShort(day.date),
    value: Math.round((day.active_seconds / 3600) * 100) / 100,
  }))
  const userPoints = daily.map((day) => ({
    date: day.date,
    label: formatDateShort(day.date),
    value: day.active_users,
  }))

  return (
    <section className="panel admin-analytics" aria-label="Product analytics">
      <div className="admin-analytics__head">
        <div>
          <h2>Product analytics</h2>
          <p className="muted">
            Coarse usage from opted-in installs over the last{' '}
            {analytics.range_days} days. Active users counts signed-in accounts
            once each, or one per unsigned-in browser install. Account vehicles
            and local workspace snapshots are combined for cars and odometer.
          </p>
        </div>
      </div>

      <div
        className="admin-analytics__cards"
        role="list"
        aria-label="Analytics totals"
      >
        <div className="stat-card" role="listitem">
          <span className="stat-card__label">Opens</span>
          <span className="stat-card__value">
            {formatNumber(totals.opens, 0)}
          </span>
        </div>
        <div className="stat-card" role="listitem">
          <span className="stat-card__label">Hours used</span>
          <span className="stat-card__value">
            {formatHours(totals.active_seconds)}
          </span>
        </div>
        <div className="stat-card" role="listitem">
          <span className="stat-card__label">
            Active users ({analytics.range_days}d)
          </span>
          <span className="stat-card__value">
            {formatNumber(totals.active_users, 0)}
          </span>
        </div>
        <div className="stat-card" role="listitem">
          <span className="stat-card__label">Cars</span>
          <span className="stat-card__value">
            {formatNumber(totals.cars, 0)}
          </span>
        </div>
        <div className="stat-card" role="listitem">
          <span className="stat-card__label">Total odometer</span>
          <span className="stat-card__value">
            {formatOdometer(totals.odometer_km, units)}
          </span>
        </div>
      </div>

      <div className="admin-analytics__charts">
        <div className="panel admin-analytics__chart">
          <TrendChart
            title="Opens per day"
            points={opensPoints}
            variant="bar"
            formatTick={(value) => formatNumber(value, 0)}
            formatValue={(value) => `${formatNumber(value, 0)} opens`}
          />
        </div>
        <div className="panel admin-analytics__chart">
          <TrendChart
            title="Active hours per day"
            points={hoursPoints}
            variant="line"
            formatTick={(value) => formatNumber(value, value >= 1 ? 0 : 2)}
            formatValue={(value) => `${formatNumber(value, 2)} h`}
          />
        </div>
        <div className="panel admin-analytics__chart">
          <TrendChart
            title="Active users per day"
            points={userPoints}
            variant="line"
            formatTick={(value) => formatNumber(value, 0)}
            formatValue={(value) => `${formatNumber(value, 0)} users`}
          />
        </div>
      </div>
    </section>
  )
}

function AdminUserRow({
  user,
  onUpdated,
}: {
  user: AdminUser
  onUpdated: (user: AdminUser) => void
}) {
  const [value, setValue] = useState(() => quotaMb(user.attachment_quota_bytes))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const percent =
    user.attachment_quota_bytes > 0
      ? Math.round(
          (user.attachment_usage_bytes / user.attachment_quota_bytes) * 100,
        )
      : null

  const save = async () => {
    const megabytes = Number(value)
    if (!Number.isFinite(megabytes) || megabytes < 0) {
      setError('Enter a quota of 0 MB or more.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const updated = await updateAdminUserQuota(
        user.id,
        Math.round(megabytes * MIB),
      )
      onUpdated(updated)
      setValue(quotaMb(updated.attachment_quota_bytes))
    } catch (saveError) {
      setError(errorMessage(saveError))
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="admin-user">
      <div className="admin-user__identity">
        <strong>{user.email}</strong>
        <span className="muted">
          {user.display_name ?? 'No display name'}
          {user.is_admin ? ' · Administrator' : ''}
        </span>
      </div>
      <div className="admin-user__meta">
        <span>Last sync: {lastSync(user.last_sync_at)}</span>
        <span>{user.vehicle_count} vehicles</span>
        <span>
          {user.attachment_count} attachments ·{' '}
          {formatBytes(user.attachment_usage_bytes)}
          {percent !== null ? ` (${percent}% of quota)` : ''}
        </span>
      </div>
      <div className="admin-user__quota">
        <label className="field">
          <span>Quota (MB)</span>
          <input
            type="number"
            inputMode="decimal"
            min="0"
            step="any"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            aria-label={`Attachment quota for ${user.email} in MB`}
          />
        </label>
        <button
          type="button"
          className="button button--ghost button--sm"
          onClick={() => void save()}
          disabled={busy}
        >
          {busy ? 'Saving…' : 'Save quota'}
        </button>
      </div>
      {error ? (
        <p className="field__error" role="alert">
          {error}
        </p>
      ) : null}
    </li>
  )
}

/** Administrator-only account list and attachment quota editor (ADR 0025). */
export function AdminPage() {
  const [users, setUsers] = useState<AdminUser[] | null>(null)
  const [registration, setRegistration] = useState<AdminRegistration | null>(
    null,
  )
  const [analytics, setAnalytics] = useState<AdminAnalytics | null>(null)
  const [loading, setLoading] = useState(true)
  const [forbidden, setForbidden] = useState(false)
  const [error, setError] = useState('')

  const load = async () => {
    setLoading(true)
    setError('')
    try {
      const [body, registrationBody, analyticsBody] = await Promise.all([
        listAdminUsers(),
        getAdminRegistration(),
        getAdminAnalytics(),
      ])
      setUsers(body.items)
      setRegistration(registrationBody)
      setAnalytics(analyticsBody)
      setForbidden(false)
    } catch (loadError) {
      if (loadError instanceof ApiError && loadError.status === 403) {
        setForbidden(true)
      } else {
        setError(errorMessage(loadError))
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  return (
    <section className="page">
      <p className="breadcrumb">
        <BackLink to="/settings">← Back</BackLink>
      </p>

      <header className="page-header">
        <div>
          <p className="eyebrow">Administration</p>
          <h1>Administration</h1>
          <p className="subtitle">
            Usage analytics, registration, sync activity, and attachment
            quotas for everyone on this server.
          </p>
        </div>
        <div className="header-actions">
          <button
            type="button"
            className="button button--ghost button--sm"
            onClick={() => void load()}
            disabled={loading}
          >
            Refresh
          </button>
        </div>
      </header>

      {loading ? <LoadingState label="Reading accounts…" /> : null}

      {!loading && forbidden ? (
        <div className="empty-state">
          <h3>Administrator access required</h3>
          <p>
            Ask the owner to add your Clerk user ID to{' '}
            <code>ADMIN_USER_IDS</code> (shown as Account ID in Settings), or
            add your email to <code>ADMIN_EMAILS</code> when the sign-in token
            includes an email claim.
          </p>
        </div>
      ) : null}

      {!loading && !forbidden && error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : null}

      {!loading && !forbidden && !error && analytics ? (
        <AdminAnalyticsPanel analytics={analytics} />
      ) : null}

      {!loading && !forbidden && !error && registration ? (
        <RegistrationPanel
          registration={registration}
          onChange={setRegistration}
        />
      ) : null}

      {!loading && !forbidden && !error ? (
        <h2 className="admin-section-title">Accounts</h2>
      ) : null}

      {!loading && !forbidden && !error && users ? (
        users.length === 0 ? (
          <div className="empty-state">
            <h3>No accounts yet</h3>
            <p>Accounts appear here after their first sign-in or sync.</p>
          </div>
        ) : (
          <ul className="admin-users" aria-label="Accounts">
            {users.map((user) => (
              <AdminUserRow
                key={user.id}
                user={user}
                onUpdated={(updated) =>
                  setUsers((current) =>
                    (current ?? []).map((entry) =>
                      entry.id === updated.id ? updated : entry,
                    ),
                  )
                }
              />
            ))}
          </ul>
        )
      ) : null}
    </section>
  )
}
