import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'

import { errorMessage } from '../api/client'
import { useFillUps, useMaintenance, useVehicles } from '../api/queries'
import type { FillUp } from '../api/fill-ups'
import type { MaintenanceRecord } from '../api/maintenance'
import { ChartCarousel, ChartSlide } from '../components/ChartCarousel'
import { ConnectivityBadge } from '../components/ConnectivityBadge'
import { NextUpCard } from '../components/NextUpCard'
import { ErrorState, LoadingState } from '../components/PageState'
import { SearchLink } from '../components/SearchLink'
import { ServiceIcon } from '../components/ServiceIcon'
import { StatCards } from '../components/StatCards'
import { SyncReviewBanner } from '../components/SyncReviewBanner'
import { TrendChart } from '../components/TrendChart'
import { VehicleAvatar } from '../components/VehicleAvatar'
import { formatMoney, formatPricePerUnit } from '../currency'
import { useCurrency } from '../currency-context'
import { formatDateShort } from '../dates'
import {
  economyUnitLabel,
  formatEconomy,
  loadEconomyUnit,
  type EconomyUnit,
} from '../economy'
import { buildFillUpLog } from '../fillup-log'
import { loadActiveVehicleId, saveActiveVehicleId } from '../vehicle-order'
import { buildStatSeries, buildStats, aggregateSeries } from '../stats'
import { formatNumber, formatOdometer, volumeUnitLabel } from '../units'
import { useUnits } from '../units-context'

const EMPTY_FILL_UPS: FillUp[] = []
const EMPTY_MAINTENANCE: MaintenanceRecord[] = []

function FuelPumpIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 21V5a2 2 0 0 1 2-2h5a2 2 0 0 1 2 2v16" />
      <path d="M4 21h11" />
      <path d="M5 10h9" />
      <path d="m14 7 3 3v7a2 2 0 0 0 4 0v-6l-3-3" />
    </svg>
  )
}

function PlusIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

type Props = {
  /** False while the home tab is kept mounted behind another tab. */
  active?: boolean
}

