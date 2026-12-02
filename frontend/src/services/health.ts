import type { LivenessResponse, ReadyResponse } from '../types/api'
import { api } from './apiClient'

export const healthApi = {
  live: () => api.get<LivenessResponse>('/health'),
  ready: () => api.get<ReadyResponse>('/health/ready'),
}
