import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useAsync } from './useAsync'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

describe('useAsync', () => {
  it('is loading, then exposes the resolved data', async () => {
    const { result } = renderHook(() => useAsync(() => Promise.resolve('a'), []))

    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.data).toBe('a')
    expect(result.current.error).toBeUndefined()
  })

  it('exposes a rejection as an Error', async () => {
    const { result } = renderHook(() => useAsync(() => Promise.reject('boom'), []))

    await waitFor(() => expect(result.current.loading).toBe(false))
    expect(result.current.error).toBeInstanceOf(Error)
    expect(result.current.error?.message).toBe('boom')
  })

  it('reload() re-runs the loader and keeps previous data while loading', async () => {
    const second = deferred<number>()
    const loader = vi.fn<() => Promise<number>>().mockResolvedValueOnce(1).mockReturnValueOnce(second.promise)
    const { result } = renderHook(() => useAsync(loader, []))
    await waitFor(() => expect(result.current.data).toBe(1))

    act(() => result.current.reload())

    expect(result.current.loading).toBe(true)
    expect(result.current.data).toBe(1)

    await act(async () => second.resolve(2))
    expect(result.current.loading).toBe(false)
    expect(result.current.data).toBe(2)
    expect(loader).toHaveBeenCalledTimes(2)
  })

  it('re-runs the loader when deps change', async () => {
    const { result, rerender } = renderHook(({ id }) => useAsync(() => Promise.resolve(`item-${id}`), [id]), {
      initialProps: { id: 1 },
    })
    await waitFor(() => expect(result.current.data).toBe('item-1'))

    rerender({ id: 2 })

    expect(result.current.loading).toBe(true)
    await waitFor(() => expect(result.current.data).toBe('item-2'))
  })

  it('ignores a stale result that arrives after deps changed', async () => {
    const slow = deferred<string>()
    const loaders: Record<number, () => Promise<string>> = {
      1: () => slow.promise,
      2: () => Promise.resolve('item-2'),
    }
    const { result, rerender } = renderHook(({ id }) => useAsync(loaders[id], [id]), { initialProps: { id: 1 } })

    rerender({ id: 2 })
    await waitFor(() => expect(result.current.data).toBe('item-2'))
    await act(async () => slow.resolve('item-1'))

    expect(result.current.data).toBe('item-2')
    expect(result.current.loading).toBe(false)
  })
})
