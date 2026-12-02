import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { Prisma } from '../generated/prisma/client.js';
import { AppError } from '../utils/errors.js';
import { errorMeta, logger } from '../utils/logger.js';
import { sendError } from '../utils/response.js';

/** Central error handler: every error leaves the API in the standard envelope. */
export function errorHandler(error: unknown, req: Request, res: Response, _next: NextFunction): void {
  if (error instanceof AppError) {
    sendError(res, error.statusCode, error.code, error.message, error.details);
    return;
  }

  if (error instanceof ZodError) {
    const details = error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }));
    sendError(res, 400, 'VALIDATION_ERROR', 'Request validation failed', details);
    return;
  }

  // Malformed JSON body from express.json()
  if (isBodyParserError(error)) {
    sendError(res, 400, 'INVALID_JSON', 'Request body is not valid JSON');
    return;
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    const mapped = mapPrismaError(error);
    if (mapped) {
      sendError(res, mapped.status, mapped.code, mapped.message);
      return;
    }
  }

  logger.error('Unhandled error', { method: req.method, path: req.originalUrl, ...errorMeta(error) });
  sendError(res, 500, 'INTERNAL_ERROR', 'An unexpected error occurred');
}

function mapPrismaError(
  error: Prisma.PrismaClientKnownRequestError,
): { status: number; code: string; message: string } | null {
  switch (error.code) {
    case 'P2002':
      return { status: 409, code: 'DUPLICATE', message: 'A record with the same unique value already exists' };
    case 'P2003':
      return { status: 409, code: 'INVALID_REFERENCE', message: 'A referenced record does not exist' };
    case 'P2025':
      return { status: 404, code: 'NOT_FOUND', message: 'Record not found' };
    default:
      return null;
  }
}

function isBodyParserError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'type' in error &&
    (error as { type?: unknown }).type === 'entity.parse.failed'
  );
}
