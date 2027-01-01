import { config } from '../config/env'
import { getSessionToken } from './session'
import type { ApiFailure, ApiSuccess } from '../types/api'

/**
 * Shared HTTP client for every feature module. Calls `${VITE_API_BASE_URL}${path}`
 * (default "/api": Vite dev proxy locally, same origin on Render) and unwraps the
 * standard envelope. Non-2xx responses throw ApiError.
 */
export class ApiError extends Error {
  readonly status: number
  readonly code: string
  readonly details?: unknown

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  query?: Record<string, string | number | boolean | undefined>
  headers?: Record<string, string>
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<ApiSuccess<T>> {
  const url = new URL(`${config.apiBaseUrl}${path}`, window.location.origin)
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined && value !== '') url.searchParams.set(key, String(value))
  }

  let response: Response
  const token = getSessionToken()
  try {
    response = await fetch(url, {
      method: options.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.body !== undefined && { 'Content-Type': 'application/json' }),
        ...options.headers,
      },
      ...(options.body !== undefined && { body: JSON.stringify(options.body) }),
    })
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the API')
  }

  let payload: ApiSuccess<T> | ApiFailure | undefined
  try {
    payload = (await response.json()) as ApiSuccess<T> | ApiFailure
  } catch {
    payload = undefined
  }

  if (!response.ok || !payload || !payload.success) {
    const error = payload && !payload.success ? payload.error : undefined
    throw new ApiError(
      response.status,
      error?.code ?? 'HTTP_ERROR',
      error?.message ?? `Request failed (${response.status})`,
      error?.details,
    )
  }
  return payload
}

export const api = {
  get: <T>(path: string, query?: RequestOptions['query']) => apiRequest<T>(path, { query }).then((r) => r.data),
  post: <T>(path: string, body: unknown, headers?: Record<string, string>) =>
    apiRequest<T>(path, { method: 'POST', body, headers }).then((r) => r.data),
}
