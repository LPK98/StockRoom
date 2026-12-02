import type { Request, Response } from 'express';
import { sendError } from '../utils/response.js';

/** JSON 404 for unknown API routes (the SPA fallback never handles /api/*). */
export function notFoundHandler(req: Request, res: Response): void {
  sendError(res, 404, 'ROUTE_NOT_FOUND', `Route ${req.method} ${req.originalUrl.split('?')[0]} not found`);
}
