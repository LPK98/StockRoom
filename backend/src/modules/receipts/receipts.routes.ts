import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { MovementType, PurchaseOrderStatus } from '../../generated/prisma/client.js';
import { requireAuth, requireRole, requireSiteAccess, requireUser, RoleNames } from '../../middleware/auth.js';
import { runInTransaction } from '../../services/transaction.js';
import { publishStockMovements } from '../../realtime/socket.js';
import { BadRequestError, BusinessRuleError, NotFoundError } from '../../utils/errors.js';
import { sendSuccess } from '../../utils/response.js';
import { idSchema } from '../../utils/validation.js';
import { acquireStockLocks, toNumber } from '../stock/stock.service.js';

export const receiptsRouter = Router();
export const purchaseOrdersRouter = Router();

const createPoSchema = z
  .object({
    supplierId: idSchema,
    siteId: idSchema,
    poNumber: z.string().trim().min(1),
    lines: z
      .array(
        z.object({
          itemVariantId: idSchema,
          orderedQuantity: z.number().finite().positive(),
        }),
      )
      .min(1),
  })
  .strict();

const createReceiptSchema = z
  .object({
    purchaseOrderId: idSchema,
    locationId: idSchema.optional(),
    lines: z
      .array(
        z.object({
          purchaseOrderLineId: idSchema,
          quantity: z.number().finite().positive(),
          batchNumber: z.string().trim().min(1, 'Batch number is compulsory'),
          expiryDate: z.coerce.date({ error: 'Expiry date is compulsory' }),
          costPerPack: z.number().finite().nonnegative().optional(),
        }),
      )
      .min(1),
  })
  .strict();

/** POST /api/v1/purchase-orders – Record a purchase order (BRD R14). */
purchaseOrdersRouter.post('/', requireAuth, async (req, res) => {
  const user = requireUser(req);
  requireRole(user, [RoleNames.ADMIN, RoleNames.WAREHOUSE_MANAGER, RoleNames.STORE_MANAGER]);
  const input = createPoSchema.parse(req.body);
  requireSiteAccess(user, input.siteId);

  const [supplier, site, variants] = await Promise.all([
    prisma.supplier.findFirst({ where: { id: input.supplierId, companyId: user.companyId }, select: { id: true } }),
    prisma.site.findFirst({
      where: { id: input.siteId, companyId: user.companyId, isActive: true },
      select: { id: true },
    }),
    prisma.itemVariant.findMany({
      where: { id: { in: input.lines.map((l) => l.itemVariantId) }, companyId: user.companyId, isActive: true },
      select: { id: true },
    }),
  ]);

  if (!supplier) {
    throw new NotFoundError('Supplier');
  }
  if (!site) {
    throw new NotFoundError('Site');
  }
  if (variants.length !== new Set(input.lines.map((l) => l.itemVariantId)).size) {
    throw new NotFoundError('Item variant');
  }

  const po = await runInTransaction(async (tx) => {
    const created = await tx.purchaseOrder.create({
      data: {
        companyId: user.companyId,
        supplierId: supplier.id,
        siteId: site.id,
        poNumber: input.poNumber,
        createdBy: user.staffId,
      },
    });

    await tx.purchaseOrderLine.createMany({
      data: input.lines.map((l) => ({
        companyId: user.companyId,
        purchaseOrderId: created.id,
        itemVariantId: l.itemVariantId,
        orderedQuantity: l.orderedQuantity.toFixed(3),
      })),
    });

    return tx.purchaseOrder.findUniqueOrThrow({
      where: { id: created.id },
      include: { lines: true },
    });
  });

  sendSuccess(res, po, 201);
});

