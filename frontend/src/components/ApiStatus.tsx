import { useAsync } from '../hooks/useAsync'
import { ApiError } from '../services/apiClient'
import { healthApi } from '../services/health'

/** Small connectivity indicator: calls GET /api/health/ready through the configured API base URL. */
export function ApiStatus() {
  const health = useAsync(() => healthApi.ready(), [])

  let label = 'Checking API…'
  let className = 'api-status'
  // The latest error wins over data kept from an earlier successful check.
  if (!health.loading && health.error) {
    label = health.error instanceof ApiError && health.error.status === 503 ? 'API degraded' : 'API unreachable'
    className += ' down'
  } else if (!health.loading && health.data) {
    label = 'API connected'
    className += ' up'
  }

  return (
    <button type="button" className={className} onClick={health.reload} title="Click to re-check /api/health/ready">
      <span className="dot" aria-hidden="true" />
      {label}
    </button>
  )
}
