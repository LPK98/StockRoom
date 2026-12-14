import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/database.js';
import { requireAuth, requireUser } from '../../middleware/auth.js';
import { sendSuccess } from '../../utils/response.js';

export const productsRouter = Router();

const searchQuerySchema = z.object({
  search: z.string().trim().optional().default(''),
  includeInactive: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

/** GET /api/v1/products?search= – Search items by name, genericName, itemCode or barcode (BRD R5-R8, A.3). */
productsRouter.get('/', requireAuth, async (req, res) => {
  const user = requireUser(req);
  const { search, includeInactive } = searchQuerySchema.parse(req.query);

  const items = await prisma.item.findMany({
    where: {
      companyId: user.companyId,
      ...(includeInactive ? {} : { isActive: true }),
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' } },
              { genericName: { contains: search, mode: 'insensitive' } },
              {
                variants: {
                  some: {
                    ...(includeInactive ? {} : { isActive: true }),
                    OR: [
                      { barcode: { contains: search, mode: 'insensitive' } },
                      { itemCode: { contains: search, mode: 'insensitive' } },
                    ],
                  },
                },
              },
            ],
          }
        : {}),
    },
    select: {
      id: true,
      name: true,
      genericName: true,
      manufacturer: true,
      form: true,
      strength: true,
      hsnCode: true,
      schedule: true,
      isActive: true,
      variants: {
        where: includeInactive ? {} : { isActive: true },
        select: {
          id: true,
          itemCode: true,
          barcode: true,
          packSize: true,
          packQuantity: true,
          isActive: true,
        },
      },
    },
    orderBy: { name: 'asc' },
    take: 50,
  });

  sendSuccess(res, items);
});
