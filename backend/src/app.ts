import { existsSync } from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { corsOrigins, env } from './config/env.js';
import { errorHandler } from './middleware/errorHandler.js';
import { notFoundHandler } from './middleware/notFound.js';
import { requestLogger } from './middleware/requestLogger.js';
import { apiV1, healthRoutes } from './routes/index.js';
import { logger } from './utils/logger.js';

/** Builds the Express application (no network listener – see index.ts). */
export function createApp(): Express {
  const app = express();
  const isProduction = env.NODE_ENV === 'production';

  app.disable('x-powered-by');
  // Render terminates TLS at its proxy: trust one hop so req.ip / req.protocol are correct.
  app.set('trust proxy', isProduction ? 1 : false);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          // Only force https upgrades where https exists (Render), not on local http.
          upgradeInsecureRequests: isProduction ? [] : null,
        },
      },
      strictTransportSecurity: isProduction,
    }),
  );
  // CORS is only needed when the browser app runs on another origin (local Vite
  // dev server or a separately hosted frontend). Same-origin requests ignore it.
  app.use(
    cors({
      origin: corsOrigins,
      credentials: false,
      allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Request-Id'],
      exposedHeaders: ['X-Request-Id'],
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  app.use('/api', requestLogger);
  app.use('/api/health', healthRoutes);
  app.use('/api/v1', apiV1);
  app.use('/api', notFoundHandler);

  if (env.SERVE_FRONTEND) {
    serveFrontend(app);
  } else {
    app.use(notFoundHandler);
  }

  app.use(errorHandler);
  return app;
}

/** Serves the built React app and falls back to index.html for client-side routes. */
function serveFrontend(app: Express): void {
  const distDir = path.resolve(process.cwd(), env.FRONTEND_DIST_DIR);
  const indexHtml = path.join(distDir, 'index.html');
  if (!existsSync(indexHtml)) {
    logger.error('SERVE_FRONTEND is true but the frontend build was not found', { distDir });
    app.use(notFoundHandler);
    return;
  }

  // Hashed assets can be cached forever; index.html must always be revalidated.
  app.use('/assets', express.static(path.join(distDir, 'assets'), { immutable: true, maxAge: '1y' }));
  app.use(express.static(distDir, { index: false, maxAge: '1h' }));
  app.get('/{*splat}', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexHtml);
  });
  logger.info('Serving frontend build', { distDir });
}
