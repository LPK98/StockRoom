/** Standard API envelope (see backend/src/utils/response.ts). */
export interface ApiSuccess<T> {
  success: true
  data: T
  meta?: Record<string, unknown>
}

export interface ApiFailure {
  success: false
  error: { code: string; message: string; details?: unknown }
}

export type CheckStatus = 'up' | 'down' | 'disabled'

export interface DependencyCheck {
  status: CheckStatus
  latencyMs?: number
  error?: string
  [key: string]: unknown
}

export interface ReadyResponse {
  status: 'ready'
  version: string
  checks: { database: DependencyCheck; redis: DependencyCheck; queues: DependencyCheck }
}

export interface LivenessResponse {
  status: 'up'
  service: string
  environment: string
  version: string
  uptimeSeconds: number
  timestamp: string
}
