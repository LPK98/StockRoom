import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import App from './App'
import { liveData, mockFetch, ok, readyData } from './test/fetchMock'

describe('App routing', () => {
  beforeEach(() => {
    mockFetch({ '/api/health': ok(liveData), '/api/health/ready': ok(readyData()) })
  })

  it('shows the status page at / with its nav link active', async () => {
    window.history.pushState({}, '', '/')
    render(<App />)

    expect(screen.getByRole('heading', { name: 'System status' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'System status' })).toHaveClass('active')
    await screen.findByText('PostgreSQL')
  })

  it('shows "Page not found" for unknown routes, with a link back', async () => {
    window.history.pushState({}, '', '/nope')
    render(<App />)

    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'System status' })).not.toHaveClass('active')

    await userEvent.click(screen.getByRole('link', { name: 'Back to system status' }))

    expect(screen.getByRole('heading', { name: 'System status' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/')
    await screen.findByText('PostgreSQL')
  })
})
