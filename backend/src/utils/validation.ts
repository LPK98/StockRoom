import { z } from 'zod';

/**
 * Shared Zod building blocks so every module validates the same way.
 * Parse request input in controllers, e.g. `const input = schema.parse(req.body)`;
 * a ZodError becomes a 400 VALIDATION_ERROR response automatically.
 */
export const idSchema = z.uuid({ message: 'Must be a valid UUID' });

export const idParamsSchema = z.object({ id: idSchema });

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
