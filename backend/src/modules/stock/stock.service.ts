import { prisma, type DbClient } from '../../config/database.js';
import { MovementType } from '../../generated/prisma/client.js';
import { BadRequestError, BusinessRuleError, NotFoundError } from '../../utils/errors.js';

const INCOMING_TYPES = new Set<MovementType>([
  MovementType.RECEIVING,
  MovementType.TRANSFER_IN,
  MovementType.ADJUSTMENT_IN,
]);

export function startOfUtcDay(date: Date): Date {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

export function addDaysUtc(date: Date, days: number): Date {
  const start = startOfUtcDay(date);
  return new Date(start.getTime() + days * 24 * 60 * 60 * 1000);
}

export function isBatchExpired(expiryDate: Date | null, asOf: Date): boolean {
  if (!expiryDate) {
    return false;
  }
  return startOfUtcDay(expiryDate).getTime() < startOfUtcDay(asOf).getTime();
}

export function toNumber(value: unknown): number {
  if (typeof value === 'number') {
    return value;
  }
  if (value !== null && typeof value === 'object' && 'toNumber' in value && typeof value.toNumber === 'function') {
    return Number(value.toNumber());
  }
  return Number(value ?? 0);
}

/**
 * Acquires transaction-scoped PostgreSQL advisory locks in deterministic order
 * so concurrent stock movements on the same (company, site, variant) serialize
 * without deadlocks or lost updates (BRD R11, R13, Acceptance #3).
 */
export async function acquireStockLocks(
  tx: DbClient,
  keys: Array<{ companyId: string; siteId: string; itemVariantId: string }>,
): Promise<void> {
  const uniqueKeys = Array.from(new Set(keys.map((k) => `${k.companyId}:${k.siteId}:${k.itemVariantId}`))).sort();
  for (const key of uniqueKeys) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
  }
}

export interface BatchBalanceInfo {
  batchId: string;
  batchNumber: string;
  expiryDate: Date | null;
  receivedAt: Date;
  costPerPack: number | null;
  supplierId: string | null;
  onHandQuantity: number;
  reservedForReturn: number;
  availableQuantity: number;
}

export async function getVariantBatchBalances(
  tx: DbClient,
  companyId: string,
  siteId: string,
  itemVariantId: string,
): Promise<BatchBalanceInfo[]> {
  const [movements, pendingReturnLines] = await Promise.all([
    tx.stockMovement.findMany({
      where: { companyId, siteId, itemVariantId, batchId: { not: null } },
      select: {
        batchId: true,
        movementType: true,
        quantity: true,
        batch: {
          select: {
            id: true,
            batchNumber: true,
            expiryDate: true,
            receivedAt: true,
            costPerPack: true,
            supplierId: true,
          },
        },
      },
    }),
    tx.supplierReturnLine.findMany({
      where: {
        companyId,
        siteId,
        itemVariantId,
        supplierReturn: { status: 'PENDING' },
      },
      select: { batchId: true, quantity: true },
    }),
  ]);

  const reservedByBatch = new Map<string, number>();
  for (const line of pendingReturnLines) {
    reservedByBatch.set(line.batchId, (reservedByBatch.get(line.batchId) ?? 0) + toNumber(line.quantity));
  }

  const byBatch = new Map<string, BatchBalanceInfo>();
  for (const movement of movements) {
    if (!movement.batchId || !movement.batch) {
      continue;
    }
    let entry = byBatch.get(movement.batchId);
    if (!entry) {
      entry = {
        batchId: movement.batch.id,
        batchNumber: movement.batch.batchNumber,
        expiryDate: movement.batch.expiryDate,
        receivedAt: movement.batch.receivedAt,
        costPerPack: movement.batch.costPerPack ? toNumber(movement.batch.costPerPack) : null,
        supplierId: movement.batch.supplierId,
        onHandQuantity: 0,
        reservedForReturn: reservedByBatch.get(movement.batchId) ?? 0,
        availableQuantity: 0,
      };
      byBatch.set(movement.batchId, entry);
    }

    const qty = toNumber(movement.quantity);
    if (INCOMING_TYPES.has(movement.movementType)) {
      entry.onHandQuantity += qty;
    } else {
      entry.onHandQuantity -= qty;
    }
  }

  for (const entry of byBatch.values()) {
    entry.onHandQuantity = Math.round(entry.onHandQuantity * 1000) / 1000;
    entry.availableQuantity = Math.max(0, Math.round((entry.onHandQuantity - entry.reservedForReturn) * 1000) / 1000);
  }

  return Array.from(byBatch.values());
}

