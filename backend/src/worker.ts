/**
 * Background worker process (BullMQ). Runs separately from the API:
 *   npm run dev:worker     (development)
 *   npm run start:worker   (after build)
 *
 * Register feature workers (e.g. client data import) in the `workers` array.
 * Note: Render background workers have no free plan – see docs/deployment-render.md.
 */
import { disconnectDatabase } from './config/database.js';
import { env } from './config/env.js';
import { createSystemWorker } from './queues/workers/system.worker.js';
import { createDataImportWorker } from './queues/workers/data-import.worker.js';
import { logger } from './utils/logger.js';

const workers = [createSystemWorker(), createDataImportWorker()];
logger.info('StockRoom worker started', { queues: workers.map((worker) => worker.name), environment: env.NODE_ENV });

async function shutdown(signal: string): Promise<void> {
  logger.info('Worker shutting down', { signal });
  await Promise.allSettled(workers.map((worker) => worker.close()));
  await disconnectDatabase();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
