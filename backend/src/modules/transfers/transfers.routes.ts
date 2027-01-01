import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { MovementType, TransferStatus } from '../../generated/prisma/client.js';
import { requireAuth, requireRole, requireSiteAccess, requireUser, RoleNames } from '../../middleware/auth.js';
import { runInTransaction } from '../../services/transaction.js';
import { publishStockMovements } from '../../realtime/socket.js';
import { BadRequestError, BusinessRuleError, NotFoundError } from '../../utils/errors.js';
import { sendSuccess } from '../../utils/response.js';
import { idParamsSchema, idSchema } from '../../utils/validation.js';
import { acquireStockLocks, allocateFefoBatches, getVariantBatchBalances, toNumber } from '../stock/stock.service.js';

export const transfersRouter = Router();

const dispatchTransferSchema = z
  .object({
    fromSiteId: idSchema,
    toSiteId: idSchema,
    transferNumber: z.string().trim().min(1).optional(),
    vehicleNumber: z.string().trim().optional(),
    driverName: z.string().trim().optional(),
    lines: z
      .array(
        z.object({
          itemVariantId: idSchema,
          quantity: z.number().finite().positive(),
          fefoOverrideBatchId: idSchema.optional(),
          fefoOverrideReason: z.string().trim().optional(),
        }),
      )
      .min(1),
  })
  .strict();

const receiveTransferSchema = z
  .object({
    shortfallNote: z.string().trim().optional(),
    lines: z
      .array(
        z.object({
          transferLineId: idSchema,
          receivedQuantity: z.number().finite().nonnegative(),
        }),
      )
      .min(1),
  })
  .strict();

const closeShortfallSchema = z
  .object({
    shortfallNote: z.string().trim().min(1, 'Manager note is required to close a transfer shortfall'),
  })
  .strict();

