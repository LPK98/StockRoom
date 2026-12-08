import { vi, type Mock } from 'vitest'

export interface MockResponse {
  status?: number
  body?: unknown
  rawBody?: string
  networkError?: boolean
}

/** A successful API envelope. */
export function ok(data: unknown, status = 200): MockResponse {
  return { status, body: { success: true, data } }
}

/** A failed API envelope. */
export function fail(status: number, code: string, message: string, details?: unknown): MockResponse {
  return { status, body: { success: false, error: { code, message, ...(details !== undefined && { details }) } } }
}

/**
 * Stubs the global fetch. Keys are URL pathnames ('/api/health'). An array gives
 * successive responses, and the last one repeats. Unmatched paths get a 404 envelope.
 */
export function mockFetch(routes: Record<string, MockResponse | MockResponse[]>): Mock<typeof fetch> {
  const callCounts = new Map<string, number>()

  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const pathname = new URL(input instanceof Request ? input.url : String(input)).pathname
    const route = routes[pathname]
    if (route === undefined) {
      return toResponse(fail(404, 'ROUTE_NOT_FOUND', `Route ${pathname} not found`))
    }
    const count = callCounts.get(pathname) ?? 0
    callCounts.set(pathname, count + 1)
    const response = Array.isArray(route) ? route[Math.min(count, route.length - 1)] : route
    if (response.networkError) throw new TypeError('Failed to fetch')
    return toResponse(response)
  })

  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function toResponse({ status = 200, body, rawBody }: MockResponse): Response {
  return new Response(rawBody ?? JSON.stringify(body), {
    status,
    headers: { 'Content-Type': rawBody === undefined ? 'application/json' : 'text/html' },
  })
}

/** GET /api/health payload. */
export const liveData = {
  status: 'up',
  service: 'stockroom-api',
  environment: 'test',
  version: 'abc1234',
  uptimeSeconds: 3725,
  timestamp: '2026-12-08T00:00:00Z',
}

/** GET /api/health/ready payload with every dependency healthy (queues disabled). */
export function readyData() {
  return {
    status: 'ready',
    version: 'abc1234',
    checks: {
      database: { status: 'up', latencyMs: 12, database: 'stockroom', serverVersion: '16.4' },
      redis: { status: 'up', latencyMs: 3 },
      queues: { status: 'disabled' },
    },
  }
}
