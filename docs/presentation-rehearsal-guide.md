# StockRoom Release 1.0 – Live Presentation & Rehearsal Guide

Prepared for the Week 4 client & mentor review (BRD Section 12 & Annexure A.4: **8 minutes max** end-to-end team presentation + live on-the-spot modification per member).

---

## 1. "Start Here" – 3 Bullet Points per Member (What It Does & How It Is Tested)

### Madhumitha — Prisma Schema, Multi-Company Isolation & Greenkettle BRD APIs

- **What it does:** Defines the company-scoped PostgreSQL schema (`Company`, `Site`, `Location`, `Role`, `Staff`, `StaffSite`, `Item`, `ItemVariant`, `Supplier`, `Batch`, `StockMovement`, plus `PurchaseOrder`, `Transfer`, `Issue`, `StockCount`, and `SupplierReturn`) with composite foreign keys so every record belongs to one company and every stock change is an append-only ledger entry.
- **What it enforces:** Implements JWT + `scrypt` authentication (`POST /api/v1/auth/login`), company isolation across all `/api/v1/*` endpoints, `pg_advisory_xact_lock` concurrency protection, automatic FEFO allocation, `PHARMACIST`-only Schedule H issuance, PO over-receipt refusal, two-step transfer receive locks, blind count approval limits, and near-expiry supplier returns.
- **How it is tested:** Verified via `backend/tests/schema-constraints.test.ts` (company-scoped `itemCode` uniqueness + movement item/variant/batch FK & idempotency), `backend/tests/company-isolation.test.ts` (cross-company stock/product/report access returns missing or `404 NOT_FOUND`), and `backend/tests/brd-requirements.test.ts` (FEFO unit checks + 50 concurrent issues, Schedule H, over-receipt, double-receive, count thresholds, and near-expiry returns).

### Lal — Shared Environment, Health Checks, Frontend Shell & CI/CD

- **What it does:** Provides the Express 5 + React 18 + TypeScript workspace, Docker Compose (`PostgreSQL 16` + `Redis 7`), Render Blueprint (`render.yaml`), and `/api/health/*` readiness endpoints wired to the Status Page UI.
- **What it enforces:** Standardizes JSON success/error envelopes (`errorHandler.ts`), Zod env validation (`env.ts`), and automated GitHub Actions quality gates (`lint`, `typecheck`, `build`, `backend-tests`, `frontend-tests` in `.github/workflows/ci.yml`).
- **How it is tested:** Verified via `backend/tests/health.test.ts`, `backend/tests/frontend-serving.test.ts`, and frontend Vitest suites (`frontend/src/App.test.tsx`, `StatusPage.test.tsx`, `ApiStatus.test.tsx`, `Feedback.test.tsx`, `useAsync.test.ts`, `apiClient.test.ts`).

### Tshegofatso (Kitso) — Stock Movement Ledger & FEFO Allocation Logic

- **What it does:** Defines Zod validation schemas (`backend/src/modules/movements/movements.schemas.ts`) and pure ledger calculation / FEFO allocation logic (`movements.logic.ts` on branch `Tshegofatso-Web-collab-patch-1`).
- **What it enforces:** Computes stock-on-hand per `(companyId, siteId, itemId, batchNumber, expiryDate)`, rejects zero/negative quantities, and allocates earliest-expiry unexpired batches first.
- **How it is tested:** Verified via `backend/src/modules/movements/movements.logic.test.ts` (6 tests covering receive-minus-issue math, site isolation, zero-quantity rejection, FEFO ordering, expired-batch blocking, and insufficient-stock errors).

### Mujittapha — BullMQ Excel Data Import & Validation

