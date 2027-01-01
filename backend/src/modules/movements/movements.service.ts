import type { Prisma } from '../../generated/prisma/client.js';
import { MovementType, type AdjustmentReason } from '../../generated/prisma/client.js';
import type { AuthenticatedUser } from '../../middleware/auth.js';
import { RoleNames } from '../../middleware/auth.js';
import { runInTransaction } from '../../services/transaction.js';
import { BusinessRuleError, ConflictError, ForbiddenError, NotFoundError } from '../../utils/errors.js';
import { acquireStockLocks, getVariantBatchBalances, toNumber } from '../stock/stock.service.js';

export const movementInclude = {
  site: { select: { id: true, code: true, name: true } },
  item: { select: { id: true, name: true } },
  itemVariant: { select: { id: true, itemCode: true, packSize: true, packQuantity: true } },
  batch: { select: { id: true, batchNumber: true, expiryDate: true } },
  creator: { select: { id: true, name: true } },
} satisfies Prisma.StockMovementInclude;

export interface CreateManualMovementInput {
  siteId: string;
  itemVariantId: string;
  batchId: string;
  locationId?: string;
  quantity: number;
  movementType: typeof MovementType.ADJUSTMENT_IN | typeof MovementType.ADJUSTMENT_OUT;
  reason: AdjustmentReason;
  reasonNotes?: string;
  idempotencyKey?: string;
}

export async function createManualMovement(user: AuthenticatedUser, input: CreateManualMovementInput) {
  return runInTransaction(async (tx) => {
    const [site, variant, batch] = await Promise.all([
      tx.site.findFirst({
        where: { id: input.siteId, companyId: user.companyId, isActive: true },
        select: { id: true },
      }),
      tx.itemVariant.findFirst({
        where: { id: input.itemVariantId, companyId: user.companyId, isActive: true },
        select: { id: true, itemId: true, packQuantity: true },
      }),
      tx.batch.findFirst({
        where: { id: input.batchId, companyId: user.companyId, itemVariantId: input.itemVariantId },
        select: { id: true, costPerPack: true },
      }),
    ]);

    if (!site || !variant || !batch) {
      throw new NotFoundError('Movement target');
    }

    if (input.locationId) {
      const location = await tx.location.findFirst({
        where: { id: input.locationId, companyId: user.companyId, siteId: site.id, isActive: true },
        select: { id: true },
      });
      if (!location) {
        throw new NotFoundError('Location');
      }
    }

    await acquireStockLocks(tx, [
      { companyId: user.companyId, siteId: site.id, itemVariantId: variant.id },
    ]);

    if (input.idempotencyKey) {
      // Serialize requests using the same company-scoped key even when their stock keys differ.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`movement-idempotency:${user.companyId}:${input.idempotencyKey}`}))`;
      const existing = await tx.stockMovement.findFirst({
        where: { companyId: user.companyId, idempotencyKey: input.idempotencyKey },
        include: movementInclude,
      });
      if (existing) {
        const sameRequest =
          existing.siteId === site.id &&
          existing.itemVariantId === variant.id &&
          existing.batchId === batch.id &&
          existing.locationId === (input.locationId ?? null) &&
          existing.movementType === input.movementType &&
          existing.reason === input.reason &&
          toNumber(existing.quantity) === input.quantity &&
          existing.reasonNotes === (input.reasonNotes?.trim() || null);
        if (!sameRequest) {
          throw new ConflictError('Idempotency key was already used for a different movement');
        }
        return { movement: existing, created: false };
      }
    }

    const balances = await getVariantBatchBalances(tx, user.companyId, site.id, variant.id);
    const batchBalance = balances.find((entry) => entry.batchId === batch.id);
    const onHand = batchBalance?.onHandQuantity ?? 0;
    const unitCost = batch.costPerPack ? toNumber(batch.costPerPack) / Math.max(1, variant.packQuantity) : 0;
    const costImpact = input.quantity * unitCost;

    if ((input.quantity > 50 || costImpact > 5000) && user.role !== RoleNames.ADMIN) {
      throw new ForbiddenError('Adjustments over 50 units or Rs. 5,000 require an Administrator');
    }
    if (user.role === RoleNames.STORE_MANAGER && input.quantity > Math.max(1, 0.005 * onHand)) {
      throw new ForbiddenError(
        'Count difference exceeds Store Manager approval limit and requires Warehouse Manager or Administrator',
      );
    }
    if (input.movementType === MovementType.ADJUSTMENT_OUT && (batchBalance?.availableQuantity ?? 0) < input.quantity) {
      throw new BusinessRuleError('INSUFFICIENT_STOCK', 'Insufficient available stock for adjustment');
    }

    const movement = await tx.stockMovement.create({
      data: {
        companyId: user.companyId,
        siteId: site.id,
        locationId: input.locationId ?? null,
        itemId: variant.itemId,
        itemVariantId: variant.id,
        batchId: batch.id,
        quantity: input.quantity.toFixed(3),
        movementType: input.movementType,
        reason: input.reason,
        reasonNotes: input.reasonNotes?.trim() || null,
        idempotencyKey: input.idempotencyKey ?? null,
        createdBy: user.staffId,
      },
      include: movementInclude,
    });
    return { movement, created: true };
  });
}

export function serializeMovement(movement: { quantity: unknown } & Record<string, unknown>) {
  return { ...movement, quantity: toNumber(movement.quantity) };
}
