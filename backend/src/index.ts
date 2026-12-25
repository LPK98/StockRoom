import { createServer } from 'node:http';
import { createApp } from './app.js';
import { disconnectDatabase } from './config/database.js';
import { appVersion, env } from './config/env.js';
import { disconnectRedis } from './config/redis.js';
import { closeQueues } from './queues/connection.js';
import { closeSocketServer, createSocketServer } from './realtime/socket.js';
import { errorMeta, logger } from './utils/logger.js';

const app = createApp();
const server = createServer(app);
const io = createSocketServer(server);

// Express 5 passes listen errors (e.g. EADDRINUSE) to this callback.
server.listen(env.PORT, (error?: Error) => {
  if (error) {
    logger.error(`Cannot start API on port ${env.PORT}`, errorMeta(error));
    process.exit(1);
  }
  logger.info(`StockRoom API listening on port ${env.PORT}`, {
    environment: env.NODE_ENV,
    version: appVersion,
    serveFrontend: env.SERVE_FRONTEND,
  });
});

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info('Shutting down', { signal });

  const forceExit = setTimeout(() => process.exit(1), 10_000);
  forceExit.unref();

  await Promise.allSettled([closeSocketServer(io), closeQueues(), disconnectRedis(), disconnectDatabase()]);
  process.exit(0);
}

// Render sends SIGTERM before stopping an instance during deploys.
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('unhandledRejection', (reason) => logger.error('Unhandled promise rejection', errorMeta(reason)));