export interface FefoAllocationResult {
  batchId: string;
  batchNumber: string;
  expiryDate: Date | null;
  quantity: number;
  unitCost: number | null;
}

/**
 * Allocates stock using FEFO (earliest expiry first; tie-breaker: receivedAt ASC)
 * while blocking expired and return-reserved stock (BRD R28-R30, §11.3, §11.8).
 */
export function allocateFefoBatches(params: {
  batches: BatchBalanceInfo[];
  requestedQuantity: number;
  packQuantity: number;
  asOfDate: Date;
  overrideBatchId?: string;
  overrideReason?: string;
}): FefoAllocationResult[] {
  const { batches, requestedQuantity, packQuantity, asOfDate, overrideBatchId, overrideReason } = params;

  if (!Number.isFinite(requestedQuantity) || requestedQuantity <= 0) {
    throw new BadRequestError('Quantity must be greater than zero');
  }

  const unitCostFor = (costPerPack: number | null): number | null => {
    if (costPerPack === null) {
      return null;
    }
    return Math.round((costPerPack / Math.max(1, packQuantity)) * 100) / 100;
  };

  if (overrideBatchId) {
    if (!overrideReason?.trim()) {
      throw new BadRequestError('A reason is required when overriding FEFO');
    }
    const target = batches.find((b) => b.batchId === overrideBatchId);
    if (!target) {
      throw new NotFoundError('Batch');
    }
    if (isBatchExpired(target.expiryDate, asOfDate)) {
      throw new BusinessRuleError('EXPIRED_STOCK', 'Expired stock cannot be issued or transferred');
    }
    if (target.availableQuantity < requestedQuantity) {
      throw new BusinessRuleError('INSUFFICIENT_STOCK', 'Insufficient available stock in selected batch');
    }
    return [
      {
        batchId: target.batchId,
        batchNumber: target.batchNumber,
        expiryDate: target.expiryDate,
        quantity: requestedQuantity,
        unitCost: unitCostFor(target.costPerPack),
      },
    ];
  }

  const eligible = batches
    .filter((b) => b.availableQuantity > 0 && !isBatchExpired(b.expiryDate, asOfDate))
    .sort((a, b) => {
      if (a.expiryDate && b.expiryDate) {
        const expDiff = a.expiryDate.getTime() - b.expiryDate.getTime();
        if (expDiff !== 0) {
          return expDiff;
        }
      } else if (a.expiryDate && !b.expiryDate) {
        return -1;
      } else if (!a.expiryDate && b.expiryDate) {
        return 1;
      }
      return a.receivedAt.getTime() - b.receivedAt.getTime();
    });

  let remaining = requestedQuantity;
  const allocations: FefoAllocationResult[] = [];

  for (const batch of eligible) {
    if (remaining <= 0) {
      break;
    }
    const allocated = Math.min(batch.availableQuantity, remaining);
    allocations.push({
      batchId: batch.batchId,
      batchNumber: batch.batchNumber,
      expiryDate: batch.expiryDate,
      quantity: Math.round(allocated * 1000) / 1000,
      unitCost: unitCostFor(batch.costPerPack),
    });
    remaining = Math.round((remaining - allocated) * 1000) / 1000;
  }

  if (remaining > 0) {
    throw new BusinessRuleError('INSUFFICIENT_STOCK', 'Insufficient unexpired stock to fulfil request');
  }

  return allocations;
}

