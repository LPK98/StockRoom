import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { fail, mockFetch, ok, readyData } from '../test/fetchMock'
import { ApiStatus } from './ApiStatus'

describe('ApiStatus', () => {
  it('shows "API connected" when the API is ready', async () => {
    mockFetch({ '/api/health/ready': ok(readyData()) })
    render(<ApiStatus />)
    expect(await screen.findByRole('button', { name: /API connected/ })).toBeInTheDocument()
  })

  it('shows "API degraded" when /ready returns 503', async () => {
    mockFetch({ '/api/health/ready': fail(503, 'NOT_READY', 'Not ready') })
    render(<ApiStatus />)
    expect(await screen.findByRole('button', { name: /API degraded/ })).toBeInTheDocument()
  })

  it('shows "API unreachable" when the request fails', async () => {
    mockFetch({ '/api/health/ready': { networkError: true } })
    render(<ApiStatus />)
    expect(await screen.findByRole('button', { name: /API unreachable/ })).toBeInTheDocument()
  })

  it('re-checks the API when clicked', async () => {
    const fetchMock = mockFetch({ '/api/health/ready': [{ networkError: true }, ok(readyData())] })
    render(<ApiStatus />)

    await userEvent.click(await screen.findByRole('button', { name: /API unreachable/ }))

    expect(await screen.findByRole('button', { name: /API connected/ })).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('shows "API unreachable" when a re-check fails after being connected', async () => {
    mockFetch({ '/api/health/ready': [ok(readyData()), { networkError: true }] })
    render(<ApiStatus />)

    await userEvent.click(await screen.findByRole('button', { name: /API connected/ }))

    expect(await screen.findByRole('button', { name: /API unreachable/ })).toBeInTheDocument()
  })
})
