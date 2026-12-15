import { ErrorMessage, Loading } from '../components/Feedback'
import { useAsync } from '../hooks/useAsync'
import { ApiError } from '../services/apiClient'
import { healthApi } from '../services/health'
import type { DependencyCheck, ReadyResponse } from '../types/api'

/**
 * First working slice: proves browser → API → PostgreSQL / Redis / BullMQ
 * end to end, locally and on Render.
 */
export function StatusPage() {
  const live = useAsync(() => healthApi.live(), [])
  const ready = useAsync(() => healthApi.ready(), [])

  // A 503 from /ready still carries the per-dependency results in error.details.
  // The latest error wins over data kept from an earlier successful check.
  const checks = ready.error
    ? ready.error instanceof ApiError
      ? (ready.error.details as { checks?: ReadyResponse['checks'] } | undefined)?.checks
      : undefined
    : ready.data?.checks

  const reload = () => {
    live.reload()
    ready.reload()
  }

  return (
    <section>
      <div className="page-header">
        <h2>System status</h2>
        <button type="button" className="button-secondary" onClick={reload}>
          Re-check
        </button>
      </div>

      {live.data && (
        <p className="muted">
          API <strong>{live.data.service}</strong> · environment <strong>{live.data.environment}</strong> · build{' '}
          <code>{live.data.version}</code> · up {formatUptime(live.data.uptimeSeconds)}
        </p>
      )}
      <ErrorMessage error={live.error} />

      {ready.loading && !checks && <Loading label="Checking dependencies…" />}
      {checks && (
        <div className="stats">
          <CheckCard title="PostgreSQL" check={checks.database} detail={databaseDetail(checks.database)} />
          <CheckCard title="Redis" check={checks.redis} />
          <CheckCard title="BullMQ queues" check={checks.queues} />
        </div>
      )}
      {!checks && <ErrorMessage error={ready.error} />}
    </section>
  )
}

function CheckCard({ title, check, detail }: { title: string; check: DependencyCheck; detail?: string }) {
  return (
    <div className={`stat check-${check.status}`}>
      <div className="stat-label">{title}</div>
      <div className="stat-value">{check.status}</div>
      <div className="muted small">
        {check.status === 'up' && `${check.latencyMs} ms${detail ? ` · ${detail}` : ''}`}
        {check.status === 'down' && check.error}
        {check.status === 'disabled' && 'Disabled by configuration'}
      </div>
    </div>
  )
}

function databaseDetail(check: DependencyCheck): string | undefined {
  if (check.status !== 'up') return undefined
  return `${String(check.database)} · PostgreSQL ${String(check.serverVersion)}`
}

function formatUptime(seconds: number): string {
  if (seconds < 60) return `${seconds}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`
}
