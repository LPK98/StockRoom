import { Router } from 'express';
import { z } from 'zod';
import { AdjustmentReason, MovementType, ReturnStatus, type Prisma } from '../../generated/prisma/client.js';
import { requireAuth, requireRole, requireSiteAccess, requireUser, RoleNames } from '../../middleware/auth.js';
import { runInTransaction } from '../../services/transaction.js';
import { publishStockMovements } from '../../realtime/socket.js';
import { BusinessRuleError, NotFoundError } from '../../utils/errors.js';
import { sendSuccess } from '../../utils/response.js';
import { idParamsSchema, idSchema } from '../../utils/validation.js';
import { acquireStockLocks, getVariantBatchBalances, toNumber } from '../stock/stock.service.js';

export const returnsRouter = Router();

const createReturnSchema = z
  .object({
    supplierId: idSchema,
    returnNumber: z.string().trim().min(1).optional(),
    lines: z
      .array(
        z.object({
          siteId: idSchema,
          itemVariantId: idSchema,
          batchId: idSchema,
          quantity: z.number().finite().positive(),
        }),
      )
      .min(1),
  })
  .strict();

/** POST /api/v1/returns – Stage near-expiry stock on a return, blocking issue/transfer (BRD R36). */
returnsRouter.post('/', requireAuth, async (req, res) => {
  const user = requireUser(req);
  requireRole(user, [RoleNames.ADMIN, RoleNames.WAREHOUSE_MANAGER, RoleNames.STORE_MANAGER]);
  const input = createReturnSchema.parse(req.body);

  for (const line of input.lines) {
    requireSiteAccess(user, line.siteId);
  }

  const created = await runInTransaction(async (tx) => {
    const supplier = await tx.supplier.findFirst({
      where: { id: input.supplierId, companyId: user.companyId },
      select: { id: true },
    });
    if (!supplier) {
      throw new NotFoundError('Supplier');
    }

    await acquireStockLocks(
      tx,
      input.lines.map((l) => ({ companyId: user.companyId, siteId: l.siteId, itemVariantId: l.itemVariantId })),
    );

    const preparedLines: Array<{
      siteId: string;
      itemId: string;
      itemVariantId: string;
      batchId: string;
      quantity: number;
      unitCost: number | null;
    }> = [];

    for (const line of input.lines) {
      const [site, variant, batch] = await Promise.all([
        tx.site.findFirst({
          where: { id: line.siteId, companyId: user.companyId, isActive: true },
          select: { id: true },
        }),
        tx.itemVariant.findFirst({
          where: { id: line.itemVariantId, companyId: user.companyId, isActive: true },
          select: { id: true, itemId: true, packQuantity: true },
        }),
        tx.batch.findFirst({
          where: { id: line.batchId, companyId: user.companyId, itemVariantId: line.itemVariantId },
          select: { id: true, costPerPack: true },
        }),
      ]);

      if (!site || !variant || !batch) {
        throw new NotFoundError('Return line target');
      }

      const balances = await getVariantBatchBalances(tx, user.companyId, line.siteId, line.itemVariantId);
      const batchBalance = balances.find((b) => b.batchId === line.batchId);
      if (!batchBalance || batchBalance.availableQuantity < line.quantity) {
        throw new BusinessRuleError('INSUFFICIENT_STOCK', 'Insufficient available stock to stage on supplier return');
      }

      const unitCost = batch.costPerPack
        ? Math.round((toNumber(batch.costPerPack) / Math.max(1, variant.packQuantity)) * 100) / 100
        : null;

      preparedLines.push({
        siteId: site.id,
        itemId: variant.itemId,
        itemVariantId: variant.id,
        batchId: batch.id,
        quantity: line.quantity,
        unitCost,
      });
    }

    const returnNumber = input.returnNumber ?? `RET-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    return tx.supplierReturn.create({
      data: {
        companyId: user.companyId,
        supplierId: supplier.id,
        returnNumber,
        status: ReturnStatus.PENDING,
        preparedBy: user.staffId,
        lines: {
          create: preparedLines.map((l): Prisma.SupplierReturnLineUncheckedCreateWithoutSupplierReturnInput => ({
            siteId: l.siteId,
            itemId: l.itemId,
            itemVariantId: l.itemVariantId,
            batchId: l.batchId,
            quantity: l.quantity.toFixed(3),
            ...(l.unitCost !== null ? { unitCost: l.unitCost.toFixed(2) } : {}),
          })),
        },
      },
      include: { lines: true },
    });
  });

  sendSuccess(res, created, 201);
});

/** POST /api/v1/returns/:id/confirm – Confirm supplier return and reduce stock (BRD R37). */
returnsRouter.post('/:id/confirm', requireAuth, async (req, res) => {
  const user = requireUser(req);
  requireRole(user, [RoleNames.ADMIN, RoleNames.WAREHOUSE_MANAGER, RoleNames.STORE_MANAGER]);
  const { id } = idParamsSchema.parse(req.params);

  const result = await runInTransaction(async (tx) => {
    const ret = await tx.supplierReturn.findFirst({
      where: { id, companyId: user.companyId },
      include: { lines: true },
    });
    if (!ret) {
      throw new NotFoundError('Supplier return');
    }
    for (const line of ret.lines) {
      requireSiteAccess(user, line.siteId);
    }

    await tx.$executeRaw`SELECT id FROM "SupplierReturn" WHERE id = ${ret.id} FOR UPDATE`;
    if (ret.status !== ReturnStatus.PENDING) {
      throw new BusinessRuleError('RETURN_NOT_PENDING', 'Supplier return has already been finalized');
    }

    await acquireStockLocks(
      tx,
      ret.lines.map((l) => ({ companyId: user.companyId, siteId: l.siteId, itemVariantId: l.itemVariantId })),
    );

    const movements = [];
    for (const line of ret.lines) {
      movements.push(
        await tx.stockMovement.create({
          data: {
            companyId: user.companyId,
            siteId: line.siteId,
            itemId: line.itemId,
            itemVariantId: line.itemVariantId,
            batchId: line.batchId,
            quantity: toNumber(line.quantity).toFixed(3),
            movementType: MovementType.ADJUSTMENT_OUT,
            reason: AdjustmentReason.EXPIRED,
            reasonNotes: `Supplier return ${ret.returnNumber}`,
            referenceType: 'SUPPLIER_RETURN',
            referenceId: ret.id,
            createdBy: user.staffId,
          },
        }),
      );
    }

    return {
      supplierReturn: await tx.supplierReturn.update({
        where: { id: ret.id },
        data: {
          status: ReturnStatus.CONFIRMED,
          approvedBy: user.staffId,
          confirmedAt: new Date(),
        },
        include: { lines: true },
      }),
      movements,
    };
  });

  publishStockMovements(result.movements);
  sendSuccess(res, result.supplierReturn);
});
