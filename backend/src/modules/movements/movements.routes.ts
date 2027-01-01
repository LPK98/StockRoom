import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { AdjustmentReason, MovementType } from '../../generated/prisma/client.js';
import { requireAuth, requireRole, requireSiteAccess, requireUser, RoleNames } from '../../middleware/auth.js';
import { publishStockMovements } from '../../realtime/socket.js';
import { paginationQuerySchema } from '../../utils/validation.js';
import { idSchema } from '../../utils/validation.js';
import { sendSuccess } from '../../utils/response.js';
import { createManualMovement, movementInclude, serializeMovement } from './movements.service.js';

export const movementsRouter = Router();

const createMovementSchema = z
  .object({
    siteId: idSchema,
    itemVariantId: idSchema,
    batchId: idSchema,
    locationId: idSchema.optional(),
    quantity: z.number().finite().positive().max(999_999_999.999),
    movementType: z.enum([MovementType.ADJUSTMENT_IN, MovementType.ADJUSTMENT_OUT]),
    reason: z.nativeEnum(AdjustmentReason),
    reasonNotes: z.string().trim().max(2000).optional(),
  })
  .strict()
  .refine((input) => Math.abs(input.quantity * 1000 - Math.round(input.quantity * 1000)) < 1e-7, {
    message: 'Quantity must have no more than three decimal places',
    path: ['quantity'],
  })
  .refine((input) => input.reason !== AdjustmentReason.OTHER || Boolean(input.reasonNotes?.trim()), {
    message: 'Notes are required when adjustment reason is OTHER',
    path: ['reasonNotes'],
  });

const listMovementsSchema = paginationQuerySchema
  .extend({
    siteId: idSchema.optional(),
    itemId: idSchema.optional(),
    itemVariantId: idSchema.optional(),
    batchId: idSchema.optional(),
    movementType: z.nativeEnum(MovementType).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
  })
  .refine((query) => !query.from || !query.to || query.from <= query.to, {
    message: '`from` must be earlier than or equal to `to`',
    path: ['from'],
  });

const idempotencyKeySchema = z.string().trim().min(1).max(128);

/** GET /api/v1/movements – Company-scoped, paginated immutable movement ledger. */
movementsRouter.get('/', requireAuth, async (req, res) => {
  const user = requireUser(req);
  const query = listMovementsSchema.parse(req.query);
  const where = {
    companyId: user.companyId,
    ...(query.siteId ? { siteId: query.siteId } : {}),
    ...(query.itemId ? { itemId: query.itemId } : {}),
    ...(query.itemVariantId ? { itemVariantId: query.itemVariantId } : {}),
    ...(query.batchId ? { batchId: query.batchId } : {}),
    ...(query.movementType ? { movementType: query.movementType } : {}),
    ...(query.from || query.to
      ? { createdAt: { ...(query.from ? { gte: query.from } : {}), ...(query.to ? { lte: query.to } : {}) } }
      : {}),
  };
  const [movements, total] = await Promise.all([
    prisma.stockMovement.findMany({
      where,
      include: movementInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.stockMovement.count({ where }),
  ]);
  sendSuccess(
    res,
    movements.map(serializeMovement),
    200,
    { page: query.page, pageSize: query.pageSize, total, pageCount: Math.ceil(total / query.pageSize) },
  );
});

/**
 * POST /api/v1/movements – Record an audited manual adjustment. Receipts,
 * issues and transfers remain owned by their existing workflow endpoints.
 */
movementsRouter.post('/', requireAuth, async (req, res) => {
  const user = requireUser(req);
  requireRole(user, [RoleNames.ADMIN, RoleNames.WAREHOUSE_MANAGER, RoleNames.STORE_MANAGER]);
  const input = createMovementSchema.parse(req.body);
  requireSiteAccess(user, input.siteId);

  const idempotencyHeader = req.header('idempotency-key');
  const idempotencyKey = idempotencyHeader === undefined ? undefined : idempotencyKeySchema.parse(idempotencyHeader);
  const result = await createManualMovement(user, { ...input, idempotencyKey });

  if (result.created) {
    publishStockMovements([result.movement]);
  }

  sendSuccess(res, serializeMovement(result.movement), result.created ? 201 : 200);
});