- **What it does:** Parses Greenkettle's `GK_ITEM_EXPORT_19NOV.xlsx` (`ITEM_EXPORT` worksheet) via BullMQ jobs (`backend/src/modules/data-import/` and `backend/src/queues/workers/data-import.worker.ts` on branch `feat/backend-data-import-integration`).
- **What it enforces:** Validates the exact 16-column header sequence, checks expiry formats (`DD-MM-YYYY`, `Mon-YYYY`, `MM/YY`, or Excel dates), validates numeric site stock columns (`QTY_S01..S06`, `QTY_WH`), and builds a row-by-row import report.
- **How it is tested:** Verified via `backend/tests/data-import.test.ts` (header validation, row-number preservation, Excel date parsing, invalid quantity/expiry reporting, and worker job execution).

---

## 2. Madhumitha's 5-Minute Live Presentation Script (Speak Without Notes)

Use this 5-block structure (~1 minute per block = **5 minutes**):

1. **Minute 1 — Problem & Schema Foundation (`backend/prisma/schema.prisma`)**
   - Explain Greenkettle's problem: 6 retail pharmacies + 1 Satpur warehouse, unlinked desktop software, 4% expired write-offs, and untracked stock edits.
   - Show the core entity hierarchy: `Company -> Site (WH, S01..S06) -> Location`, `Role -> Staff -> StaffSite`, `Item -> ItemVariant`, `Supplier -> Batch`, and `StockMovement`.
   - Highlight the critical uniqueness rule: `@@unique([companyId, itemCode])` on `ItemVariant` so `ITEM001` cannot repeat inside Greenkettle, while another company can still reuse `ITEM001`.
2. **Minute 2 — Database-Level Integrity & Data Import Alignment**
   - Explain the composite foreign keys (`@@unique([companyId, id])`, `@@unique([companyId, itemId, id])`, `@@unique([companyId, itemVariantId, id])`) that make cross-company links or mismatched `itemId`/`itemVariantId`/`batchId` impossible in PostgreSQL.
   - Explain the three import-readiness decisions: `Batch.isAutoGenerated` for opening-stock rows without a batch column, nullable `Batch.expiryDate` (`DateTime?`) so missing dates are never fabricated, `Staff.isSystem` for the system import user, and `StockMovement.idempotencyKey` (`@@unique([companyId, idempotencyKey])`) so re-running an import never duplicates stock.
3. **Minute 3 — Multi-Company Isolation & Access Control (`src/middleware/auth.ts`, `auth.routes.ts`)**
   - Walk through `POST /api/v1/auth/login` (`scrypt` password check + JWT with `companyId` and `role`) and `requireAuth` (verifies `Staff.isActive` on every call so deactivated staff are blocked the same day).
   - Explain `requireSiteAccess` (users see stock across all 7 sites in their company, but can only dispatch/issue/count at assigned sites) and Annexure A.2: any request referencing another company's ID returns `404 NOT_FOUND`.
4. **Minute 4 — BRD Core Workflows & Concurrency (`src/modules/*`)**
   - Walk through the fixed APIs:
     - **Receiving** (`POST /api/v1/receipts`): requires batch + expiry and rejects over-receipt (`OVER_RECEIPT`).
     - **Transfers** (`POST /api/v1/transfers` & `/:id/receive`): automatic FEFO, `inTransit` visibility, `FOR UPDATE` lock to prevent double-receiving, and `SHORTFALL_OPEN` when shortfall > 2%.
     - **Issues** (`POST /api/v1/issues`): automatic FEFO, blocks expired/return-staged batches, enforces `PHARMACIST`-only Schedule H issuance with prescriber details.
     - **Counts & Returns** (`POST /api/v1/counts`, `/:id/approve`, `GET /api/v1/reports/returns`): blind count (`expectedQuantity` hidden), approval thresholds (`max(1, 0.5%)` for Store Manager, `>50` units or `>Rs. 5,000` for Admin), and `pg_advisory_xact_lock` preventing negative stock across 50 concurrent requests.
5. **Minute 5 — Live Automated Test Proof**
   - Point to `docs/brd-traceability.md` and the three test suites (`schema-constraints.test.ts`, `company-isolation.test.ts`, `brd-requirements.test.ts`), showing how every Greenkettle acceptance test is automated.

