# Deploying StockRoom to Render (staging)

Week 2 goal: the first working slice of StockRoom running on Render by Day 9.

The deployment is described as code in [`render.yaml`](../render.yaml), a Render Blueprint. Creating
the Blueprint once sets up everything below. After that, every push to the connected branch redeploys
automatically.

## 1. What gets deployed

| Render resource | Name | Plan | Purpose |
|---|---|---|---|
| Web service (Node) | `stockroom-staging` | Free | Express API **and** the built React app, served from one URL |
| PostgreSQL 16 | `stockroom-db` | Free | Application database (`DATABASE_URL`) |
| Key Value (Redis-compatible) | `stockroom-kv` | Free | Redis for BullMQ (`REDIS_HOST` / `REDIS_PORT`) |

```
Browser ──https──► stockroom-staging (Express)
                     ├─ /            React app (frontend/dist)
                     ├─ /api/health  health checks
                     └─ /api/v1      feature APIs
                         ├──► stockroom-db  (internal network)
                         └──► stockroom-kv  (internal network)
```

Why one web service instead of a separate static site: the browser calls `/api` on the same origin,
so there's no CORS setup, no API URL to bake into the frontend build, and only one free instance.

## 2. One-time setup (repository admin)

1. Push the branch containing `render.yaml` to GitHub. Agree first with the team which branch
   staging tracks.
2. In the Render Dashboard: **New → Blueprint**. Connect the StockRoom GitHub repository and choose that
   branch. Render reads `render.yaml` and lists the three resources.
3. **Check the region before you apply.** `render.yaml` uses `oregon`. A database's region can't be
   changed later. Pick the region closest to the team and the client, update all three `region:` lines
   if needed, and push before creating the Blueprint.
4. Click **Apply**. Render creates the database and Key Value instance, then builds and deploys the web
   service.
5. When the deploy shows **Live**, open `https://stockroom-staging.onrender.com`. If the name was taken,
   Render adds a suffix; the dashboard shows the real URL.

No secrets have to be typed in. The database and Redis connection details are wired automatically by
`fromDatabase` / `fromService` in `render.yaml`.

## 3. How a deploy runs

| Step | Command (from `render.yaml`) | What it does |
|---|---|---|
| Build | `npm run render:build` | `npm ci` for backend and frontend (with devDependencies), `prisma generate`, compile the backend to `backend/dist`, build the frontend to `frontend/dist` |
| Start | `npm run render:start` | `prisma migrate deploy` (applies committed migrations), then `node dist/index.js` |
| Health check | `GET /api/health/ready` | Render only switches traffic to the new version once this returns 2xx |

- **Node version:** taken from `.nvmrc` (`22`). Setting a `NODE_VERSION` env var in Render overrides it.
- **Migrations:** Render's `preDeployCommand` is only available on paid plans, so migrations run at the
  start of the start command. When the schema workstream adds migrations under
  `backend/prisma/migrations/`, they're applied automatically on the next deploy. If a migration fails,
  the new version doesn't start and the previous version keeps serving.
- **Auto deploy:** `autoDeployTrigger: commit`. Changes that only touch `docs/**` or `*.md` don't
  trigger a deploy (`buildFilter`).

## 4. Environment variables

Set in `render.yaml`. Change them in the Blueprint, or under service → Environment.

| Variable | Value on Render | Notes |
|---|---|---|
| `NODE_ENV` | `production` | Enables production logging, trust proxy, HSTS and generic health errors |
| `PORT` | set by Render (10000) | Don't set it yourself |
| `DATABASE_URL` | from `stockroom-db` (internal connection string) | Secret, managed by Render |
| `REDIS_HOST`, `REDIS_PORT` | from `stockroom-kv` | Internal network only (`ipAllowList: []`) |
| `QUEUES_ENABLED` | `true` | BullMQ producers on; `/api/health/queues` checks them |
| `SERVE_FRONTEND` | `true` | The API serves `frontend/dist` and falls back to `index.html` for client routes |
| `FRONTEND_DIST_DIR` | `../frontend/dist` | Relative to `backend/` |
| `CORS_ORIGIN` | not set | Only needed if a frontend is hosted on a *different* origin |
| `RENDER_GIT_COMMIT` | set by Render | Shown as the build version on the status page and in `/api/health` |