/** POST /api/v1/transfers – Dispatch transfer using FEFO (BRD R18-R19, R28-R30, Acceptance #4). */
transfersRouter.post('/', requireAuth, async (req, res) => {
  const user = requireUser(req);
  requireRole(user, [RoleNames.ADMIN, RoleNames.WAREHOUSE_MANAGER, RoleNames.STORE_MANAGER]);
  const input = dispatchTransferSchema.parse(req.body);

  if (input.fromSiteId === input.toSiteId) {
    throw new BadRequestError('Source and destination sites must be different');
  }
  requireSiteAccess(user, input.fromSiteId);

  const result = await runInTransaction(async (tx) => {
    const [fromSite, toSite, variants] = await Promise.all([
      tx.site.findFirst({
        where: { id: input.fromSiteId, companyId: user.companyId, isActive: true },
        select: { id: true },
      }),
      tx.site.findFirst({
        where: { id: input.toSiteId, companyId: user.companyId, isActive: true },
        select: { id: true },
      }),
      tx.itemVariant.findMany({
        where: { id: { in: input.lines.map((l) => l.itemVariantId) }, companyId: user.companyId, isActive: true },
        select: { id: true, itemId: true, packQuantity: true },
      }),
    ]);

    if (!fromSite || !toSite) {
      throw new NotFoundError('Site');
    }
    const variantMap = new Map(variants.map((v) => [v.id, v]));
    if (variantMap.size !== new Set(input.lines.map((l) => l.itemVariantId)).size) {
      throw new NotFoundError('Item variant');
    }

    await acquireStockLocks(
      tx,
      input.lines.map((l) => ({
        companyId: user.companyId,
        siteId: input.fromSiteId,
        itemVariantId: l.itemVariantId,
      })),
    );

    const now = new Date();
    const allocatedLines: Array<{
      itemId: string;
      itemVariantId: string;
      batchId: string;
      quantity: number;
      unitCost: number | null;
      fefoOverrideReason?: string;
    }> = [];

    for (const line of input.lines) {
      const variant = variantMap.get(line.itemVariantId)!;
      const balances = await getVariantBatchBalances(tx, user.companyId, input.fromSiteId, line.itemVariantId);
      const allocations = allocateFefoBatches({
        batches: balances,
        requestedQuantity: line.quantity,
        packQuantity: variant.packQuantity,
        asOfDate: now,
        overrideBatchId: line.fefoOverrideBatchId,
        overrideReason: line.fefoOverrideReason,
      });

      for (const alloc of allocations) {
        allocatedLines.push({
          itemId: variant.itemId,
          itemVariantId: variant.id,
          batchId: alloc.batchId,
          quantity: alloc.quantity,
          unitCost: alloc.unitCost,
          ...(line.fefoOverrideReason ? { fefoOverrideReason: line.fefoOverrideReason } : {}),
        });
      }
    }

    const transferNumber = input.transferNumber ?? `TRF-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const created = await tx.transfer.create({
      data: {
        companyId: user.companyId,
        transferNumber,
        fromSiteId: input.fromSiteId,
        toSiteId: input.toSiteId,
        vehicleNumber: input.vehicleNumber ?? null,
        driverName: input.driverName ?? null,
        status: TransferStatus.IN_TRANSIT,
        dispatchedBy: user.staffId,
      },
    });

    await tx.transferLine.createMany({
      data: allocatedLines.map((l) => ({
        companyId: user.companyId,
        transferId: created.id,
        itemId: l.itemId,
        itemVariantId: l.itemVariantId,
        batchId: l.batchId,
        dispatchedQuantity: l.quantity.toFixed(3),
        fefoOverrideReason: l.fefoOverrideReason ?? null,
      })),
    });

    const transfer = await tx.transfer.findUniqueOrThrow({
      where: { id: created.id },
      include: { lines: true },
    });

    const movements = [];
    for (const l of allocatedLines) {
      movements.push(
        await tx.stockMovement.create({
          data: {
            companyId: user.companyId,
            siteId: input.fromSiteId,
            itemId: l.itemId,
            itemVariantId: l.itemVariantId,
            batchId: l.batchId,
            quantity: l.quantity.toFixed(3),
            movementType: MovementType.TRANSFER_OUT,
            referenceType: 'TRANSFER',
            referenceId: created.id,
            createdBy: user.staffId,
          },
        }),
      );
    }

    return { transfer, movements };
  });

  publishStockMovements(result.movements);
  sendSuccess(res, result.transfer, 201);
});

/** POST /api/v1/transfers/:id/receive – Receive dispatched transfer (BRD R18-R20, §11.5, Acceptance #6). */
transfersRouter.post('/:id/receive', requireAuth, async (req, res) => {
  const user = requireUser(req);
  requireRole(user, [RoleNames.ADMIN, RoleNames.WAREHOUSE_MANAGER, RoleNames.STORE_MANAGER]);
  const { id } = idParamsSchema.parse(req.params);
  const input = receiveTransferSchema.parse(req.body);

  const result = await runInTransaction(async (tx) => {
    const transfer = await tx.transfer.findFirst({
      where: { id, companyId: user.companyId },
      include: { lines: true },
    });
    if (!transfer) {
      throw new NotFoundError('Transfer');
    }

    requireSiteAccess(user, transfer.toSiteId);

    // Lock transfer row to prevent double-receive race condition (Acceptance #6)
    await tx.$executeRaw`SELECT id FROM "Transfer" WHERE id = ${transfer.id} FOR UPDATE`;
    const lockedTransfer = await tx.transfer.findFirst({
      where: { id: transfer.id, companyId: user.companyId },
      include: { lines: true },
    });
    if (!lockedTransfer) {
      throw new NotFoundError('Transfer');
    }
    if (lockedTransfer.status !== TransferStatus.IN_TRANSIT) {
      throw new BusinessRuleError('TRANSFER_ALREADY_RECEIVED', 'Transfer has already been received');
    }

    const lineMap = new Map(lockedTransfer.lines.map((l) => [l.id, l]));
    if (input.lines.length !== lockedTransfer.lines.length) {
      throw new BadRequestError('All transfer lines must be accounted for when receiving');
    }

    let totalDispatched = 0;
    let totalReceived = 0;
    const movements = [];
    for (const reqLine of input.lines) {
      const line = lineMap.get(reqLine.transferLineId);
      if (!line) {
        throw new NotFoundError('Transfer line');
      }
      const dispatched = toNumber(line.dispatchedQuantity);
      if (reqLine.receivedQuantity > dispatched + 1e-9) {
        throw new BusinessRuleError('OVER_RECEIPT', 'Received quantity cannot exceed dispatched quantity');
      }
      totalDispatched += dispatched;
      totalReceived += reqLine.receivedQuantity;
    }

    await acquireStockLocks(
      tx,
      lockedTransfer.lines.map((l) => ({
        companyId: user.companyId,
        siteId: lockedTransfer.toSiteId,
        itemVariantId: l.itemVariantId,
      })),
    );

    for (const reqLine of input.lines) {
      const line = lineMap.get(reqLine.transferLineId)!;
      await tx.transferLine.update({
        where: { id: line.id },
        data: { receivedQuantity: reqLine.receivedQuantity.toFixed(3) },
      });

      if (reqLine.receivedQuantity > 0) {
        movements.push(
          await tx.stockMovement.create({
            data: {
              companyId: user.companyId,
              siteId: lockedTransfer.toSiteId,
              itemId: line.itemId,
              itemVariantId: line.itemVariantId,
              batchId: line.batchId,
              quantity: reqLine.receivedQuantity.toFixed(3),
              movementType: MovementType.TRANSFER_IN,
              referenceType: 'TRANSFER',
              referenceId: lockedTransfer.id,
              createdBy: user.staffId,
            },
          }),
        );
      }
    }

    const shortfall = totalDispatched - totalReceived;
    const shortfallRatio = totalDispatched > 0 ? shortfall / totalDispatched : 0;
    const needsManagerNote = shortfallRatio > 0.02;

    if (shortfall > 1e-9 && needsManagerNote && !input.shortfallNote?.trim()) {
      // BRD R20 & §11.5: shortfall > 2% stays open/visible until closed with store manager note
      return {
        transfer: await tx.transfer.update({
          where: { id: lockedTransfer.id },
          data: {
            status: TransferStatus.SHORTFALL_OPEN,
            receivedBy: user.staffId,
            receivedAt: new Date(),
          },
          include: { lines: true },
        }),
        movements,
      };
    }

    if (shortfall > 1e-9 && !input.shortfallNote?.trim()) {
      throw new BusinessRuleError('SHORTFALL_NOTE_REQUIRED', 'A reason is required for transfer shortfalls');
    }

    return {
      transfer: await tx.transfer.update({
        where: { id: lockedTransfer.id },
        data: {
          status: TransferStatus.RECEIVED,
          receivedBy: user.staffId,
          receivedAt: new Date(),
          shortfallNote: input.shortfallNote?.trim() ?? null,
          closedBy: shortfall > 1e-9 ? user.staffId : null,
          closedAt: shortfall > 1e-9 ? new Date() : null,
        },
        include: { lines: true },
      }),
      movements,
    };
  });

  publishStockMovements(result.movements);
  sendSuccess(res, result.transfer);
});

/** POST /api/v1/transfers/:id/close – Close an open transfer shortfall with store manager note (BRD R20, §11.5). */
transfersRouter.post('/:id/close', requireAuth, async (req, res) => {
  const user = requireUser(req);
  requireRole(
    user,
    [RoleNames.STORE_MANAGER, RoleNames.ADMIN, RoleNames.WAREHOUSE_MANAGER],
    'Only a store manager or administrator can close a transfer shortfall',
  );
  const { id } = idParamsSchema.parse(req.params);
  const input = closeShortfallSchema.parse(req.body);

  const transfer = await prisma.transfer.findFirst({
    where: { id, companyId: user.companyId },
    select: { id: true, toSiteId: true, status: true },
  });
  if (!transfer) {
    throw new NotFoundError('Transfer');
  }
  requireSiteAccess(user, transfer.toSiteId);

  if (transfer.status !== TransferStatus.SHORTFALL_OPEN) {
    throw new BusinessRuleError('TRANSFER_NOT_OPEN', 'Transfer does not have an open shortfall');
  }

  const closed = await prisma.transfer.update({
    where: { id: transfer.id },
    data: {
      status: TransferStatus.RECEIVED,
      shortfallNote: input.shortfallNote,
      closedBy: user.staffId,
      closedAt: new Date(),
    },
    include: { lines: true },
  });

  sendSuccess(res, closed);
});
