import { useContext } from 'react'
import { SessionContext } from './sessionContextValue'
import type { SessionContextValue } from './sessionTypes'

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext)
  if (!value) throw new Error('useSession must be used inside SessionProvider')
  return value
}