Never commit real credentials. The `.env` files are local-only and git-ignored. The templates are
[`backend/.env.example`](../backend/.env.example), [`frontend/.env.example`](../frontend/.env.example)
and [`.env.example`](../.env.example).

## 5. Verify a deployment

Replace the URL with the real service URL:

```bash
URL=https://stockroom-staging.onrender.com
curl -s $URL/api/health          # API process is up, shows the commit
curl -s $URL/api/health/db       # PostgreSQL round trip (database name + server version)
curl -s $URL/api/health/redis    # Redis PING
curl -s $URL/api/health/queues   # BullMQ queue reachable
curl -s $URL/api/health/ready    # everything above; 503 if a dependency is down
```

Then open `$URL` in a browser. The **System status** page should show PostgreSQL, Redis and BullMQ
as **up**, and the header should say **API connected**.

In production, health responses never include hostnames or driver errors (they say `unavailable`). The
details go to the service **Logs** in Render.

## 6. Free-tier behaviour to expect

| Topic | Behaviour |
|---|---|
| Sleep | The free web service spins down after 15 minutes without traffic. The first request after that takes about 1 minute (cold start). |
| PostgreSQL | One free database per workspace, 1 GB. **It expires 30 days after creation**, then there's a 14-day grace period before deletion. No backups. Plan an upgrade or re-creation before then. |
| Key Value | One free instance, in memory only: queued jobs are lost if it restarts. Fine for staging. |
| Background worker | **No free plan.** See section 7. |
| Filesystem | Ephemeral. Don't store uploads on disk. |

## 7. BullMQ worker (optional, paid)

The web service only *produces* jobs. Consuming them needs the worker process (`backend/src/worker.ts`).
Render background workers start on the paid Starter plan, so the worker isn't in the default Blueprint.
When the data-import workstream needs it, add this to `render.yaml` once the team has approved the cost:

```yaml
  - type: worker
    runtime: node
    name: stockroom-worker
    plan: starter            # paid – no free plan for workers
    region: oregon
    buildCommand: npm run render:build
    startCommand: npm --prefix backend run start:worker
    envVars:
      - key: NODE_ENV
        value: production
      - key: DATABASE_URL
        fromDatabase: { name: stockroom-db, property: connectionString }
      - key: REDIS_HOST
        fromService: { type: keyvalue, name: stockroom-kv, property: host }
      - key: REDIS_PORT
        fromService: { type: keyvalue, name: stockroom-kv, property: port }
```

## 8. Before you push: verify locally

```bash
npm run infra:up            # PostgreSQL + Redis in Docker
npm run verify              # prisma validate, typecheck, lint, format, build, tests
```

To reproduce exactly what Render does, from a clean copy without `.env` files:

```bash
npm run render:build
# Same variables Render provides (values for the local Docker services):
NODE_ENV=production PORT=10000 SERVE_FRONTEND=true QUEUES_ENABLED=true \
DATABASE_URL="postgresql://…@localhost:5432/stockroom" REDIS_HOST=localhost REDIS_PORT=6379 \
npm run render:start
# then open http://localhost:10000 and check http://localhost:10000/api/health/ready
```

## 9. Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| Build fails at `npm ci` | `package-lock.json` is out of sync. Run `npm install` in that package and commit the lockfile. |
| Deploy stuck, then "health check failed" | `/api/health/ready` returns 503. Open Logs and look for `Health check failed` to see which component. Check that the database and Key Value are **Available**. |
| `P1001` / can't reach database at start | The database is still being created, or the region differs from the web service. Wait, or recreate in the same region. |
| `P3009` / failed migration | A migration failed on staging. Fix it in a new migration. Don't edit applied migrations. |
| Page loads but says "API unreachable" | The service is waking from sleep (wait about 1 minute), or `SERVE_FRONTEND`/`FRONTEND_DIST_DIR` is wrong. Check the `Serving frontend build` log line. |
| Blank page after deploy | Hard refresh. `index.html` is served `no-cache`; hashed assets are cached long-term. |

To roll back, use Render Dashboard → service → **Events** → pick the last good deploy → **Rollback**.
Database migrations aren't rolled back automatically.
