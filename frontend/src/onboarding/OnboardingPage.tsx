import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'

import { StoragePermission } from '../components/StoragePermission'
import { usePwaInstall } from '../pwa/install'
import {
  armWalkthrough,
  completeWalkthrough,
} from '../walkthrough/state'
import { completeOnboarding, hasCompletedOnboarding } from './state'

type StepKind = 'garage' | 'chart' | 'device' | 'shield' | 'vehicle'
type FeatureKind = 'fuel' | 'wrench' | 'chart' | 'file'

const FEATURES: Array<{
  kind: FeatureKind
  title: string
  body: string
}> = [
  {
    kind: 'fuel',
    title: 'Fuel & mileage',
    body: 'Log fill-ups and see real fuel economy.',
  },
  {
    kind: 'wrench',
    title: 'Maintenance & reminders',
    body: 'Keep services and what is due next in view.',
  },
  {
    kind: 'chart',
    title: 'Stats & charts',
    body: 'Compare spend, distance, and mileage over time.',
  },
  {
    kind: 'file',
    title: 'Receipts & records',
    body: 'Keep photos and documents with each record.',
  },
]

function FeatureIcon({ kind }: { kind: FeatureKind }) {
  const common = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  }
  if (kind === 'fuel') {
    return (
      <svg {...common}>
        <path d="M5 21V5a2 2 0 0 1 2-2h5a2 2 0 0 1 2 2v16" />
        <path d="M4 21h11" />
        <path d="M5 10h9" />
        <path d="m14 7 3 3v7a2 2 0 0 0 4 0v-6l-3-3" />
      </svg>
    )
  }
  if (kind === 'wrench') {
    return (
      <svg {...common}>
        <path d="M14.5 6.5a4 4 0 0 0-5.2 5.2L4 17l3 3 5.3-5.3a4 4 0 0 0 5.2-5.2l-2.5 2.5-2-2 2.5-2.5Z" />
      </svg>
    )
  }
  if (kind === 'chart') {
    return (
      <svg {...common}>
        <path d="M4 4v16h16" />
        <path d="M8 16v-4" />
        <path d="M12 16V8" />
        <path d="M16 16v-6" />
      </svg>
    )
  }
  return (
    <svg {...common}>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v5h5" />
      <path d="M9 13h6M9 17h6" />
    </svg>
  )
}

function StepIcon({ kind }: { kind: StepKind }) {
  const common = {
    viewBox: '0 0 48 48',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  }
  if (kind === 'garage') {
    return (
      <svg {...common}>
        <path d="M7 21 24 9l17 12" />
        <path d="M10 21v18h28V21" />
        <path d="M18 39V27h12v12" />
        <path d="M8 39h32" />
      </svg>
    )
  }
  if (kind === 'chart') {
    return (
      <svg {...common}>
        <path d="M4 4v16h16" />
        <path d="M8 16v-4" />
        <path d="M12 16V8" />
        <path d="M16 16v-6" />
        <path d="M20 16V6" />
      </svg>
    )
  }
  if (kind === 'device') {
    return (
      <svg {...common}>
        <rect x="13" y="6" width="22" height="36" rx="3" />
        <path d="M20 11h8" />
        <path d="M21 36h6" />
        <path d="M27 18a7 7 0 0 1 7 7" />
        <path d="M27 23a2 2 0 0 1 2 2" />
      </svg>
    )
  }
  if (kind === 'shield') {
    return (
      <svg {...common}>
        <path d="M24 6 38 11v11c0 9-5.8 15.7-14 19-8.2-3.3-14-10-14-19V11L24 6Z" />
        <path d="m17.5 24 4.5 4.5 8.5-9" />
      </svg>
    )
  }
  return (
    <svg {...common}>
      <path d="M9 39h30" />
      <path d="M13 39V25l5-9h14l5 9v14" />
      <path d="M18 25h12" />
      <circle cx="17" cy="34" r="2.5" />
      <circle cx="32" cy="34" r="2.5" />
    </svg>
  )
}

type Step = {
  eyebrow: string
  title: string
  body: string
  icon: StepKind
  features?: boolean
  sample?: boolean
  storage?: boolean
}

function SamplePreview() {
  return (
    <section className="onboarding__sample" aria-label="Sample vehicle dashboard">
      <div className="onboarding__sample-head">
        <div>
          <p className="onboarding__sample-label">Sample data</p>
          <p className="onboarding__sample-name">Daily driver</p>
          <p className="onboarding__sample-meta">2019 Honda Civic · 84,200 km</p>
        </div>
        <span className="onboarding__sample-badge">On track</span>
      </div>

      <div className="onboarding__sample-stats">
        <div>
          <span>Fuel economy</span>
          <strong>6.8 L/100 km</strong>
        </div>
        <div>
          <span>This month</span>
          <strong>$214</strong>
        </div>
        <div>
          <span>Next service</span>
          <strong>1,200 km</strong>
        </div>
      </div>

      <div className="onboarding__sample-chart">
        <div className="onboarding__sample-chart-head">
          <span>Monthly spend</span>
          <span>Last 6 months</span>
        </div>
        <div className="onboarding__bars" aria-hidden="true">
          {[38, 58, 46, 74, 62, 88].map((height, index) => (
            <span key={index} style={{ height: `${height}%` }} />
          ))}
        </div>
      </div>

      <div className="onboarding__sample-reminders">
        <p>
          <span>Oil change</span>
          <strong>Due in 1,200 km</strong>
        </p>
        <p>
          <span>Registration</span>
          <strong>Due in 24 days</strong>
        </p>
      </div>

      <p className="onboarding__sample-note">
        Sample preview only. Your garage starts empty.
      </p>
    </section>
  )
}

