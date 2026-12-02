import { prisma, type DbClient } from '../config/database.js';
import { Prisma } from '../generated/prisma/client.js';

/**
 * Runs `fn` in one database transaction. All stock-changing operations go
 * through here so the business document and its ledger rows commit together.
 */
export function runInTransaction<T>(fn: (tx: DbClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(fn, {
    isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
    maxWait: 5_000,
    timeout: 15_000,
  });
}

/** True when `error` is a unique-constraint violation (P2002). */
export function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}
