import { act, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SessionProvider } from '../auth/SessionContext'
import { api } from '../services/apiClient'
import { StockPage } from './StockPage'

const { socketListeners, disconnectSocket, socketClient } = vi.hoisted(() => {
  const listeners = new Map<string, (value?: unknown) => void>()
  const disconnect = vi.fn()
  const socket: { on: ReturnType<typeof vi.fn>; off: ReturnType<typeof vi.fn>; disconnect: typeof disconnect } = {
    on: vi.fn((event: string, listener: (value?: unknown) => void) => {
      listeners.set(event, listener)
      return socket
    }),
    off: vi.fn((event: string) => {
      listeners.delete(event)
      return socket
    }),
    disconnect,
  }
  return { socketListeners: listeners, disconnectSocket: disconnect, socketClient: socket }
})

vi.mock('socket.io-client', () => ({ io: vi.fn(() => socketClient) }))
vi.mock('../services/apiClient', () => ({
  ApiError: class ApiError extends Error {
    status = 500
  },
  api: { get: vi.fn(), post: vi.fn() },
}))

const stockItem = (quantity: number) => [
  {
    id: 'item-one',
    name: 'Paracetamol',
    genericName: null,
    totalOnHand: quantity,
    totalInTransit: 0,
    sites: [{ siteId: 'site-one', siteCode: 'S1', siteName: 'Store One', quantity, availableQuantity: quantity }],
  },
]

describe('StockPage realtime inventory', () => {
  beforeEach(() => {
    socketListeners.clear()
    vi.clearAllMocks()
    window.localStorage.setItem(
      'stockroom.session',
      JSON.stringify({
        token: 'session-token',
        user: {
          id: 'staff-one',
          companyId: 'company-one',
          name: 'Asha',
          email: 'asha@example.test',
          role: 'STORE_STAFF',
          siteIds: ['site-one'],
        },
      }),
    )
    vi.mocked(api.get).mockImplementation((_path, query) =>
      Promise.resolve(query?.productId ? stockItem(13) : stockItem(12)),
    )
  })

  it('reloads only the affected stock item on stock:update and refreshes after reconnect', async () => {
    render(
      <SessionProvider>
        <StockPage />
      </SessionProvider>,
    )
    expect(await screen.findByText('12')).toBeInTheDocument()
    await waitFor(() => expect(socketListeners.has('connect')).toBe(true))

    act(() => socketListeners.get('connect')?.())
    await waitFor(() => expect(screen.getByText(/live updates connected/)).toBeInTheDocument())

    act(() => socketListeners.get('stock:update')?.({ itemId: 'item-one', movementId: 'movement-one' }))
    await waitFor(() => expect(screen.getByText('13')).toBeInTheDocument())
    expect(api.get).toHaveBeenCalledWith('/v1/stock', { productId: 'item-one' })

    const callsBeforeReconnect = vi.mocked(api.get).mock.calls.length
    act(() => socketListeners.get('disconnect')?.())
    act(() => socketListeners.get('connect')?.())
    await waitFor(() => expect(vi.mocked(api.get).mock.calls.length).toBeGreaterThan(callsBeforeReconnect))
    expect(screen.getByText(/live updates connected/)).toBeInTheDocument()
  })

  it('disconnects its socket when the stock screen unmounts', async () => {
    const view = render(
      <SessionProvider>
        <StockPage />
      </SessionProvider>,
    )
    await screen.findByText('12')
    view.unmount()
    expect(disconnectSocket).toHaveBeenCalledOnce()
  })
})
