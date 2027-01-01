import { useEffect, useRef, useState } from 'react'
import { createStockSocket, type StockUpdateEvent } from './stockSocket'

export type RealtimeStatus = 'connecting' | 'connected' | 'disconnected'

export function useStockRealtime(
  enabled: boolean,
  onMovement: (event: StockUpdateEvent) => void,
  onReconnect: () => void,
): RealtimeStatus {
  const [status, setStatus] = useState<RealtimeStatus>('disconnected')
  const onMovementRef = useRef(onMovement)
  const onReconnectRef = useRef(onReconnect)

  useEffect(() => {
    onMovementRef.current = onMovement
    onReconnectRef.current = onReconnect
  }, [onMovement, onReconnect])

  useEffect(() => {
    if (!enabled) {
      return
    }

    const socket = createStockSocket()
    const handleConnect = () => {
      setStatus('connected')
      onReconnectRef.current()
    }
    const handleDisconnect = () => setStatus('disconnected')
    const handleMovement = (event: StockUpdateEvent) => onMovementRef.current(event)

    socket.on('connect', handleConnect)
    socket.on('disconnect', handleDisconnect)
    socket.on('connect_error', handleDisconnect)
    socket.on('stock:update', handleMovement)

    return () => {
      socket.off('connect', handleConnect)
      socket.off('disconnect', handleDisconnect)
      socket.off('connect_error', handleDisconnect)
      socket.off('stock:update', handleMovement)
      socket.disconnect()
    }
  }, [enabled])

  return enabled ? status : 'disconnected'
}
