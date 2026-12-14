import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { MovementType, ScheduleType } from '../../generated/prisma/client.js';
import { requireAuth, requireUser } from '../../middleware/auth.js';
import { sendSuccess } from '../../utils/response.js';
import { addDaysUtc, startOfUtcDay, toNumber } from '../stock/stock.service.js';

export const reportsRouter = Router();

const returnsReportQuerySchema = z.object({
  date: z.coerce.date().optional(),
});

const scheduleHQuerySchema = z.object({
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

const INCOMING_TYPES = new Set<MovementType>([
  MovementType.RECEIVING,
  MovementType.TRANSFER_IN,
  MovementType.ADJUSTMENT_IN,
]);

/** GET /api/v1/reports/returns?date= – Near-expiry batches grouped by supplier (BRD R35, §11.8, Acceptance #8). */
reportsRouter.get('/returns', requireAuth, async (req, res) => {
  const user = requireUser(req);
  const { date } = returnsReportQuerySchema.parse(req.query);
  const referenceDate = startOfUtcDay(date ?? new Date());

  const movements = await prisma.stockMovement.findMany({
    where: { companyId: user.companyId, batchId: { not: null } },
    select: {
      siteId: true,
      itemId: true,
      itemVariantId: true,
      batchId: true,
      movementType: true,
      quantity: true,
      site: { select: { id: true, code: true, name: true } },
      item: { select: { id: true, name: true } },
      itemVariant: { select: { id: true, itemCode: true, packSize: true, packQuantity: true } },
      batch: {
        select: {
          id: true,
          batchNumber: true,
          expiryDate: true,
          costPerPack: true,
          supplier: { select: { id: true, name: true, nearExpiryDays: true } },
        },
      },
    },
  });

  type Key = string;
  const siteBatchMap = new Map<
    Key,
    {
      site: { id: string; code: string; name: string };
      item: { id: string; name: string };
      itemVariant: { id: string; itemCode: string; packSize: string; packQuantity: number };
      batch: NonNullable<(typeof movements)[number]['batch']>;
      quantity: number;
    }
  >();

  for (const m of movements) {
    if (!m.batch || !m.batch.expiryDate) {
      continue;
    }
    const key = `${m.siteId}:${m.batch.id}`;
    let entry = siteBatchMap.get(key);
    if (!entry) {
      entry = {
        site: m.site,
        item: m.item,
        itemVariant: m.itemVariant,
        batch: m.batch,
        quantity: 0,
      };
      siteBatchMap.set(key, entry);
    }
    const qty = toNumber(m.quantity);
    entry.quantity += INCOMING_TYPES.has(m.movementType) ? qty : -qty;
  }

  const bySupplier = new Map<
    string,
    {
      supplierId: string | null;
      supplierName: string;
      nearExpiryDays: number;
      totalCost: number;
      items: Array<{
        siteId: string;
        siteCode: string;
        siteName: string;
        itemId: string;
        itemName: string;
        itemVariantId: string;
        itemCode: string;
        batchId: string;
        batchNumber: string;
        expiryDate: Date;
        quantity: number;
        unitCost: number;
        totalCost: number;
      }>;
    }
  >();

  for (const entry of siteBatchMap.values()) {
    const qty = Math.round(entry.quantity * 1000) / 1000;
    if (qty <= 0 || !entry.batch.expiryDate) {
      continue;
    }
    const nearExpiryDays = entry.batch.supplier?.nearExpiryDays ?? 60;
    const cutoff = addDaysUtc(referenceDate, nearExpiryDays);
    if (startOfUtcDay(entry.batch.expiryDate).getTime() > cutoff.getTime()) {
      continue;
    }

    const costPerPack = entry.batch.costPerPack ? toNumber(entry.batch.costPerPack) : 0;
    const unitCost = Math.round((costPerPack / Math.max(1, entry.itemVariant.packQuantity)) * 100) / 100;
    const lineCost = Math.round(qty * unitCost * 100) / 100;

    const supplierKey = entry.batch.supplier?.id ?? 'UNASSIGNED';
    let group = bySupplier.get(supplierKey);
    if (!group) {
      group = {
        supplierId: entry.batch.supplier?.id ?? null,
        supplierName: entry.batch.supplier?.name ?? 'Unassigned Supplier',
        nearExpiryDays,
        totalCost: 0,
        items: [],
      };
      bySupplier.set(supplierKey, group);
    }

    group.totalCost = Math.round((group.totalCost + lineCost) * 100) / 100;
    group.items.push({
      siteId: entry.site.id,
      siteCode: entry.site.code,
      siteName: entry.site.name,
      itemId: entry.item.id,
      itemName: entry.item.name,
      itemVariantId: entry.itemVariant.id,
      itemCode: entry.itemVariant.itemCode,
      batchId: entry.batch.id,
      batchNumber: entry.batch.batchNumber,
      expiryDate: entry.batch.expiryDate,
      quantity: qty,
      unitCost,
      totalCost: lineCost,
    });
  }

  sendSuccess(res, {
    referenceDate: referenceDate.toISOString(),
    suppliers: Array.from(bySupplier.values()),
  });
});

/** GET /api/v1/reports/schedule-h – Schedule H issue register for any period (BRD R33). */
reportsRouter.get('/schedule-h', requireAuth, async (req, res) => {
  const user = requireUser(req);
  const { from, to } = scheduleHQuerySchema.parse(req.query);

  const issues = await prisma.issue.findMany({
    where: {
      companyId: user.companyId,
      ...(from || to
        ? {
            createdAt: {
              ...(from ? { gte: from } : {}),
              ...(to ? { lte: to } : {}),
            },
          }
        : {}),
      lines: {
        some: { item: { schedule: { in: [ScheduleType.SCHEDULE_H, ScheduleType.SCHEDULE_H1] } } },
      },
    },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      site: { select: { id: true, code: true, name: true } },
      issuer: { select: { id: true, name: true } },
      prescriberName: true,
      prescriberRegNo: true,
      prescriptionDate: true,
      createdAt: true,
      lines: {
        where: { item: { schedule: { in: [ScheduleType.SCHEDULE_H, ScheduleType.SCHEDULE_H1] } } },
        select: {
          quantity: true,
          item: { select: { id: true, name: true, schedule: true } },
          itemVariant: { select: { id: true, itemCode: true, packSize: true } },
          batch: { select: { id: true, batchNumber: true, expiryDate: true } },
        },
      },
    },
  });

  sendSuccess(res, issues);
});
