import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { MovementType } from '../../generated/prisma/client.js';
import { requireAuth, requireUser } from '../../middleware/auth.js';
import { NotFoundError } from '../../utils/errors.js';
import { sendSuccess } from '../../utils/response.js';
import { idSchema } from '../../utils/validation.js';
import { getCompanyStockView, toNumber } from './stock.service.js';

export const stockRouter = Router();

const stockQuerySchema = z.object({
  productId: idSchema.optional(),
});

const stockCardQuerySchema = z.object({
  productId: idSchema,
  siteId: idSchema,
});

const INCOMING_TYPES = new Set<MovementType>([
  MovementType.RECEIVING,
  MovementType.TRANSFER_IN,
  MovementType.ADJUSTMENT_IN,
]);

/** GET /api/v1/stock?productId= – Stock by site and batch, with in-transit (BRD R2, R19, A.2, A.3). */
stockRouter.get('/', requireAuth, async (req, res) => {
  const user = requireUser(req);
  const { productId } = stockQuerySchema.parse(req.query);
  const stock = await getCompanyStockView(user.companyId, productId);
  sendSuccess(res, stock);
});

/** GET /api/v1/stock/card?productId=&siteId= – Running stock card per item and site (BRD R12). */
stockRouter.get('/card', requireAuth, async (req, res) => {
  const user = requireUser(req);
  const { productId, siteId } = stockCardQuerySchema.parse(req.query);

  const [item, site] = await Promise.all([
    prisma.item.findFirst({ where: { id: productId, companyId: user.companyId }, select: { id: true, name: true } }),
    prisma.site.findFirst({
      where: { id: siteId, companyId: user.companyId },
      select: { id: true, code: true, name: true },
    }),
  ]);
  if (!item) {
    throw new NotFoundError('Product');
  }
  if (!site) {
    throw new NotFoundError('Site');
  }

  const movements = await prisma.stockMovement.findMany({
    where: { companyId: user.companyId, itemId: item.id, siteId: site.id },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      movementType: true,
      quantity: true,
      reason: true,
      reasonNotes: true,
      referenceType: true,
      referenceId: true,
      createdAt: true,
      creator: { select: { id: true, name: true } },
      batch: { select: { batchNumber: true, expiryDate: true } },
    },
  });

  let runningBalance = 0;
  const entries = movements.map((m) => {
    const qty = toNumber(m.quantity);
    runningBalance += INCOMING_TYPES.has(m.movementType) ? qty : -qty;
    runningBalance = Math.round(runningBalance * 1000) / 1000;
    return {
      ...m,
      quantity: qty,
      runningBalance,
    };
  });

  sendSuccess(res, { product: item, site, entries });
});
