import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useSession } from '../auth/useSession'
import { ErrorMessage, Loading } from '../components/Feedback'
import { ApiError, api } from '../services/apiClient'
import { useStockRealtime } from '../realtime/useStockRealtime'
import type { StockUpdateEvent } from '../realtime/stockSocket'

interface StockSite {
  siteId: string
  siteCode: string
  siteName: string
  quantity: number
  availableQuantity: number
}

interface StockItem {
  id: string
  name: string
  genericName: string | null
  totalOnHand: number
  totalInTransit: number
  sites: StockSite[]
}

export function StockPage() {
  const { session, login, logout } = useSession()
  const [items, setItems] = useState<StockItem[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<Error | null>(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [signingIn, setSigningIn] = useState(false)
  const [loginError, setLoginError] = useState<Error | null>(null)
  const itemRequestVersions = useRef(new Map<string, number>())
  const fullRequestVersion = useRef(0)

  const loadAll = useCallback(async () => {
    const version = ++fullRequestVersion.current
    await Promise.resolve()
    setLoading(true)
    try {
      const result = await api.get<StockItem[]>('/v1/stock')
      if (version === fullRequestVersion.current) setItems(result)
      setError(null)
    } catch (cause) {
      const nextError = cause instanceof Error ? cause : new Error('Could not load stock')
      setError(nextError)
      if (nextError instanceof ApiError && nextError.status === 401) logout()
    } finally {
      if (version === fullRequestVersion.current) setLoading(false)
    }
  }, [logout])

  const loadItem = useCallback(
    async (itemId: string) => {
      const version = (itemRequestVersions.current.get(itemId) ?? 0) + 1
      const fullVersionAtStart = fullRequestVersion.current
      itemRequestVersions.current.set(itemId, version)
      try {
        const result = await api.get<StockItem[]>('/v1/stock', { productId: itemId })
        if (fullVersionAtStart !== fullRequestVersion.current || itemRequestVersions.current.get(itemId) !== version)
          return
        const updated = result[0]
        setItems((current) => {
          if (!updated) return current.filter((item) => item.id !== itemId)
          const exists = current.some((item) => item.id === itemId)
          return exists ? current.map((item) => (item.id === itemId ? updated : item)) : [...current, updated]
        })
      } catch (cause) {
        const nextError = cause instanceof Error ? cause : new Error('Could not refresh stock')
        setError(nextError)
        if (nextError instanceof ApiError && nextError.status === 401) logout()
      }
    },
    [logout],
  )

  useEffect(() => {
    if (!session) return
    let cancelled = false
    void Promise.resolve().then(() => {
      if (!cancelled) return loadAll()
    })
    return () => {
      cancelled = true
      fullRequestVersion.current += 1
    }
  }, [session, loadAll])

  const onMovement = useCallback(
    (event: StockUpdateEvent) => {
      void loadItem(event.itemId)
    },
    [loadItem],
  )
  const realtimeStatus = useStockRealtime(Boolean(session), onMovement, loadAll)

  const submitLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setSigningIn(true)
    setLoginError(null)
    try {
      await login(email, password)
      setPassword('')
    } catch (cause) {
      setLoginError(cause instanceof Error ? cause : new Error('Sign in failed'))
    } finally {
      setSigningIn(false)
    }
  }

  if (!session) {
    return (
      <section className="card session-card">
        <h2>Sign in to view stock</h2>
        <form className="form" onSubmit={submitLogin}>
          <label className="field">
            Work email
            <input
              type="email"
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </label>
          <label className="field">
            Password
            <input
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
          </label>
          <ErrorMessage error={loginError} />
          <button type="submit" disabled={signingIn}>
            {signingIn ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      </section>
    )
  }

  return (
    <section>
      <div className="page-header">
        <div>
          <h2>Stock on hand</h2>
          <p className="muted small">
            Signed in as {session.user.name} · live updates {realtimeStatus}
          </p>
        </div>
        <div className="actions">
          <button type="button" className="button-secondary" onClick={() => void loadAll()} disabled={loading}>
            Refresh
          </button>
          <button type="button" className="button-secondary" onClick={logout}>
            Sign out
          </button>
        </div>
      </div>
      {loading && items.length === 0 && <Loading label="Loading stock…" />}
      <ErrorMessage error={error} />
      {!loading && items.length === 0 && !error && <p className="muted">No stock items found.</p>}
      {items.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Item</th>
              <th>Sites</th>
              <th className="num">On hand</th>
              <th className="num">In transit</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.id}>
                <td>
                  <strong>{item.name}</strong>
                  {item.genericName && <div className="muted small">{item.genericName}</div>}
                </td>
                <td>{item.sites.map((site) => `${site.siteCode}: ${site.quantity}`).join(' · ') || '—'}</td>
                <td className="num">{item.totalOnHand}</td>
                <td className="num">{item.totalInTransit}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
