import { Router, type Response } from 'express';
import { checkDatabase } from '../../config/database.js';
import { appVersion, env } from '../../config/env.js';
import { checkRedis } from '../../config/redis.js';
import { checkQueues } from '../../queues/connection.js';
import { logger } from '../../utils/logger.js';
import { sendError, sendSuccess } from '../../utils/response.js';

type CheckResult =
  | ({ status: 'up'; latencyMs: number } & Record<string, unknown>)
  | { status: 'down'; error: string }
  | { status: 'disabled' };

async function runCheck(
  name: string,
  check: () => Promise<({ latencyMs: number } & object) | null>,
): Promise<CheckResult> {
  try {
    const result = await check();
    return result ? { status: 'up', ...result } : { status: 'disabled' };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Health check failed', { component: name, error: message });
    // Health endpoints are public: never expose hosts/ports/driver errors in production.
    return { status: 'down', error: env.NODE_ENV === 'production' ? 'unavailable' : message };
  }
}

function sendCheck(res: Response, name: string, result: CheckResult): void {
  if (result.status === 'down') {
    sendError(res, 503, 'DEPENDENCY_DOWN', `${name} is unavailable`, { component: name, error: result.error });
  } else {
    sendSuccess(res, { component: name, ...result });
  }
}

/**
 * Health endpoints (public, no authentication):
 *   GET /api/health         liveness – the API process is running
 *   GET /api/health/db      PostgreSQL via Prisma
 *   GET /api/health/redis   Redis via ioredis
 *   GET /api/health/queues  BullMQ ("disabled" when QUEUES_ENABLED=false)
 *   GET /api/health/ready   readiness – all enabled dependencies (Render healthCheckPath)
 */
export const healthRouter = Router();

healthRouter.get('/', (_req, res) => {
  sendSuccess(res, {
    status: 'up',
    service: 'stockroom-api',
    environment: env.NODE_ENV,
    version: appVersion,
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

healthRouter.get('/db', async (_req, res) => {
  sendCheck(res, 'database', await runCheck('database', checkDatabase));
});

healthRouter.get('/redis', async (_req, res) => {
  sendCheck(res, 'redis', await runCheck('redis', checkRedis));
});

healthRouter.get('/queues', async (_req, res) => {
  sendCheck(res, 'queues', await runCheck('queues', checkQueues));
});

healthRouter.get('/ready', async (_req, res) => {
  const [database, redis, queues] = await Promise.all([
    runCheck('database', checkDatabase),
    runCheck('redis', checkRedis),
    runCheck('queues', checkQueues),
  ]);
  const checks = { database, redis, queues };
  const ready = Object.values(checks).every((check) => check.status !== 'down');
  if (ready) {
    sendSuccess(res, { status: 'ready', version: appVersion, checks });
  } else {
    sendError(res, 503, 'NOT_READY', 'One or more dependencies are unavailable', { checks });
  }
});
