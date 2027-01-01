const SESSION_KEY = 'stockroom.session'

export interface SessionUser {
  id: string
  companyId: string
  name: string
  email: string
  role: string
  siteIds: string[]
}

export interface AuthSession {
  token: string
  user: SessionUser
}

export function readSession(): AuthSession | null {
  try {
    const raw = window.localStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as Partial<AuthSession>
    if (typeof value.token !== 'string' || !value.user || typeof value.user.id !== 'string') return null
    return value as AuthSession
  } catch {
    return null
  }
}

export function getSessionToken(): string | null {
  return readSession()?.token ?? null
}

export function writeSession(session: AuthSession): void {
  window.localStorage.setItem(SESSION_KEY, JSON.stringify(session))
}

export function clearSession(): void {
  window.localStorage.removeItem(SESSION_KEY)
}
