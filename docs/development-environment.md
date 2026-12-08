# StockRoom – Shared Development Environment

How the repository is set up, how to run it, and **where each workstream plugs in**.

| Workstream (Week 2) | Owner | Where it lives |
|---|---|---|
| Shared environment, first working slice on Render | Lal | everything described here, `render.yaml` |
| Prisma database schema | Madhumitha | `backend/prisma/schema.prisma`, `backend/prisma/migrations/` |
| Stock Movement Ledger API | Tshegofatso | `backend/src/modules/<ledger module>/`, mounted in `backend/src/routes/index.ts` |
| BullMQ client data import | Mujittapha | `backend/src/queues/` and a feature module |

The shared environment deliberately contains **no business schema, ledger or import code**, so the
workstreams don't conflict.

## 1. Run it locally

Prerequisites: Node.js 22 (`.nvmrc`), Docker Desktop.

```bash
npm run infra:up                       # PostgreSQL 16 + Redis 7 (docker-compose.yml)
cp backend/.env.example backend/.env   # fill in the DB password
cp frontend/.env.example frontend/.env.local
npm run setup                          # install both packages + prisma generate
npm run db:deploy                      # apply migrations (none yet)
npm run dev:api                        # terminal 1 – API on :5000
npm run dev:web                        # terminal 2 – UI on :5173 (proxies /api to the API)
npm run dev:worker                     # terminal 3 – optional BullMQ worker
```

Open http://localhost:5173. The **System status** page should show PostgreSQL, Redis and BullMQ as up.

Windows notes: if port 5000 is reserved (`netsh int ipv4 show excludedportrange protocol=tcp`), set
`PORT=5001` in `backend/.env` and `VITE_API_PROXY_TARGET=http://localhost:5001` in
`frontend/.env.local`. If a native PostgreSQL uses 5432, set `POSTGRES_HOST_PORT=5433` in the root
`.env` and use port 5433 in `DATABASE_URL`.

## 2. Quality gates

Run `npm run verify` before opening a PR. It runs Prisma validate, both type checks, ESLint, the
Prettier check, both builds and the backend and frontend tests.

| Command | Purpose |
|---|---|
| `npm run typecheck` / `lint` / `format` / `format:check` | Both packages |
| `npm test` | `test:backend` + `test:frontend` |
| `npm run test:backend` | Backend tests (Node test runner, real PostgreSQL + Redis, separate `stockroom_test` DB) |
| `npm run test:frontend` | Frontend tests (Vitest + React Testing Library, API mocked, no backend needed) |
| `npm --prefix frontend run test:watch` | Frontend tests in watch mode while you work |
| `npm --prefix backend run queue:check` | BullMQ round trip through the running worker |

Frontend tests sit next to the code they test (`*.test.ts(x)`); shared helpers such as `mockFetch`
are in `frontend/src/test/`.

**CI.** `.github/workflows/ci.yml` runs the same checks on every pull request into `Develop` or `main`
as five jobs: `lint`, `typecheck`, `build`, `backend-tests` (with PostgreSQL and Redis service
containers) and `frontend-tests`. Branch protection on `Develop` and `main` requires all five to pass,
plus one approval, before a PR can be merged. If a check fails, run the same command locally
(`npm run lint`, `npm run test:backend`, …) to reproduce it.

Formatting: one `.prettierrc.json` (120 columns, single quotes; the frontend has no semicolons).
ESLint uses flat configs per package with `eslint-config-prettier`. `.editorconfig` and `.gitattributes`
keep LF line endings across Windows, macOS and Linux.

## 3. Backend layout (`backend/src`)

