import type { ReactNode } from 'react'
import { ApiError } from '../services/apiClient'

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return <p className="muted">{label}</p>
}

/** Shows an API error, including field-level validation details when present. */
export function ErrorMessage({ error }: { error: unknown }) {
  if (!error) return null
  const message = error instanceof Error ? error.message : String(error)
  const details = error instanceof ApiError ? error.details : undefined
  const code = error instanceof ApiError ? error.code : undefined

  return (
    <div className="alert alert-error" role="alert">
      <strong>{message}</strong>
      {code && <span className="muted"> ({code})</span>}
      {Array.isArray(details) && (
        <ul>
          {details.map((detail, index) => (
            <li key={index}>{formatDetail(detail)}</li>
          ))}
        </ul>
      )}
      {details !== undefined && !Array.isArray(details) && (
        <pre className="details">{JSON.stringify(details, null, 2)}</pre>
      )}
    </div>
  )
}

function formatDetail(detail: unknown): string {
  if (detail && typeof detail === 'object' && 'path' in detail && 'message' in detail) {
    const { path, message } = detail as { path: string; message: string }
    return path ? `${path}: ${message}` : message
  }
  return JSON.stringify(detail)
}

export function SuccessMessage({ children }: { children: ReactNode }) {
  return (
    <div className="alert alert-success" role="status">
      {children}
    </div>
  )
}
