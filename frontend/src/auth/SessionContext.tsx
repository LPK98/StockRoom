import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { api } from '../services/apiClient'
import { clearSession, readSession, writeSession, type AuthSession } from '../services/session'
import { SessionContext } from './sessionContextValue'

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(() => readSession())

  const login = useCallback(async (email: string, password: string) => {
    const nextSession = await api.post<AuthSession>('/v1/auth/login', { email, password })
    writeSession(nextSession)
    setSession(nextSession)
  }, [])

  const logout = useCallback(() => {
    clearSession()
    setSession(null)
  }, [])

  const value = useMemo(() => ({ session, login, logout }), [session, login, logout])
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}
