import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { fail, liveData, mockFetch, ok, readyData } from '../test/fetchMock'
import { StatusPage } from './StatusPage'

function card(title: string) {
  return screen.getByText(title).closest('.stat') as HTMLElement
}

describe('StatusPage', () => {
  it('shows API info and a card per dependency when everything is up', async () => {
    mockFetch({ '/api/health': ok(liveData), '/api/health/ready': ok(readyData()) })
    render(<StatusPage />)

    expect(await screen.findByText('stockroom-api')).toBeInTheDocument()
    expect(screen.getByText('test')).toBeInTheDocument()
    expect(screen.getByText('abc1234')).toBeInTheDocument()
    expect(screen.getByText(/up 1h 2m/)).toBeInTheDocument()

    expect(await screen.findByText('PostgreSQL')).toBeInTheDocument()
    expect(within(card('PostgreSQL')).getByText('12 ms · stockroom · PostgreSQL 16.4')).toBeInTheDocument()
    expect(within(card('Redis')).getByText('3 ms')).toBeInTheDocument()
    expect(within(card('BullMQ queues')).getByText('Disabled by configuration')).toBeInTheDocument()
  })

  it('still shows per-dependency cards when /ready returns 503', async () => {
    const { checks } = readyData()
    mockFetch({
      '/api/health': ok(liveData),
      '/api/health/ready': fail(503, 'NOT_READY', 'Not ready', {
        checks: { ...checks, redis: { status: 'down', error: 'ECONNREFUSED' } },
      }),
    })
    render(<StatusPage />)

    expect(await screen.findByText('Redis')).toBeInTheDocument()
    expect(within(card('Redis')).getByText('down')).toBeInTheDocument()
    expect(within(card('Redis')).getByText('ECONNREFUSED')).toBeInTheDocument()
    expect(within(card('PostgreSQL')).getByText('up')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows a dependency going down after Re-check', async () => {
    const { checks } = readyData()
    mockFetch({
      '/api/health': ok(liveData),
      '/api/health/ready': [
        ok(readyData()),
        fail(503, 'NOT_READY', 'Not ready', {
          checks: { ...checks, redis: { status: 'down', error: 'ECONNREFUSED' } },
        }),
      ],
    })
    render(<StatusPage />)
    expect(await screen.findByText('3 ms')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Re-check' }))

    expect(await screen.findByText('ECONNREFUSED')).toBeInTheDocument()
    expect(within(card('Redis')).getByText('down')).toBeInTheDocument()
  })

  it('shows an error instead of stale cards when the API becomes unreachable', async () => {
    mockFetch({
      '/api/health': ok(liveData),
      '/api/health/ready': [ok(readyData()), { networkError: true }],
    })
    render(<StatusPage />)
    await screen.findByText('PostgreSQL')

    await userEvent.click(screen.getByRole('button', { name: 'Re-check' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Cannot reach the API')
    expect(screen.queryByText('PostgreSQL')).not.toBeInTheDocument()
  })

  it('shows an error and no cards when the API is unreachable', async () => {
    mockFetch({ '/api/health': { networkError: true }, '/api/health/ready': { networkError: true } })
    render(<StatusPage />)

    const alerts = await screen.findAllByRole('alert')
    expect(alerts).toHaveLength(2)
    alerts.forEach((alert) => expect(alert).toHaveTextContent('Cannot reach the API'))
    expect(screen.queryByText('PostgreSQL')).not.toBeInTheDocument()
  })

  it('re-fetches both endpoints on Re-check', async () => {
    const fetchMock = mockFetch({ '/api/health': ok(liveData), '/api/health/ready': ok(readyData()) })
    render(<StatusPage />)
    await screen.findByText('PostgreSQL')

    await userEvent.click(screen.getByRole('button', { name: 'Re-check' }))

    const paths = () => fetchMock.mock.calls.map(([input]) => new URL(String(input)).pathname)
    await vi.waitFor(() => expect(paths().filter((p) => p === '/api/health')).toHaveLength(2))
    expect(paths().filter((p) => p === '/api/health/ready')).toHaveLength(2)
  })
})
