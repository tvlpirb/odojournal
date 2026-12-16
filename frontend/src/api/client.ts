import { resolveApiBaseUrl } from './config'
import { getAuthToken, signalUnauthorized } from '../auth/token'
import { storageErrorMessage } from '../local/storage-error'

export const REQUEST_TIMEOUT_MS = 10_000

/** Error returned by the API or by a failed network request. */
export class ApiError extends Error {
  readonly status: number
  readonly detail: string
  readonly fieldErrors: Record<string, string>
  /** Raw JSON body, for handlers that need structured error details. */
  readonly body: unknown

  constructor(
    status: number,
    detail: string,
    fieldErrors: Record<string, string> = {},
    body: unknown = null,
  ) {
    super(detail)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
    this.fieldErrors = fieldErrors
    this.body = body
  }
}

/** Return a user-facing message for any thrown value. */
export function errorMessage(error: unknown): string {
  const storage = storageErrorMessage(error)
  if (storage) {
    return storage
  }
  if (error instanceof Error && error.message) {
    return error.message
  }
  return 'Something went wrong. Try again.'
}

type ValidationItem = { loc?: unknown[]; msg?: unknown }

function parseErrorBody(
  status: number,
  body: unknown,
): { detail: string; fieldErrors: Record<string, string> } {
  if (body && typeof body === 'object' && 'detail' in body) {
    const detail = (body as { detail?: unknown }).detail
    if (typeof detail === 'string') {
      return { detail, fieldErrors: {} }
    }
    if (Array.isArray(detail)) {
      const fieldErrors: Record<string, string> = {}
      const messages: string[] = []
      for (const item of detail as ValidationItem[]) {
        const message = typeof item.msg === 'string' ? item.msg : 'Invalid value'
        messages.push(message)
        const loc = Array.isArray(item.loc) ? item.loc : []
        const field = [...loc]
          .reverse()
          .find((part): part is string => typeof part === 'string')
        if (field) {
          fieldErrors[field] = message
        }
      }
      return {
        detail: messages.join(' ') || `Request failed with status ${status}`,
        fieldErrors,
      }
    }
  }
  return {
    detail: `Request failed with status ${status}`,
    fieldErrors: {},
  }
}

/** Perform a JSON API request with a timeout and normalized errors. */
export async function apiRequest<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

  const headers = new Headers(init.headers)
  headers.set('Accept', 'application/json')
  if (init.body && !(init.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json')
  }
  const token = await getAuthToken()
  if (token) {
    headers.set('Authorization', `Bearer ${token}`)
  }

  try {
    const response = await fetch(`${resolveApiBaseUrl()}${path}`, {
      ...init,
      headers,
      signal: controller.signal,
    })

    // Only treat a 401 as a session failure when we actually sent a token; a
    // missing token during sign-in should not trigger a sign-out loop.
    if (response.status === 401 && token) {
      signalUnauthorized()
    }

    if (!response.ok) {
      let body: unknown = null
      try {
        body = await response.json()
      } catch {
        // Non-JSON error bodies fall back to the status message.
      }
      const parsed = parseErrorBody(response.status, body)
      throw new ApiError(
        response.status,
        parsed.detail,
        parsed.fieldErrors,
        body,
      )
    }

    if (response.status === 204) {
      return undefined as T
    }
    return (await response.json()) as T
  } catch (error) {
    if (error instanceof ApiError) {
      throw error
    }
    throw new ApiError(
      0,
      'Could not reach the server. Check your connection and try again.',
    )
  } finally {
    clearTimeout(timer)
  }
}
