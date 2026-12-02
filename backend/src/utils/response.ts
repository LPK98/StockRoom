import type { Response } from 'express';

/** Standard success envelope used by every endpoint. */
export interface SuccessBody<T> {
  success: true;
  data: T;
  meta?: Record<string, unknown>;
}

export interface ErrorBody {
  success: false;
  error: { code: string; message: string; details?: unknown };
}

export function sendSuccess<T>(res: Response, data: T, status = 200, meta?: Record<string, unknown>): void {
  const body: SuccessBody<T> = meta ? { success: true, data, meta } : { success: true, data };
  res.status(status).json(body);
}

export function sendError(res: Response, status: number, code: string, message: string, details?: unknown): void {
  const body: ErrorBody = {
    success: false,
    error: details === undefined ? { code, message } : { code, message, details },
  };
  res.status(status).json(body);
}