| Path | Purpose |
|---|---|
| `config/env.ts` | All environment variables, validated with Zod at startup. **Add new variables here** and to `.env.example`. |
| `config/database.ts` | The single shared `prisma` client + DB health check. |
| `config/redis.ts` | Redis connection settings + health check. |
| `queues/` | BullMQ: `queueNames.ts` (registry), `connection.ts` (`getQueue`, connections, health), `workers/` |
| `middleware/` | Error handler (standard envelope), JSON 404, request logger |
| `routes/index.ts` | `/api/health` and `/api/v1`. **Feature routers are mounted here.** |
| `modules/health/` | Health endpoints (reference example of a module) |
| `services/transaction.ts` | `runInTransaction()` helper |
| `utils/` | `errors.ts`, `response.ts`, `validation.ts`, `logger.ts`, `timeout.ts` |
| `app.ts` / `index.ts` / `worker.ts` | App factory, API entrypoint, worker entrypoint |

### API conventions (shared by all modules)

- Success: `{ "success": true, "data": …, "meta"?: … }` via `sendSuccess()`.
- Error: `{ "success": false, "error": { "code", "message", "details"? } }`. Throw `AppError`
  subclasses from `utils/errors.ts`. Zod errors become `400 VALIDATION_ERROR`, and Prisma
  `P2002` / `P2003` / `P2025` are mapped automatically.
- Validate input with Zod in the controller (`schema.parse(req.body)`). Express 5 forwards async errors.
- Every business query must filter by the authenticated user's `company_id` (design document §6).
  Authentication isn't part of the shared environment yet. See open questions.

## 4. Integration points

### Prisma schema (Madhumitha)
- Add models to `backend/prisma/schema.prisma`, **below** the existing `generator` and `datasource`
  blocks. Keep the generator settings: the build depends on the output path and on ESM output.
- Create migrations with `npm --prefix backend run db:migrate -- --name <name>` and commit
  `backend/prisma/migrations/`. Render applies them on deploy (`prisma migrate deploy`).
- Import the client from `src/config/database.ts` (`prisma`) and types from `src/generated/prisma/client.js`.

### Stock Movement Ledger API (Tshegofatso)
- Create `backend/src/modules/<name>/` (routes, controller, service, schemas).
- Mount the router in `backend/src/routes/index.ts`: `apiV1.use('/movements', movementsRouter)`.
- Add frontend pages under `frontend/src/pages/`, a `<Route>` in `App.tsx` and a link in `Layout.tsx`.
  Call the API with `api.get/post` from `frontend/src/services/apiClient.ts` (paths relative to `/api`).

### BullMQ client data import (Mujittapha)
- Add a queue name to `QueueName` in `src/queues/queueNames.ts` and produce jobs with
  `getQueue(QueueName.X).add(...)`. Shared connection settings and defaults are in `src/queues/connection.ts`.
- Add the processor under `src/queues/workers/` and register it in the `workers` array in `src/worker.ts`.
- `QUEUES_ENABLED=false` turns producers off (tests do this). Render workers are paid; see
  `docs/deployment-render.md` §7.

## 5. Local database note

An earlier prototype (now archived in the git-ignored `.archive/` folder) created tables in the local
`stockroom` and `stockroom_test` databases. Before applying the real schema migrations, reset both
local databases. **This deletes all local data:**

```bash
cd backend
npx prisma migrate reset                                       # dev database (asks to confirm)
DATABASE_URL="<TEST_DATABASE_URL value>" npx prisma migrate reset   # test database
```

## 6. Open questions for the team / mentor

1. **Render region:** must be decided before the first deploy (the database region is permanent).
2. **Staging branch:** which branch should Render deploy (`main`, or a `staging` branch)?
3. **Authentication:** who owns login and company scoping (the `company_id` from the authenticated
   user)? It's needed by every business module.
4. **Free PostgreSQL expiry (30 days):** upgrade before the end of the internship, or recreate it?
5. **Worker cost:** is a paid Render worker approved for the data import, or should imports run in the
   web process for the staging demo?
6. **npm audit:** 4 high-severity advisories come from the Prisma 6 CLI's dependencies. The fix is a
   breaking upgrade to Prisma 7, which needs a team decision, coordinated with the schema workstream.