/** POST /api/v1/receipts – Receive against a PO line (BRD R14-R17, Acceptance #5). */
receiptsRouter.post('/', requireAuth, async (req, res) => {
  const user = requireUser(req);
  requireRole(user, [RoleNames.ADMIN, RoleNames.WAREHOUSE_MANAGER, RoleNames.STORE_MANAGER]);
  const input = createReceiptSchema.parse(req.body);

  const result = await runInTransaction(async (tx) => {
    const po = await tx.purchaseOrder.findFirst({
      where: { id: input.purchaseOrderId, companyId: user.companyId },
      include: {
        lines: {
          include: {
            itemVariant: { select: { id: true, itemId: true } },
          },
        },
      },
    });
    if (!po) {
      throw new NotFoundError('Purchase order');
    }
    if (po.status === PurchaseOrderStatus.CANCELLED) {
      throw new BusinessRuleError('PO_CANCELLED', 'Cannot receive against a cancelled purchase order');
    }

    requireSiteAccess(user, po.siteId);

    if (input.locationId) {
      const location = await tx.location.findFirst({
        where: { id: input.locationId, companyId: user.companyId, siteId: po.siteId, isActive: true },
        select: { id: true },
      });
      if (!location) {
        throw new NotFoundError('Location');
      }
    }

    const lineMap = new Map(po.lines.map((l) => [l.id, l]));
    for (const reqLine of input.lines) {
      if (!lineMap.has(reqLine.purchaseOrderLineId)) {
        throw new NotFoundError('Purchase order line');
      }
      if (Number.isNaN(reqLine.expiryDate.getTime())) {
        throw new BadRequestError('Valid expiry date is required');
      }
    }

    await acquireStockLocks(
      tx,
      input.lines.map((reqLine) => ({
        companyId: user.companyId,
        siteId: po.siteId,
        itemVariantId: lineMap.get(reqLine.purchaseOrderLineId)!.itemVariantId,
      })),
    );

    // Re-read PO lines after acquiring locks so concurrent receipts cannot over-receive
    const freshLines = await tx.purchaseOrderLine.findMany({
      where: { purchaseOrderId: po.id, companyId: user.companyId },
      include: { itemVariant: { select: { id: true, itemId: true } } },
    });
    const freshMap = new Map(freshLines.map((l) => [l.id, l]));

    const pendingTotals = new Map<string, number>();
    for (const reqLine of input.lines) {
      pendingTotals.set(
        reqLine.purchaseOrderLineId,
        (pendingTotals.get(reqLine.purchaseOrderLineId) ?? 0) + reqLine.quantity,
      );
    }

    for (const [lineId, addQty] of pendingTotals) {
      const line = freshMap.get(lineId);
      if (!line) {
        throw new NotFoundError('Purchase order line');
      }
      const ordered = toNumber(line.orderedQuantity);
      const alreadyReceived = toNumber(line.receivedQuantity);
      if (alreadyReceived + addQty > ordered + 1e-9) {
        throw new BusinessRuleError(
          'OVER_RECEIPT',
          `Cannot receive more than ordered quantity (${alreadyReceived + addQty} > ${ordered})`,
        );
      }
    }

    const movements = [];
    for (const reqLine of input.lines) {
      const poLine = freshMap.get(reqLine.purchaseOrderLineId)!;

      const batch = await tx.batch.upsert({
        where: {
          companyId_itemVariantId_batchNumber: {
            companyId: user.companyId,
            itemVariantId: poLine.itemVariantId,
            batchNumber: reqLine.batchNumber,
          },
        },
        update: {
          expiryDate: reqLine.expiryDate,
          supplierId: po.supplierId,
          ...(reqLine.costPerPack !== undefined ? { costPerPack: reqLine.costPerPack.toFixed(2) } : {}),
        },
        create: {
          companyId: user.companyId,
          itemVariantId: poLine.itemVariantId,
          supplierId: po.supplierId,
          batchNumber: reqLine.batchNumber,
          expiryDate: reqLine.expiryDate,
          ...(reqLine.costPerPack !== undefined ? { costPerPack: reqLine.costPerPack.toFixed(2) } : {}),
        },
      });

      const movement = await tx.stockMovement.create({
        data: {
          companyId: user.companyId,
          siteId: po.siteId,
          locationId: input.locationId ?? null,
          itemId: poLine.itemVariant.itemId,
          itemVariantId: poLine.itemVariantId,
          batchId: batch.id,
          quantity: reqLine.quantity.toFixed(3),
          movementType: MovementType.RECEIVING,
          referenceType: 'PURCHASE_ORDER',
          referenceId: po.id,
          createdBy: user.staffId,
        },
      });
      movements.push(movement);
    }

    for (const [lineId, addQty] of pendingTotals) {
      const line = freshMap.get(lineId)!;
      const nextReceived = toNumber(line.receivedQuantity) + addQty;
      await tx.purchaseOrderLine.update({
        where: { id: lineId },
        data: { receivedQuantity: nextReceived.toFixed(3) },
      });
    }

    const updatedLines = await tx.purchaseOrderLine.findMany({
      where: { purchaseOrderId: po.id, companyId: user.companyId },
    });
    const allReceived = updatedLines.every((l) => toNumber(l.receivedQuantity) >= toNumber(l.orderedQuantity) - 1e-9);
    const nextStatus = allReceived ? PurchaseOrderStatus.RECEIVED : PurchaseOrderStatus.PARTIAL;

    const updatedPo = await tx.purchaseOrder.update({
      where: { id: po.id },
      data: { status: nextStatus },
      include: { lines: true },
    });

    return { purchaseOrder: updatedPo, movements };
  });

  publishStockMovements(result.movements);
  sendSuccess(res, result, 201);
});