---

## 3. Live On-the-Spot Modification Drills (Practice Before Review)

Every member must be able to make **one small change live** and prove it works. Below are ready-to-rehearse 2-minute drills (revert changes after rehearsing with `git checkout -- <file>`).

### Madhumitha's Drills (Pick Any One During Rehearsal)

- **Drill A — Add `category` field to `GET /api/v1/products` response or search by `manufacturer`:**
  - File: `backend/src/modules/products/products.routes.ts`
  - Change: In the `OR` search array (around line 29), add `{ manufacturer: { contains: search, mode: 'insensitive' } }` so searching by manufacturer name returns matching items.
  - Verify live:
    ```powershell
    npm --prefix backend run typecheck
    npm --prefix backend run lint
    npm --prefix backend run build
    ```
- **Drill B — Adjust Store Manager count approval limit or Admin threshold:**
  - File: `backend/src/modules/counts/counts.routes.ts`
  - Change: Locate `const storeManagerLimit = Math.max(1, 0.005 * expected);` (or the `50` units / `5000` Rs. Admin check) and adjust the threshold or error message, then re-run `typecheck` + `brd-requirements.test.ts`.
- **Drill C — Change default near-expiry window or expose `manufacturer` in `GET /api/v1/stock`:**
  - File: `backend/src/modules/stock/stock.service.ts` or `backend/src/modules/reports/reports.routes.ts`
  - Change: Add `nearExpiryDays` override parameter or include `hsnCode` in the `getCompanyStockView` `select` block.
  - Verify live:
    ```powershell
    npm --prefix backend run typecheck
    node --import tsx --test --test-name-pattern="FEFO & password unit checks" backend/tests/brd-requirements.test.ts
    ```

### Teammate Drills (Coordinate During Team Rehearsal)

- **Lal:** Add a field (e.g., `environment: env.NODE_ENV`) to `/api/health` in `backend/src/modules/health/health.routes.ts` and update `backend/tests/health.test.ts` + Status UI.
- **Tshegofatso:** Update tie-breaker sorting or add a new validation constraint in `backend/src/modules/movements/movements.logic.ts` and verify with `movements.logic.test.ts`.
- **Mujittapha:** Add a summary counter or new format check in `backend/src/modules/data-import/spreadsheet.validation.ts` and verify with `backend/tests/data-import.test.ts`.

---

## 4. End-to-End 8-Minute Team Run-of-Show (Rehearsal Checklist)

| Time          | Owner           | Segment                                                                                   |
| ------------- | --------------- | ----------------------------------------------------------------------------------------- |
| `0:00 – 1:30` | **Lal**         | Architecture overview, Render deployment, `/api/health/ready`, CI quality gates           |
| `1:30 – 3:30` | **Madhumitha**  | Prisma schema (`Company` → `StockMovement`), multi-company isolation (`404`), auth & RBAC |
| `3:30 – 5:00` | **Mujittapha**  | BullMQ Excel import (`GK_ITEM_EXPORT_19NOV.xlsx`), validation & row-by-row report         |
| `5:00 – 6:30` | **Tshegofatso** | Stock on hand ledger, FEFO batch selection, receiving/transfers/issues/counts flow        |
| `6:30 – 8:00` | **All**         | Live test run summary + Q&A / live on-the-spot code modification                          |

### Pre-Demo Verification Commands

Run before the live presentation (with PostgreSQL + Redis running for full integration tests):

```powershell
npm run verify
```

Without local Docker/PostgreSQL running, verify offline checks & unit tests:

```powershell
npm --prefix backend run prisma:validate
npm --prefix backend run typecheck
npm --prefix backend run lint
npm --prefix backend run format:check
npm --prefix backend run build
node --import tsx --test --test-name-pattern="FEFO & password unit checks" backend/tests/brd-requirements.test.ts
```