export function OnboardingPage() {
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const { ios, installed } = usePwaInstall()
  const iosTab = ios && !installed
  const replay =
    params.get('replay') === '1' || hasCompletedOnboarding()
  const [stepIndex, setStepIndex] = useState(0)
  const headingRef = useRef<HTMLHeadingElement>(null)

  const steps: Step[] = [
    {
      eyebrow: 'Welcome',
      title: 'Your garage, in one place',
      body: 'Fuel, maintenance, reminders, and the numbers that show how each vehicle is doing.',
      icon: 'garage',
      features: true,
    },
    {
      eyebrow: 'A quick look',
      title: 'See what it adds up to',
      body: 'A small sample of the dashboard, statistics, and reminders you build as you log.',
      icon: 'chart',
      sample: true,
    },
    {
      eyebrow: 'Where it lives',
      title: 'Works on this device',
      body: 'OdoJournal is local-first. Keep this workspace on this device, or sign in later to sync it across devices.',
      icon: 'device',
    },
    {
      eyebrow: 'Keep it safe',
      title: 'Protect your data',
      body: iosTab
        ? 'Safari can clear a tab’s data after seven days without use. Add OdoJournal to your Home Screen to keep the durable app; an exported backup is still the dependable copy.'
        : 'Browsers can clear site data. Ask for persistent storage now; an exported backup is still the dependable copy.',
      icon: 'shield',
      storage: true,
    },
    replay
      ? {
          eyebrow: "You're set",
          title: "That's the tour",
          body: 'Revisit Settings any time to replay it, protect storage, or export a backup.',
          icon: 'vehicle',
        }
      : {
          eyebrow: 'Ready',
          title: 'Add your first vehicle',
          body: "Give it a name, make, model, and year. You'll choose starter maintenance and log your first fill-up next.",
          icon: 'vehicle',
        },
  ]

  const step = steps[stepIndex]
  const last = stepIndex === steps.length - 1

  useEffect(() => {
    headingRef.current?.focus()
  }, [stepIndex])

  const finish = () => {
    completeOnboarding()
    if (!replay) {
      // The vehicle form is next; the walkthrough starts once it is saved.
      armWalkthrough()
    }
    navigate(replay ? '/settings' : '/vehicles/new?onboarding=1', {
      replace: true,
      viewTransition: true,
    })
  }

  const skip = () => {
    if (!replay) {
      completeOnboarding()
      completeWalkthrough()
    }
    navigate(replay ? '/settings' : '/', {
      replace: true,
      viewTransition: true,
    })
  }

  return (
    <main className="onboarding">
      <div className="onboarding__card">
        <header className="onboarding__header">
          <p className="onboarding__brand">OdoJournal</p>
          <button
            type="button"
            className="onboarding__skip"
            onClick={skip}
          >
            {replay ? 'Close' : 'Skip'}
          </button>
        </header>

        <div
          className="onboarding__progress"
          role="progressbar"
          aria-label={`Step ${stepIndex + 1} of ${steps.length}`}
          aria-valuemin={1}
          aria-valuemax={steps.length}
          aria-valuenow={stepIndex + 1}
        >
          {steps.map((entry, index) => (
            <span
              key={entry.title}
              className={`onboarding__dot${index === stepIndex ? ' onboarding__dot--active' : ''}${index < stepIndex ? ' onboarding__dot--done' : ''}`}
            />
          ))}
        </div>

        <div className="onboarding__art">
          <StepIcon kind={step.icon} />
        </div>
        <p className="eyebrow">{step.eyebrow}</p>
        <h1 ref={headingRef} tabIndex={-1}>
          {step.title}
        </h1>
        <p className="onboarding__body">{step.body}</p>
        {step.features ? (
          <ul className="onboarding__features">
            {FEATURES.map((feature) => (
              <li key={feature.title} className="onboarding__feature">
                <span className="onboarding__feature-icon">
                  <FeatureIcon kind={feature.kind} />
                </span>
                <span className="onboarding__feature-text">
                  <strong>{feature.title}</strong>
                  <span>{feature.body}</span>
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        {step.sample ? <SamplePreview /> : null}
        {step.storage ? <StoragePermission compact /> : null}

        <div className="onboarding__actions">
          {stepIndex > 0 ? (
            <button
              type="button"
              className="button button--ghost"
              onClick={() => setStepIndex((current) => current - 1)}
            >
              Back
            </button>
          ) : (
            <span aria-hidden="true" />
          )}
          <button
            type="button"
            className="button button--primary"
            onClick={last ? finish : () => setStepIndex((current) => current + 1)}
          >
            {last ? (replay ? 'Done' : 'Add my first vehicle') : 'Next'}
          </button>
        </div>
      </div>
    </main>
  )
}
