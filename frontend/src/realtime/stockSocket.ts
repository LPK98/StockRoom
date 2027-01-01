import { io, type Socket } from 'socket.io-client'
import { config } from '../config/env'
import { getSessionToken } from '../services/session'

export interface StockUpdateEvent {
  movementId: string
  companyId: string
  siteId: string
  itemId: string
  itemVariantId: string
  batchId: string | null
  movementType: string
  quantity: number
  createdAt: string
}

function socketOrigin(): string {
  if (config.apiBaseUrl.startsWith('/')) return window.location.origin
  const url = new URL(config.apiBaseUrl)
  url.pathname = url.pathname.replace(/\/api\/?$/, '') || '/'
  return url.toString().replace(/\/$/, '')
}

export function createStockSocket(): Socket {
  return io(socketOrigin(), {
    auth: (callback) => callback({ token: getSessionToken() }),
    reconnection: true,
    reconnectionAttempts: Infinity,
  })
}
