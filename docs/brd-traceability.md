# Greenkettle BRD v1.0 – Requirements Traceability & Verification Checklist

Maps every client-specific requirement in `Greenkettle-BRD-v1.0.pdf` (Section 7, Section 11, Section 12, Annexure A) to its schema, API implementation, and automated test.

## 1. Sites, Users & Access (Section 7.1, Annexure A.2)

| Ref      | Requirement                                                       | Implementation                                                              | Verified By                       |
| -------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------- |
| R1       | One login per person; tied to one or more sites and one role      | `Staff` (`email @unique`, `roleId`), `StaffSite`, `POST /api/v1/auth/login` | `tests/brd-requirements.test.ts`  |
| R2       | User sees stock at all company sites, acts only at assigned sites | `GET /api/v1/stock`, `requireSiteAccess()` in `src/middleware/auth.ts`      | `tests/brd-requirements.test.ts`  |
| R3 / A.2 | Multi-company isolation; cross-company request returns not found  | `companyId` scoping + composite FKs in `schema.prisma`, `NotFoundError`     | `tests/company-isolation.test.ts` |
| R4       | User who leaves can be switched off the same day                  | `Staff.isActive` checked on login and in `requireAuth`                      | `tests/brd-requirements.test.ts`  |

## 2. Item Master & Variants (Section 7.2)

| Ref         | Requirement                                                      | Implementation                                                              | Verified By                                                         |
| ----------- | ---------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| R5          | Name, generic name, manufacturer, form, strength, pack, HSN code | `Item` & `ItemVariant` in `prisma/schema.prisma`                            | `prisma/schema.prisma`                                              |
| R6          | Pack variants under one item with company-unique item code       | `ItemVariant` (`@@unique([companyId, itemCode])`)                           | `tests/schema-constraints.test.ts`                                  |
| R7          | Search by name, generic name or barcode                          | `GET /api/v1/products?search=` in `src/modules/products/products.routes.ts` | `tests/company-isolation.test.ts`, `tests/brd-requirements.test.ts` |
| R8 / §11.10 | Discontinued items/users/sites marked inactive, never deleted    | `isActive` flags + `onDelete: Restrict`                                     | `prisma/schema.prisma`                                              |

## 3. Stock & Immutable Ledger (Section 7.3)

| Ref          | Requirement                                                      | Implementation                                           | Verified By                              |
| ------------ | ---------------------------------------------------------------- | -------------------------------------------------------- | ---------------------------------------- |
| R9 / R10     | Stock changes only via immutable recorded transactions           | Append-only `StockMovement` (no update/delete endpoints) | `prisma/schema.prisma`, `src/modules/**` |
| R11          | Stock can never go below zero                                    | `allocateFefoBatches()` + `acquireStockLocks()`          | `tests/brd-requirements.test.ts`         |
| R12          | Stock card per item and site with running balance                | `GET /api/v1/stock/card?productId=&siteId=`              | `src/modules/stock/stock.routes.ts`      |
| R13 / Acc #3 | Concurrent entries do not lose updates (50 simultaneous entries) | `pg_advisory_xact_lock` via `acquireStockLocks()`        | `tests/brd-requirements.test.ts`         |

## 4. Receiving (Section 7.4)

| Ref          | Requirement                                                        | Implementation                                                    | Verified By                               |
| ------------ | ------------------------------------------------------------------ | ----------------------------------------------------------------- | ----------------------------------------- |
| R14 / R15    | Record PO with supplier, site, lines; partial deliveries supported | `POST /api/v1/purchase-orders`, `POST /api/v1/receipts`           | `tests/brd-requirements.test.ts`          |
| R16 / Acc #5 | Receiving more than ordered is refused                             | `OVER_RECEIPT` check in `src/modules/receipts/receipts.routes.ts` | `tests/brd-requirements.test.ts`          |
| R17          | Batch number and expiry compulsory on receipt                      | Zod validation on `POST /api/v1/receipts`                         | `src/modules/receipts/receipts.routes.ts` |

