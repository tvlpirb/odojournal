function ShareIcon() {
  return (
    <svg
      className="ios-install-guide__share-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M12 3v12" />
      <path d="m8 7 4-4 4 4" />
      <path d="M6 11H4v10h16V11h-2" />
    </svg>
  )
}

type Props = {
  compact?: boolean
}

/**
 * Step-by-step Safari instructions for installing the Home Screen app.
 * iOS Safari does not grant persistent storage to a tab; installing is the
 * durable path, so every iOS storage warning and install prompt reuses these
 * steps.
 */
export function IosInstallGuide({ compact = false }: Props) {
  return (
    <div
      className={`ios-install-guide${compact ? ' ios-install-guide--compact' : ''}`}
    >
      <p className="ios-install-guide__warning">
        <strong>The Home Screen app starts with its own empty storage.</strong>{' '}
        Records in this Safari tab do not carry over automatically. If you
        already have records, export an OdoJournal archive from Settings
        before you install, then import it in the Home Screen app (or sign in
        to sync an account).
      </p>
      <ol className="ios-install-guide__steps">
        <li>
          <span className="ios-install-guide__number" aria-hidden="true">
            1
          </span>
          <span>
            Tap <ShareIcon /> <strong>Share</strong> in Safari’s toolbar.
          </span>
        </li>
        <li>
          <span className="ios-install-guide__number" aria-hidden="true">
            2
          </span>
          <span>
            Scroll down and tap <strong>Add to Home Screen</strong>.
          </span>
        </li>
        <li>
          <span className="ios-install-guide__number" aria-hidden="true">
            3
          </span>
          <span>
            Tap <strong>Add</strong>, then open OdoJournal from your Home
            Screen.
          </span>
        </li>
      </ol>
      <p className="ios-install-guide__note">
        If you don’t see Add to Home Screen, open this page in Safari first.
      </p>
    </div>
  )
}
