# StockRoom
Multi-company Inventory Management System

Client: Greenkettle Pharmacy Group · Phase 1 – Inventory Core · LogicVeda internship

| Document | Contents |
|---|---|
| [docs/design-document.md](docs/design-document.md) | Phase 1 design |
| [docs/development-environment.md](docs/development-environment.md) | Local setup, quality gates, code layout, **integration points per workstream** |
| [docs/deployment-render.md](docs/deployment-render.md) | Render staging deployment (Blueprint, env vars, health checks, troubleshooting) |

## Current state: first working slice

A minimal integrated application: **React UI → Express API → PostgreSQL / Redis / BullMQ**, with
health checks, deployable to Render as one service. Business features are being built by the
workstreams (Prisma schema, Stock Movement Ledger API, BullMQ data import) on top of this foundation.

## Stack

| Layer | Technology |
|---|---|
| Frontend | React 18, TypeScript, Vite, React Router 7 |
| Backend | Node.js 22, Express 5, TypeScript, Zod |
| Database | PostgreSQL 16, Prisma 6 |
| Jobs | Redis 7 (Render Key Value on staging), BullMQ |
| Tooling | ESLint, Prettier, EditorConfig, Docker Compose |
| Hosting | Render (Blueprint in `render.yaml`) |

## Quick start

```bash
npm run infra:up                       # PostgreSQL + Redis (Docker)
cp backend/.env.example backend/.env   # then fill in the DB password
cp frontend/.env.example frontend/.env.local
npm run setup                          # install + prisma generate
npm run dev:api                        # API  http://localhost:5000
npm run dev:web                        # UI   http://localhost:5173
```

Open http://localhost:5173. The System status page shows PostgreSQL, Redis and BullMQ as **up**.

## Commands (repository root)

| Command | What it does |
|---|---|
| `npm run setup` | Install backend + frontend dependencies and generate the Prisma client |
| `npm run infra:up` / `infra:down` / `infra:status` | Start / stop / inspect PostgreSQL + Redis |
| `npm run dev:api` / `dev:worker` / `dev:web` | API, BullMQ worker, Vite dev server (one terminal each) |
| `npm run db:deploy` | Apply committed Prisma migrations |
| `npm run typecheck` / `lint` / `format` / `format:check` | Checks for both packages |
| `npm run build` / `npm test` | Build both packages / backend + frontend tests |
| `npm run verify` | Everything above. **Run before every PR** |
| `npm run render:build` / `render:start` | Exactly what Render runs |

## Health checks

`GET /api/health` (API) · `/api/health/db` (PostgreSQL) · `/api/health/redis` (Redis) ·
`/api/health/queues` (BullMQ) · `/api/health/ready` (all of them; Render's health check, 503 if any is down).