export async function getCompanyStockView(companyId: string, productId?: string) {
  let itemFilter: string | undefined;
  if (productId) {
    const item = await prisma.item.findFirst({
      where: { id: productId, companyId },
      select: { id: true },
    });
    if (item) {
      itemFilter = item.id;
    } else {
      const variant = await prisma.itemVariant.findFirst({
        where: { id: productId, companyId },
        select: { itemId: true },
      });
      if (!variant) {
        // BRD A.2: another company's record must return "not found"
        throw new NotFoundError('Product');
      }
      itemFilter = variant.itemId;
    }
  }

  const [items, movements, inTransitTransfers, pendingReturns] = await Promise.all([
    prisma.item.findMany({
      where: { companyId, ...(itemFilter ? { id: itemFilter } : { isActive: true }) },
      select: {
        id: true,
        name: true,
        genericName: true,
        manufacturer: true,
        form: true,
        strength: true,
        schedule: true,
        isActive: true,
        variants: {
          where: { isActive: true },
          select: { id: true, itemCode: true, barcode: true, packSize: true, packQuantity: true },
        },
      },
      orderBy: { name: 'asc' },
    }),
    prisma.stockMovement.findMany({
      where: { companyId, ...(itemFilter ? { itemId: itemFilter } : {}) },
      select: {
        siteId: true,
        itemId: true,
        itemVariantId: true,
        batchId: true,
        movementType: true,
        quantity: true,
        site: { select: { id: true, code: true, name: true, type: true } },
        batch: { select: { id: true, batchNumber: true, expiryDate: true } },
      },
    }),
    prisma.transferLine.findMany({
      where: {
        companyId,
        ...(itemFilter ? { itemId: itemFilter } : {}),
        transfer: { status: 'IN_TRANSIT' },
      },
      select: {
        itemId: true,
        itemVariantId: true,
        batchId: true,
        dispatchedQuantity: true,
        batch: { select: { batchNumber: true, expiryDate: true } },
        transfer: {
          select: {
            id: true,
            transferNumber: true,
            fromSite: { select: { id: true, code: true, name: true } },
            toSite: { select: { id: true, code: true, name: true } },
            dispatchedAt: true,
          },
        },
      },
    }),
    prisma.supplierReturnLine.findMany({
      where: {
        companyId,
        ...(itemFilter ? { itemId: itemFilter } : {}),
        supplierReturn: { status: 'PENDING' },
      },
      select: { siteId: true, batchId: true, quantity: true },
    }),
  ]);

  const reservedBySiteBatch = new Map<string, number>();
  for (const r of pendingReturns) {
    const key = `${r.siteId}:${r.batchId}`;
    reservedBySiteBatch.set(key, (reservedBySiteBatch.get(key) ?? 0) + toNumber(r.quantity));
  }

  type SiteBatchKey = string;
  const siteBatchBalances = new Map<
    SiteBatchKey,
    {
      itemId: string;
      itemVariantId: string;
      siteId: string;
      siteCode: string;
      siteName: string;
      siteType: string;
      batchId: string | null;
      batchNumber: string | null;
      expiryDate: Date | null;
      quantity: number;
    }
  >();

  for (const m of movements) {
    const key = `${m.itemVariantId}:${m.siteId}:${m.batchId ?? 'NONE'}`;
    let entry = siteBatchBalances.get(key);
    if (!entry) {
      entry = {
        itemId: m.itemId,
        itemVariantId: m.itemVariantId,
        siteId: m.site.id,
        siteCode: m.site.code,
        siteName: m.site.name,
        siteType: m.site.type,
        batchId: m.batch?.id ?? null,
        batchNumber: m.batch?.batchNumber ?? null,
        expiryDate: m.batch?.expiryDate ?? null,
        quantity: 0,
      };
      siteBatchBalances.set(key, entry);
    }
    const qty = toNumber(m.quantity);
    entry.quantity += INCOMING_TYPES.has(m.movementType) ? qty : -qty;
  }

  const results = items.map((item) => {
    const itemBalances = Array.from(siteBatchBalances.values())
      .filter((b) => b.itemId === item.id)
      .map((b) => {
        const reserved = b.batchId ? (reservedBySiteBatch.get(`${b.siteId}:${b.batchId}`) ?? 0) : 0;
        const onHand = Math.round(b.quantity * 1000) / 1000;
        return {
          siteId: b.siteId,
          siteCode: b.siteCode,
          siteName: b.siteName,
          siteType: b.siteType,
          itemVariantId: b.itemVariantId,
          batchId: b.batchId,
          batchNumber: b.batchNumber,
          expiryDate: b.expiryDate,
          quantity: onHand,
          reservedForReturn: reserved,
          availableQuantity: Math.max(0, Math.round((onHand - reserved) * 1000) / 1000),
        };
      })
      .filter((b) => b.quantity !== 0);

    const itemInTransit = inTransitTransfers
      .filter((t) => t.itemId === item.id)
      .map((t) => ({
        transferId: t.transfer.id,
        transferNumber: t.transfer.transferNumber,
        itemVariantId: t.itemVariantId,
        batchId: t.batchId,
        batchNumber: t.batch.batchNumber,
        expiryDate: t.batch.expiryDate,
        fromSite: t.transfer.fromSite,
        toSite: t.transfer.toSite,
        quantity: toNumber(t.dispatchedQuantity),
        dispatchedAt: t.transfer.dispatchedAt,
      }));

    const totalOnHand = Math.round(itemBalances.reduce((sum, b) => sum + b.quantity, 0) * 1000) / 1000;
    const totalInTransit = Math.round(itemInTransit.reduce((sum, t) => sum + t.quantity, 0) * 1000) / 1000;

    return {
      ...item,
      totalOnHand,
      totalInTransit,
      sites: itemBalances,
      inTransit: itemInTransit,
    };
  });

  return results;
}
