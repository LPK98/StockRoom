import { Router } from 'express';
import { z } from 'zod';
import { AdjustmentReason, CountStatus, MovementType, type Prisma } from '../../generated/prisma/client.js';
import { requireAuth, requireRole, requireSiteAccess, requireUser, RoleNames } from '../../middleware/auth.js';
import { runInTransaction } from '../../services/transaction.js';
import { publishStockMovements } from '../../realtime/socket.js';
import { BadRequestError, BusinessRuleError, ForbiddenError, NotFoundError } from '../../utils/errors.js';
import { sendSuccess } from '../../utils/response.js';
import { idParamsSchema, idSchema } from '../../utils/validation.js';
import { acquireStockLocks, getVariantBatchBalances, toNumber } from '../stock/stock.service.js';

export const countsRouter = Router();

const createCountSchema = z
  .object({
    siteId: idSchema,
    locationId: idSchema.optional(),
    lines: z
      .array(
        z.object({
          itemVariantId: idSchema,
          batchId: idSchema,
          countedQuantity: z.number().finite().nonnegative(),
        }),
      )
      .min(1),
  })
  .strict();

const approveCountSchema = z
  .object({
    reason: z.nativeEnum(AdjustmentReason),
    reasonNotes: z.string().trim().optional(),
  })
  .strict();

/** POST /api/v1/counts – Submit a blind stock count (BRD R23-R24, R26). */
countsRouter.post('/', requireAuth, async (req, res) => {
  const user = requireUser(req);
  requireRole(user, [
    RoleNames.ADMIN,
    RoleNames.WAREHOUSE_MANAGER,
    RoleNames.PHARMACIST,
    RoleNames.STORE_MANAGER,
    RoleNames.STORE_STAFF,
  ]);
  const input = createCountSchema.parse(req.body);
  requireSiteAccess(user, input.siteId);

  const count = await runInTransaction(async (tx) => {
    const [site, variants] = await Promise.all([
      tx.site.findFirst({
        where: { id: input.siteId, companyId: user.companyId, isActive: true },
        select: { id: true },
      }),
      tx.itemVariant.findMany({
        where: { id: { in: input.lines.map((l) => l.itemVariantId) }, companyId: user.companyId, isActive: true },
        select: { id: true, itemId: true },
      }),
    ]);

    if (!site) {
      throw new NotFoundError('Site');
    }
    const variantMap = new Map(variants.map((v) => [v.id, v]));
    if (variantMap.size !== new Set(input.lines.map((l) => l.itemVariantId)).size) {
      throw new NotFoundError('Item variant');
    }

    if (input.locationId) {
      const location = await tx.location.findFirst({
        where: { id: input.locationId, companyId: user.companyId, siteId: input.siteId, isActive: true },
        select: { id: true },
      });
      if (!location) {
        throw new NotFoundError('Location');
      }
    }

    const expectedByLine: number[] = [];
    for (const line of input.lines) {
      const batch = await tx.batch.findFirst({
        where: { id: line.batchId, companyId: user.companyId, itemVariantId: line.itemVariantId },
        select: { id: true },
      });
      if (!batch) {
        throw new NotFoundError('Batch');
      }
      const balances = await getVariantBatchBalances(tx, user.companyId, input.siteId, line.itemVariantId);
      const batchBal = balances.find((b) => b.batchId === line.batchId);
      expectedByLine.push(batchBal?.onHandQuantity ?? 0);
    }

    const created = await tx.stockCount.create({
      data: {
        companyId: user.companyId,
        siteId: input.siteId,
        locationId: input.locationId ?? null,
        status: CountStatus.PENDING,
        countedBy: user.staffId,
        lines: {
          create: input.lines.map((line, idx): Prisma.StockCountLineUncheckedCreateWithoutStockCountInput => ({
            itemId: variantMap.get(line.itemVariantId)!.itemId,
            itemVariantId: line.itemVariantId,
            batchId: line.batchId,
            expectedQuantity: expectedByLine[idx]!.toFixed(3),
            countedQuantity: line.countedQuantity.toFixed(3),
          })),
        },
      },
      select: {
        id: true,
        siteId: true,
        locationId: true,
        status: true,
        countedBy: true,
        createdAt: true,
        // BRD R24: Blind count – never expose expectedQuantity to the counter
        lines: {
          select: {
            id: true,
            itemId: true,
            itemVariantId: true,
            batchId: true,
            countedQuantity: true,
          },
        },
      },
    });

    return created;
  });

  sendSuccess(res, count, 201);
});

