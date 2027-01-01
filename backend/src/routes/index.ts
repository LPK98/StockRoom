import { Router } from 'express';
import { appVersion } from '../config/env.js';
import { authRouter } from '../modules/auth/auth.routes.js';
import { countsRouter } from '../modules/counts/counts.routes.js';
import { healthRouter } from '../modules/health/health.routes.js';
import { issuesRouter } from '../modules/issues/issues.routes.js';
import { movementsRouter } from '../modules/movements/movements.routes.js';
import { productsRouter } from '../modules/products/products.routes.js';
import { purchaseOrdersRouter, receiptsRouter } from '../modules/receipts/receipts.routes.js';
import { reportsRouter } from '../modules/reports/reports.routes.js';
import { returnsRouter } from '../modules/returns/returns.routes.js';
import { stockRouter } from '../modules/stock/stock.routes.js';
import { transfersRouter } from '../modules/transfers/transfers.routes.js';
import { sendSuccess } from '../utils/response.js';

/** Public health endpoints, mounted at /api/health. */
export const healthRoutes = healthRouter;

/**
 * Versioned business API, mounted at /api/v1.
 */
export const apiV1 = Router();

apiV1.get('/', (_req, res) => {
  sendSuccess(res, {
    name: 'StockRoom API',
    apiVersion: 'v1',
    build: appVersion,
    modules: [
      'auth',
      'products',
      'stock',
      'purchase-orders',
      'receipts',
      'transfers',
      'issues',
      'counts',
      'reports',
      'returns',
    ],
  });
});

apiV1.use('/health', healthRouter);
apiV1.use('/auth', authRouter);
apiV1.use('/products', productsRouter);
apiV1.use('/stock', stockRouter);
apiV1.use('/purchase-orders', purchaseOrdersRouter);
apiV1.use('/receipts', receiptsRouter);
apiV1.use('/transfers', transfersRouter);
apiV1.use('/issues', issuesRouter);
apiV1.use('/movements', movementsRouter);
apiV1.use('/counts', countsRouter);
apiV1.use('/reports', reportsRouter);
apiV1.use('/returns', returnsRouter);
