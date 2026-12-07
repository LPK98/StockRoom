
import { z } from 'zod';

export const movementTypeSchema = z.enum([
  'RECEIPT',
  'ISSUE',
  'TRANSFER',
  'ADJUSTMENT',
]);

export const createMovementSchema = z.object({
  movementType: movementTypeSchema,

  itemId: z.string().min(1, 'Item ID is required'),

  quantity: z.number()
    .finite()
    .positive('Quantity must be greater than zero'),

  batchNumber: z.string().trim().min(1).optional(),

  expiryDate: z.iso.date().optional(),

  sourceLocationId: z.string().min(1).optional(),

  destinationLocationId: z.string().min(1).optional(),

  reference: z.string().trim().max(100).optional(),

  notes: z.string().trim().max(500).optional(),
}).strict();

export type CreateMovementInput = z.infer<
  typeof createMovementSchema
>;