/** POST /api/v1/counts/:id/approve – Approve count variance with BRD authority limits (§11.6, §11.7, §11.9, Acceptance #9). */
countsRouter.post('/:id/approve', requireAuth, async (req, res) => {
  const user = requireUser(req);
  requireRole(user, [RoleNames.ADMIN, RoleNames.WAREHOUSE_MANAGER, RoleNames.STORE_MANAGER]);
  const { id } = idParamsSchema.parse(req.params);
  const input = approveCountSchema.parse(req.body);

  if (input.reason === AdjustmentReason.OTHER && !input.reasonNotes?.trim()) {
    throw new BadRequestError('Notes are required when adjustment reason is OTHER');
  }

  const result = await runInTransaction(async (tx) => {
    const count = await tx.stockCount.findFirst({
      where: { id, companyId: user.companyId },
      include: {
        lines: {
          include: {
            itemVariant: { select: { packQuantity: true } },
            batch: { select: { costPerPack: true } },
          },
        },
      },
    });
    if (!count) {
      throw new NotFoundError('Stock count');
    }
    requireSiteAccess(user, count.siteId);

    await tx.$executeRaw`SELECT id FROM "StockCount" WHERE id = ${count.id} FOR UPDATE`;
    if (count.status !== CountStatus.PENDING) {
      throw new BusinessRuleError('COUNT_NOT_PENDING', 'Stock count has already been finalized');
    }

    // Check approval authority limits (BRD §11.6, §11.7, Acceptance #9)
    const movements = [];
    for (const line of count.lines) {
      const expected = toNumber(line.expectedQuantity);
      const counted = toNumber(line.countedQuantity);
      const diff = Math.abs(counted - expected);
      const costPerPack = line.batch?.costPerPack ? toNumber(line.batch.costPerPack) : 0;
      const unitCost = costPerPack / Math.max(1, line.itemVariant.packQuantity);
      const costImpact = diff * unitCost;

      if ((diff > 50 || costImpact > 5000) && user.role !== RoleNames.ADMIN) {
        throw new ForbiddenError('Adjustments over 50 units or Rs. 5,000 require an Administrator');
      }

      const storeManagerLimit = Math.max(1, 0.005 * expected);
      if (diff > storeManagerLimit && user.role === RoleNames.STORE_MANAGER) {
        throw new ForbiddenError(
          'Count difference exceeds Store Manager approval limit and requires Warehouse Manager or Administrator',
        );
      }
    }

    await acquireStockLocks(
      tx,
      count.lines.map((l) => ({
        companyId: user.companyId,
        siteId: count.siteId,
        itemVariantId: l.itemVariantId,
      })),
    );

    for (const line of count.lines) {
      const expected = toNumber(line.expectedQuantity);
      const counted = toNumber(line.countedQuantity);
      const delta = Math.round((counted - expected) * 1000) / 1000;
      if (delta === 0) {
        continue;
      }

      movements.push(
        await tx.stockMovement.create({
          data: {
            companyId: user.companyId,
            siteId: count.siteId,
            locationId: count.locationId ?? null,
            itemId: line.itemId,
            itemVariantId: line.itemVariantId,
            batchId: line.batchId,
            quantity: Math.abs(delta).toFixed(3),
            movementType: delta > 0 ? MovementType.ADJUSTMENT_IN : MovementType.ADJUSTMENT_OUT,
            reason: input.reason,
            reasonNotes: input.reasonNotes?.trim() ?? null,
            referenceType: 'STOCK_COUNT',
            referenceId: count.id,
            createdBy: user.staffId,
          },
        }),
      );
    }

    return {
      count: await tx.stockCount.update({
        where: { id: count.id },
        data: {
          status: CountStatus.APPROVED,
          approvedBy: user.staffId,
          approvedAt: new Date(),
          reason: input.reason,
          reasonNotes: input.reasonNotes?.trim() ?? null,
        },
        include: { lines: true },
      }),
      movements,
    };
  });

  publishStockMovements(result.movements);
  sendSuccess(res, result.count);
});
