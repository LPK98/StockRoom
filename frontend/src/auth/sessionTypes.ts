import type { AuthSession } from '../services/session'

export interface SessionContextValue {
  session: AuthSession | null
  login: (email: string, password: string) => Promise<void>
  logout: () => void
}