## 5. Transfers (Section 7.5 & §11.5)

| Ref         | Requirement                                                       | Implementation                                               | Verified By                                 |
| ----------- | ----------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------- |
| R18 / R19   | Two-step transfer (dispatch / receive) with in-transit stock view | `POST /api/v1/transfers`, `GET /api/v1/stock` (`inTransit`)  | `tests/brd-requirements.test.ts`            |
| R20 / §11.5 | Shortfall > 2% requires store manager note before closing         | `SHORTFALL_OPEN` status + `POST /api/v1/transfers/:id/close` | `src/modules/transfers/transfers.routes.ts` |
| Acc #6      | A transfer cannot be received twice                               | Row lock (`FOR UPDATE`) + `TRANSFER_ALREADY_RECEIVED` check  | `tests/brd-requirements.test.ts`            |

## 6. Counts & Adjustments (Section 7.6, §11.6, §11.7, §11.9)

| Ref                  | Requirement                                                            | Implementation                                                | Verified By                           |
| -------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------- |
| R23 / R24 / R26      | Blind partial counts without blocking sales                            | `POST /api/v1/counts` omits `expectedQuantity` from response  | `tests/brd-requirements.test.ts`      |
| R25 / §11.6 / Acc #9 | Store Manager limited to `max(1, 0.5%)`; larger needs WH Manager/Admin | Approval threshold check in `POST /api/v1/counts/:id/approve` | `tests/brd-requirements.test.ts`      |
| §11.7                | Adjustment > 50 units or Rs. 5,000 needs Administrator                 | Admin check in `POST /api/v1/counts/:id/approve`              | `src/modules/counts/counts.routes.ts` |
| §11.9                | Fixed adjustment reasons; `OTHER` requires note                        | `AdjustmentReason` enum + validation in `counts.routes.ts`    | `src/modules/counts/counts.routes.ts` |

## 7. Batch, FEFO & Schedule H (Sections 7.7 & 7.8)

| Ref              | Requirement                                                                      | Implementation                                                  | Verified By                      |
| ---------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------- | -------------------------------- |
| R27–R30 / Acc #4 | Batch + expiry tracking, automatic FEFO, block expired, optional logged override | `allocateFefoBatches()` in `src/modules/stock/stock.service.ts` | `tests/brd-requirements.test.ts` |
| R31 / Acc #2     | Only a Pharmacist can issue a Schedule H item (enforced server-side)             | Role check in `POST /api/v1/issues` (`403 FORBIDDEN`)           | `tests/brd-requirements.test.ts` |
| R32 / R33        | Prescriber details captured; Schedule H register queryable                       | `Issue` fields + `GET /api/v1/reports/schedule-h`               | `tests/brd-requirements.test.ts` |

## 8. Near-Expiry Returns (Section 7.9 & §11.8)

| Ref                  | Requirement                                                                  | Implementation                                             | Verified By                             |
| -------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------- | --------------------------------------- |
| R35 / §11.8 / Acc #8 | Near-expiry list within 60 days (or supplier override) by supplier/site/cost | `GET /api/v1/reports/returns?date=`                        | `tests/brd-requirements.test.ts`        |
| R36 / R37            | Stock put on return blocked from issue/transfer; confirming reduces stock    | `POST /api/v1/returns`, `POST /api/v1/returns/:id/confirm` | `src/modules/returns/returns.routes.ts` |

## 9. Fixed Endpoints (Annexure A.3)

- `POST /api/v1/auth/login`
- `GET /api/v1/products?search=`
- `GET /api/v1/stock?productId=`
- `POST /api/v1/receipts`
- `POST /api/v1/transfers`
- `POST /api/v1/transfers/{id}/receive`
- `POST /api/v1/issues`
- `POST /api/v1/counts`, `POST /api/v1/counts/{id}/approve`
- `GET /api/v1/reports/returns?date=`
- `GET /api/v1/health`
