import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ApiError } from '../services/apiClient'
import { ErrorMessage, Loading, SuccessMessage } from './Feedback'

describe('ErrorMessage', () => {
  it('renders nothing without an error', () => {
    const { container } = render(<ErrorMessage error={undefined} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the message, code and field-level validation details', () => {
    const error = new ApiError(422, 'VALIDATION_ERROR', 'Invalid body', [
      { path: 'name', message: 'Required' },
      { path: '', message: 'Too many' },
    ])
    render(<ErrorMessage error={error} />)

    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Invalid body')
    expect(alert).toHaveTextContent('(VALIDATION_ERROR)')
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['name: Required', 'Too many'])
  })

  it('shows object details as formatted JSON', () => {
    const details = { checks: { redis: 'down' } }
    const { container } = render(<ErrorMessage error={new ApiError(503, 'NOT_READY', 'Not ready', details)} />)
    expect(container.querySelector('pre')?.textContent).toBe(JSON.stringify(details, null, 2))
  })

  it('shows a plain Error without code or details', () => {
    render(<ErrorMessage error={new Error('x')} />)
    expect(screen.getByRole('alert')).toHaveTextContent(/^x$/)
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })
})

describe('Loading and SuccessMessage', () => {
  it('Loading shows its label', () => {
    render(<Loading label="Fetching items…" />)
    expect(screen.getByText('Fetching items…')).toBeInTheDocument()
  })

  it('SuccessMessage renders its children in a status region', () => {
    render(<SuccessMessage>Saved</SuccessMessage>)
    expect(screen.getByRole('status')).toHaveTextContent('Saved')
  })
})
