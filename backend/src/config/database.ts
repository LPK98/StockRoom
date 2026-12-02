import { PrismaClient, type Prisma } from '../generated/prisma/client.js';
import { withTimeout } from '../utils/timeout.js';
import { env } from './env.js';

/**
 * Single shared Prisma client for the process. Import `prisma` from here in
 * every module – do not create additional PrismaClient instances.
 *
 * Company isolation rule (design document §6): every query on a business table
 * must filter by the authenticated user's company_id.
 */
export const prisma = new PrismaClient({
  log: env.NODE_ENV === 'development' ? ['warn', 'error'] : env.NODE_ENV === 'test' ? [] : ['error'],
});

/** Client type usable both inside and outside an interactive transaction. */
export type DbClient = Prisma.TransactionClient;

export interface DatabaseCheck {
  latencyMs: number;
  database: string;
  serverVersion: string;
}

/** Health check: a real round trip to PostgreSQL (must finish well within Render's 5 s limit). */
export async function checkDatabase(): Promise<DatabaseCheck> {
  const started = performance.now();
  const rows = await withTimeout(
    prisma.$queryRaw<{ database: string; server_version: string }[]>`
      SELECT current_database() AS database, current_setting('server_version') AS server_version`,
    3000,
    'Database did not respond in time',
  );
  return {
    latencyMs: Math.round(performance.now() - started),
    database: rows[0]?.database ?? 'unknown',
    serverVersion: rows[0]?.server_version ?? 'unknown',
  };
}

export async function disconnectDatabase(): Promise<void> {
  await prisma.$disconnect();
}
