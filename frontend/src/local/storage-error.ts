export const STORAGE_QUOTA_MESSAGE =
  'This device is out of storage for OdoJournal. Free up space or export a backup, then try again.'

export const STORAGE_UNAVAILABLE_MESSAGE =
  'OdoJournal could not open on-device storage. Private browsing or blocked site data can cause this. Allow site data for this site or leave private browsing, then reload.'

/** A local IndexedDB failure with a user-facing explanation. */
export class LocalStorageError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LocalStorageError'
  }
}

function errorName(error: unknown): string | undefined {
  if (!error || typeof error !== 'object' || !('name' in error)) {
    return undefined
  }
  const name = (error as { name?: unknown }).name
  return typeof name === 'string' ? name : undefined
}

export function isStorageQuotaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false
  }
  const name = errorName(error)
  const code = (error as { code?: unknown }).code
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    code === 22 ||
    code === 1014
  )
}

/** Map known browser storage failures to actionable messages. */
export function storageErrorMessage(error: unknown): string | null {
  if (error instanceof LocalStorageError) {
    return error.message
  }
  if (isStorageQuotaError(error)) {
    return STORAGE_QUOTA_MESSAGE
  }
  const name = errorName(error)
  if (
    name === 'SecurityError' ||
    name === 'InvalidStateError' ||
    name === 'NotAllowedError' ||
    name === 'UnknownError'
  ) {
    return STORAGE_UNAVAILABLE_MESSAGE
  }
  return null
}

export function toLocalStorageError(error: unknown): LocalStorageError {
  if (error instanceof LocalStorageError) {
    return error
  }
  if (isStorageQuotaError(error)) {
    return new LocalStorageError(STORAGE_QUOTA_MESSAGE)
  }
  return new LocalStorageError(STORAGE_UNAVAILABLE_MESSAGE)
}
