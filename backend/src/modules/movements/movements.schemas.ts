
import { z } from 'zod';

export const movementTypeSchema = z.enum([
  'RECEIVING',
  'ISSUING',
  'TRANSFER_OUT',
  'TRANSFER_IN',
  'ADJUSTMENT_IN',
  'ADJUSTMENT_OUT',
]);

export const adjustmentReasonSchema = z.enum([
  'DAMAGED',
  'EXPIRED',
  'MISCOUNT',
  'FOUND',
  'SAMPLE',
  'OTHER',
]);

export const createMovementSchema = z.object({
  movementType: movementTypeSchema,

  itemId: z.string().uuid('Invalid item ID'),
  itemVariantId: z.string().uuid('Invalid item variant ID'),
  siteId: z.string().uuid('Invalid site ID'),

  locationId: z.string().uuid().nullable().optional(),
  batchId: z.string().uuid().nullable().optional(),

  quantity: z.number()
    .finite()
    .positive('Quantity must be greater than zero'),

  reason: adjustmentReasonSchema.nullable().optional(),
  reasonNotes: z.string().trim().nullable().optional(),

  referenceType: z.string().trim().nullable().optional(),
  referenceId: z.string().trim().nullable().optional(),

  idempotencyKey: z.string().trim().min(1).nullable().optional(),
}).strict().superRefine((data, ctx) => {
  const isAdjustment =
    data.movementType === 'ADJUSTMENT_IN' ||
    data.movementType === 'ADJUSTMENT_OUT';

  if (isAdjustment && !data.reason) {
    ctx.addIssue({
      code: 'custom',
      path: ['reason'],
      message: 'An adjustment reason is required.',
    });
  }
});
