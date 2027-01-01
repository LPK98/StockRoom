import { Router } from 'express';
import { z } from 'zod';
import { MovementType, ScheduleType, type Prisma } from '../../generated/prisma/client.js';
import { requireAuth, requireRole, requireSiteAccess, requireUser, RoleNames } from '../../middleware/auth.js';
import { runInTransaction } from '../../services/transaction.js';
import { publishStockMovements } from '../../realtime/socket.js';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../utils/errors.js';
import { sendSuccess } from '../../utils/response.js';
import { idSchema } from '../../utils/validation.js';
import { acquireStockLocks, allocateFefoBatches, getVariantBatchBalances } from '../stock/stock.service.js';

export const issuesRouter = Router();

const createIssueSchema = z
  .object({
    siteId: idSchema,
    prescriberName: z.string().trim().optional(),
    prescriberRegNo: z.string().trim().optional(),
    prescriptionDate: z.coerce.date().optional(),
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

/** POST /api/v1/issues – Issue stock with FEFO & Schedule H pharmacist enforcement (BRD R28-R33, Acceptance #2-#4). */
issuesRouter.post('/', requireAuth, async (req, res) => {
  const user = requireUser(req);
  requireRole(user, [
    RoleNames.ADMIN,
    RoleNames.WAREHOUSE_MANAGER,
    RoleNames.PHARMACIST,
    RoleNames.STORE_MANAGER,
    RoleNames.STORE_STAFF,
  ]);
  const input = createIssueSchema.parse(req.body);
  requireSiteAccess(user, input.siteId);

  const result = await runInTransaction(async (tx) => {
    const [site, variants] = await Promise.all([
      tx.site.findFirst({
        where: { id: input.siteId, companyId: user.companyId, isActive: true },
        select: { id: true },
      }),
      tx.itemVariant.findMany({
        where: { id: { in: input.lines.map((l) => l.itemVariantId) }, companyId: user.companyId, isActive: true },
        select: {
          id: true,
          itemId: true,
          packQuantity: true,
          item: { select: { id: true, name: true, schedule: true } },
        },
      }),
    ]);

    if (!site) {
      throw new NotFoundError('Site');
    }
    const variantMap = new Map(variants.map((v) => [v.id, v]));
    if (variantMap.size !== new Set(input.lines.map((l) => l.itemVariantId)).size) {
      throw new NotFoundError('Item variant');
    }

    const hasScheduleH = variants.some((v) => v.item.schedule !== ScheduleType.NONE);
    if (hasScheduleH) {
      // BRD R31 & Acceptance #2: Only a Pharmacist can issue a Schedule H item
      if (user.role !== RoleNames.PHARMACIST) {
        throw new ForbiddenError('Only a Pharmacist can issue Schedule H items');
      }
      // BRD R32: Prescriber name, registration number, and prescription date are compulsory
      if (!input.prescriberName?.trim() || !input.prescriberRegNo?.trim() || !input.prescriptionDate) {
        throw new BadRequestError(
          'Prescriber name, registration number, and prescription date are required for Schedule H issues',
        );
      }
    }

    await acquireStockLocks(
      tx,
      input.lines.map((l) => ({
        companyId: user.companyId,
        siteId: input.siteId,
        itemVariantId: l.itemVariantId,
      })),
    );

    const now = new Date();
    const allocatedLines: Array<{
      itemId: string;
      itemVariantId: string;
      batchId: string;
      quantity: number;
      fefoOverrideReason?: string;
    }> = [];

    for (const line of input.lines) {
      const variant = variantMap.get(line.itemVariantId)!;
      const balances = await getVariantBatchBalances(tx, user.companyId, input.siteId, line.itemVariantId);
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
          ...(line.fefoOverrideReason ? { fefoOverrideReason: line.fefoOverrideReason } : {}),
        });
      }
    }

    const created = await tx.issue.create({
      data: {
        companyId: user.companyId,
        siteId: input.siteId,
        issuedBy: user.staffId,
        prescriberName: input.prescriberName?.trim() ?? null,
        prescriberRegNo: input.prescriberRegNo?.trim() ?? null,
        prescriptionDate: input.prescriptionDate ?? null,
        lines: {
          create: allocatedLines.map((l): Prisma.IssueLineUncheckedCreateWithoutIssueInput => ({
            itemId: l.itemId,
            itemVariantId: l.itemVariantId,
            batchId: l.batchId,
            quantity: l.quantity.toFixed(3),
            fefoOverrideReason: l.fefoOverrideReason ?? null,
          })),
        },
      },
      include: { lines: true },
    });

    const movements = [];
    for (const l of allocatedLines) {
      movements.push(
        await tx.stockMovement.create({
          data: {
            companyId: user.companyId,
            siteId: input.siteId,
            itemId: l.itemId,
            itemVariantId: l.itemVariantId,
            batchId: l.batchId,
            quantity: l.quantity.toFixed(3),
            movementType: MovementType.ISSUING,
            referenceType: 'ISSUE',
            referenceId: created.id,
            createdBy: user.staffId,
          },
        }),
      );
    }

    return { issue: created, movements };
  });

  publishStockMovements(result.movements);
  sendSuccess(res, result.issue, 201);
});
