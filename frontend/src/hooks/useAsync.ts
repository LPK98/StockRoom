import { useCallback, useEffect, useState } from 'react'

export interface AsyncState<T> {
  data: T | undefined
  error: Error | undefined
  loading: boolean
  reload: () => void
}

interface Settled<T> {
  key: string
  data: T | undefined
  error: Error | undefined
}

/**
 * Runs an async loader whenever `deps` (primitives) change, or on reload().
 * `loading` is derived (no synchronous setState inside the effect).
 */
export function useAsync<T>(loader: () => Promise<T>, deps: readonly unknown[]): AsyncState<T> {
  const [version, setVersion] = useState(0)
  const [settled, setSettled] = useState<Settled<T>>()
  const key = JSON.stringify([deps, version])

  useEffect(() => {
    let cancelled = false
    loader().then(
      (data) => {
        if (!cancelled) setSettled({ key, data, error: undefined })
      },
      (err: unknown) => {
        if (!cancelled)
          setSettled((prev) => ({ key, data: prev?.data, error: err instanceof Error ? err : new Error(String(err)) }))
      },
    )
    return () => {
      cancelled = true
    }
    // Re-run only when the serialised deps or the reload counter change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const reload = useCallback(() => setVersion((v) => v + 1), [])
  const current = settled?.key === key
  return { data: settled?.data, error: current ? settled?.error : undefined, loading: !current, reload }
}
