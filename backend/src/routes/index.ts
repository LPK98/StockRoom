import { Router } from 'express';
import { appVersion } from '../config/env.js';
import { healthRouter } from '../modules/health/health.routes.js';
import { sendSuccess } from '../utils/response.js';

/** Public health endpoints, mounted at /api/health. */
export const healthRoutes = healthRouter;

/**
 * Versioned business API, mounted at /api/v1.
 *
 * Integration point for feature workstreams – mount each module router here,
 * for example:
 *   import { movementsRouter } from '../modules/movements/movements.routes.js';
 *   apiV1.use('/movements', movementsRouter);       // Stock Movement Ledger API (Tshegofatso)
 *   apiV1.use('/imports', importsRouter);           // Client data import (Mujittapha)
 *
 * Conventions: module folders under src/modules/<name>/, Zod validation,
 * the shared `prisma` client from config/database.ts, responses via
 * utils/response.ts, errors via utils/errors.ts (see docs/development-environment.md).
 */
export const apiV1 = Router();

apiV1.get('/', (_req, res) => {
  sendSuccess(res, { name: 'StockRoom API', apiVersion: 'v1', build: appVersion, modules: [] as string[] });
});