export function HomePage({ active = true }: Props) {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const addAction = searchParams.get('add')
  const { units } = useUnits()
  const { symbol } = useCurrency()
  const [economyUnit] = useState<EconomyUnit>(() => loadEconomyUnit(units))

  const vehiclesQuery = useVehicles('active')
  const vehicles = vehiclesQuery.data ?? []

  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const addButtonRef = useRef<HTMLButtonElement | null>(null)
  const addMenuRef = useRef<HTMLDivElement | null>(null)
  const savedId = loadActiveVehicleId()
  const effectiveSelectedId =
    selectedId && vehicles.some((vehicle) => vehicle.id === selectedId)
      ? selectedId
      : savedId && vehicles.some((vehicle) => vehicle.id === savedId)
        ? savedId
        : (vehicles[0]?.id ?? null)

  const switcherRef = useRef<HTMLDivElement>(null)
  const [switcherIndicator, setSwitcherIndicator] = useState({
    left: 0,
    top: 0,
    width: 0,
  })
  const [animateSwitcher, setAnimateSwitcher] = useState(false)

  useLayoutEffect(() => {
    if (!active) {
      return
    }
    const container = switcherRef.current
    if (!container) {
      return
    }
    const measure = () => {
      const box = container.getBoundingClientRect()
      if (box.width === 0) {
        return
      }
      const selected = container.querySelector<HTMLElement>(
        '[role="tab"][aria-selected="true"]',
      )
      if (!selected) {
        return
      }
      const rect = selected.getBoundingClientRect()
      setSwitcherIndicator({
        left: rect.left - box.left,
        top: rect.bottom - box.top - 2,
        width: rect.width,
      })
    }
    measure()
    if (typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    return () => observer.disconnect()
  }, [active, effectiveSelectedId, vehicles])

  const fillUpsQuery = useFillUps(effectiveSelectedId ?? undefined)
  const fillUps = fillUpsQuery.data ?? EMPTY_FILL_UPS
  const maintenanceQuery = useMaintenance(effectiveSelectedId ?? undefined)
  const maintenance = maintenanceQuery.data ?? EMPTY_MAINTENANCE

  const selectedVehicle =
    vehicles.find((vehicle) => vehicle.id === effectiveSelectedId) ?? null
  const stats = useMemo(
    () => buildStats(fillUps, maintenance),
    [fillUps, maintenance],
  )
  const series = useMemo(() => {
    const raw = buildStatSeries(stats, units, economyUnit)
    return {
      economy: raw.economy,
      spend: aggregateSeries(raw.spend, 'month', 'sum'),
      price: aggregateSeries(raw.price, 'month', 'average'),
    }
  }, [stats, units, economyUnit])
  const recent = useMemo(
    () => buildFillUpLog(fillUps).flatMap((month) => month.entries).slice(0, 3),
    [fillUps],
  )

  const loading =
    vehiclesQuery.isPending ||
    ((fillUpsQuery.isPending || maintenanceQuery.isPending) &&
      Boolean(effectiveSelectedId))
  const loadError =
    vehiclesQuery.error ?? fillUpsQuery.error ?? maintenanceQuery.error

  const statsUrl = effectiveSelectedId
    ? `/vehicles/${effectiveSelectedId}/stats`
    : '/vehicles'

  const selectVehicle = (id: string) => {
    setSelectedId(id)
    saveActiveVehicleId(id)
  }

  const closeAddMenu = () => {
    setAddOpen(false)
    addButtonRef.current?.focus()
  }

  const addFillUp = () => {
    setAddOpen(false)
    if (effectiveSelectedId) {
      navigate(`/vehicles/${effectiveSelectedId}/fill-ups/new`, { viewTransition: true })
    } else {
      navigate('/vehicles/new', { viewTransition: true })
    }
  }

  const addService = () => {
    setAddOpen(false)
    if (effectiveSelectedId) {
      navigate(`/vehicles/${effectiveSelectedId}/maintenance/new`, {
        viewTransition: true,
      })
    } else {
      navigate('/vehicles/new', { viewTransition: true })
    }
  }

  useEffect(() => {
    if (!active || loading || loadError || !addAction) {
      return
    }
    if (addAction !== 'fill-up' && addAction !== 'service') {
      return
    }
    const target = effectiveSelectedId
      ? addAction === 'fill-up'
        ? `/vehicles/${effectiveSelectedId}/fill-ups/new`
        : `/vehicles/${effectiveSelectedId}/maintenance/new`
      : '/vehicles/new'
    navigate(target, { replace: true, viewTransition: true })
  }, [active, addAction, effectiveSelectedId, loadError, loading, navigate])

  useEffect(() => {
    if (!addOpen) {
      return
    }
    addMenuRef.current
      ?.querySelector<HTMLButtonElement>('[role="menuitem"]')
      ?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setAddOpen(false)
        addButtonRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [addOpen])

  return (
    <section className="page home">
      <header className="home__header" data-walkthrough="home-overview">
        <h1>OdoJournal</h1>
        <span className="home__header-actions">
          <SearchLink compact />
          <ConnectivityBadge />
        </span>
      </header>

      {vehicles.length > 1 ? (
        <div
          className={`vehicle-switcher${
            animateSwitcher ? ' vehicle-switcher--animate' : ''
          }`}
          role="tablist"
          aria-label="Vehicle"
          ref={switcherRef}
        >
          {vehicles.map((vehicle) => (
            <button
              key={vehicle.id}
              type="button"
              role="tab"
              aria-selected={vehicle.id === effectiveSelectedId}
              className={`vehicle-switcher__item${
                vehicle.id === effectiveSelectedId ? ' vehicle-switcher__item--active' : ''
              }`}
              onClick={() => {
                setAnimateSwitcher(true)
                selectVehicle(vehicle.id)
              }}
            >
              <VehicleAvatar vehicle={vehicle} size="sm" />
              {vehicle.name}
            </button>
          ))}
          <span
            className="vehicle-switcher__indicator"
            style={{
              width: switcherIndicator.width,
              transform: `translate(${switcherIndicator.left}px, ${switcherIndicator.top}px)`,
            }}
            aria-hidden="true"
          />
        </div>
      ) : null}

      <SyncReviewBanner />
      <NextUpCard selectedVehicleId={effectiveSelectedId} />

      {loading ? <LoadingState label="Loading…" /> : null}

      {!loading && loadError ? (
        <ErrorState
          message={errorMessage(loadError)}
          onRetry={() => {
            void vehiclesQuery.refetch()
            void fillUpsQuery.refetch()
            void maintenanceQuery.refetch()
          }}
        />
      ) : null}

      {!loading && !loadError && vehicles.length === 0 ? (
        <div className="empty-state">
          <h3>No vehicles yet</h3>
          <p>Add your first vehicle to start logging.</p>
          <Link className="button button--primary" to="/vehicles/new" viewTransition>
            Add vehicle
          </Link>
        </div>
      ) : null}

      {!loading && !loadError && selectedVehicle ? (
        <>
          {fillUps.length > 0 ? (
            <>
              <StatCards
                stats={stats}
                vehicle={selectedVehicle}
                units={units}
                symbol={symbol}
                economyUnit={economyUnit}
              />

              <section className="home-section">
                <header className="home-section__header">
                  <h2>Statistics</h2>
                  <Link to={statsUrl} state={{ from: 'home' }} viewTransition>
                    View all
                  </Link>
                </header>
                <ChartCarousel>
                  {series.economy.length >= 2 ? (
                    <ChartSlide to={statsUrl} state={{ from: 'home' }}>
                      <TrendChart
                        title={`Economy (${economyUnitLabel(economyUnit)})`}
                        points={series.economy}
                        variant="line"
                        formatTick={(value) => formatNumber(value, 1)}
                        formatValue={(value) =>
                          `${formatNumber(value, 1)} ${economyUnitLabel(economyUnit)}`
                        }
                        showAverage
                      />
                    </ChartSlide>
                  ) : null}

                  {series.spend.length >= 1 ? (
                    <ChartSlide to={statsUrl} state={{ from: 'home' }}>
                      <TrendChart
                        title={`Spend per month (${symbol})`}
                        points={series.spend}
                        variant="bar"
                        formatTick={(value) => `${symbol}${formatNumber(value, 0)}`}
                        formatValue={(value) => formatMoney(value, symbol)}
                        showAverage
                      />
                    </ChartSlide>
                  ) : null}

                  {series.price.length >= 1 ? (
                    <ChartSlide to={statsUrl} state={{ from: 'home' }}>
                      <TrendChart
                        title={`Fuel price (${symbol}/${volumeUnitLabel(units)})`}
                        points={series.price}
                        variant="line"
                        formatTick={(value) => formatNumber(value, 2)}
                        formatValue={(value) =>
                          `${formatPricePerUnit(value, symbol)}/${volumeUnitLabel(units)}`
                        }
                        showAverage
                      />
                    </ChartSlide>
                  ) : null}
                </ChartCarousel>
              </section>
            </>
          ) : (
            <div className="card home__card">
              <h2>{selectedVehicle.name}</h2>
              <p>No fill-ups yet. Log your first fill-up to see statistics.</p>
            </div>
          )}

          {recent.length > 0 ? (
            <section className="home-section">
              <header className="home-section__header">
                <h2>Recent</h2>
                <Link
                  to={`/vehicles/${effectiveSelectedId}?log=fuel`}
                  state={{ scrollTo: 'mileage-entries' }}
                  viewTransition
                >
                  View all
                </Link>
              </header>
              <ul className="recent-list">
                {recent.map(({ fillUp, economyKmPerL }) => (
                  <li className="recent-row" key={fillUp.id}>
                    <span className="recent-row__date">
                      {formatDateShort(fillUp.filled_at)}
                    </span>
                    <span className="recent-row__meta">
                      {formatOdometer(fillUp.odometer_km, units)} ·{' '}
                      {formatMoney(
                        fillUp.volume_l * fillUp.price_per_liter,
                        symbol,
                      )}
                    </span>
                    <span className="recent-row__economy">
                      {formatEconomy(economyKmPerL, economyUnit)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      ) : null}

      {addOpen ? (
        <>
          <button
            type="button"
            className="menu-backdrop"
            aria-label="Close add menu"
            onClick={closeAddMenu}
          />
          <div
            id="home-add-menu"
            className="fab-menu"
            role="menu"
            aria-label="Add record"
            ref={addMenuRef}
          >
            <p className="fab-menu__title">What are you adding?</p>
            {selectedVehicle ? (
              <>
                <button
                  type="button"
                  className="fab-menu__item"
                  role="menuitem"
                  onClick={addFillUp}
                >
                  <span className="fab-menu__icon">
                    <FuelPumpIcon />
                  </span>
                  <span className="fab-menu__text">
                    <strong>Refuel</strong>
                    <small>Fuel fill-up and mileage</small>
                  </span>
                </button>
                <button
                  type="button"
                  className="fab-menu__item"
                  role="menuitem"
                  onClick={addService}
                >
                  <ServiceIcon serviceType="oil_change" />
                  <span className="fab-menu__text">
                    <strong>Log service</strong>
                    <small>Maintenance, repair, or inspection</small>
                  </span>
                </button>
              </>
            ) : (
              <button
                type="button"
                className="fab-menu__item"
                role="menuitem"
                onClick={addFillUp}
              >
                <span className="fab-menu__icon">
                  <PlusIcon />
                </span>
                <span className="fab-menu__text">
                  <strong>Add vehicle</strong>
                  <small>Start a new log</small>
                </span>
              </button>
            )}
          </div>
        </>
      ) : null}

      <button
        ref={addButtonRef}
        type="button"
        className="fab"
        data-walkthrough="home-add"
        aria-label="Add record"
        aria-haspopup="menu"
        aria-expanded={addOpen}
        aria-controls="home-add-menu"
        onClick={() => setAddOpen((open) => !open)}
      >
        +
      </button>
    </section>
  )
}
