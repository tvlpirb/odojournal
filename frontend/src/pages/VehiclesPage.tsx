import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useLocation } from 'react-router-dom'

import { errorMessage } from '../api/client'
import { queryKeys, useVehicles } from '../api/queries'
import { ErrorState, LoadingState } from '../components/PageState'
import { SearchLink } from '../components/SearchLink'
import { SegmentedControl } from '../components/SegmentedControl'
import { VehicleAvatar } from '../components/VehicleAvatar'
import { VehicleStatusBadge } from '../components/VehicleStatusBadge'
import { formatDate } from '../dates'
import {
  saveActiveVehicleId,
  saveVisibleVehicleOrder,
} from '../vehicle-order'

type Filter = 'active' | 'archived'

export function VehiclesPage() {
  const location = useLocation()
  const queryClient = useQueryClient()
  const notice = (location.state as { notice?: string } | null)?.notice
  const [filter, setFilter] = useState<Filter>('active')
  const [reordering, setReordering] = useState(false)
  const query = useVehicles(filter)
  const vehicles = query.data ?? []

  const changeFilter = (next: Filter) => {
    if (next === filter) {
      return
    }
    setReordering(false)
    setFilter(next)
  }

  const moveVehicle = (index: number, delta: -1 | 1) => {
    const target = index + delta
    if (target < 0 || target >= vehicles.length) {
      return
    }
    const next = [...vehicles]
    const [moved] = next.splice(index, 1)
    if (!moved) {
      return
    }
    next.splice(target, 0, moved)
    saveVisibleVehicleOrder(next.map((vehicle) => vehicle.id))
    if (next[0] && next[0].id !== vehicles[0]?.id) {
      saveActiveVehicleId(next[0].id)
    }
    queryClient.setQueryData(queryKeys.vehicles.list(filter), next)
    void queryClient.invalidateQueries({ queryKey: queryKeys.vehicles.lists })
  }

  const ready = !query.isPending && !query.isError

  return (
    <section className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Garage</p>
          <h1>Vehicles</h1>
        </div>
        <div className="header-actions">
          <SearchLink />
          {ready && filter === 'active' && vehicles.length > 1 ? (
            <button
              type="button"
              className="button button--ghost"
              aria-pressed={reordering}
              onClick={() => setReordering((current) => !current)}
            >
              {reordering ? 'Done' : 'Reorder'}
            </button>
          ) : null}
          <Link className="button button--primary" to="/vehicles/new" viewTransition>
            Add vehicle
          </Link>
        </div>
      </header>

      {notice ? (
        <div className="alert" role="status">
          {notice}
        </div>
      ) : null}

      <SegmentedControl
        ariaLabel="Vehicle lists"
        value={filter}
        onChange={changeFilter}
        options={[
          { value: 'active', label: 'Active' },
          { value: 'archived', label: 'Archived' },
        ]}
      />

      {query.isPending ? (
        <LoadingState label="Loading vehicles…" />
      ) : null}

      {query.isError ? (
        <ErrorState
          message={errorMessage(query.error)}
          onRetry={() => void query.refetch()}
        />
      ) : null}

      {ready && vehicles.length === 0 ? (
        <div className="empty-state">
          <h2>{filter === 'active' ? 'No vehicles yet' : 'No archived vehicles'}</h2>
          <p>
            {filter === 'active'
              ? 'Add your first vehicle to start logging.'
              : 'Vehicles you archive will appear here.'}
          </p>
          {filter === 'active' ? (
            <Link className="button button--primary" to="/vehicles/new" viewTransition>
              Add your first vehicle
            </Link>
          ) : null}
        </div>
      ) : null}

      {reordering && ready && filter === 'active' && vehicles.length > 1 ? (
        <p className="muted vehicle-order-hint" role="status">
          Use the arrows to reorder. The first vehicle is the default on Home.
        </p>
      ) : null}

      {ready && vehicles.length > 0 ? (
        <ul className="vehicle-list">
          {vehicles.map((vehicle, index) => {
            const body = (
              <>
                <VehicleAvatar vehicle={vehicle} />
                <span className="vehicle-row__text">
                  <span className="vehicle-row__name">{vehicle.name}</span>
                  <span className="vehicle-row__detail">
                    {vehicle.make} {vehicle.model} · {vehicle.year}
                    {vehicle.license_plate ? (
                      <>
                        {' · '}
                        <span className="plate plate--inline">
                          {vehicle.license_plate}
                        </span>
                      </>
                    ) : null}
                  </span>
                </span>
                <VehicleStatusBadge vehicle={vehicle} />
                {vehicle.archived_at ? (
                  <span className="badge">
                    Archived {formatDate(vehicle.archived_at)}
                  </span>
                ) : null}
              </>
            )
            return (
              <li key={vehicle.id} className="vehicle-list__item">
                {reordering ? (
                  <div className="vehicle-row vehicle-row--reorder">
                    {body}
                    <span className="vehicle-order-controls">
                      <button
                        type="button"
                        className="vehicle-order-button"
                        aria-label={`Move ${vehicle.name} up`}
                        disabled={index === 0}
                        onClick={() => moveVehicle(index, -1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="vehicle-order-button"
                        aria-label={`Move ${vehicle.name} down`}
                        disabled={index === vehicles.length - 1}
                        onClick={() => moveVehicle(index, 1)}
                      >
                        ↓
                      </button>
                    </span>
                  </div>
                ) : (
                  <Link
                    className="vehicle-row"
                    to={`/vehicles/${vehicle.id}`}
                    viewTransition
                  >
                    {body}
                    <span className="vehicle-row__chevron" aria-hidden="true">
                      ›
                    </span>
                  </Link>
                )}
              </li>
            )
          })}
        </ul>
      ) : null}
    </section>
  )
}
