
import { z } from 'zod';

export const movementTypeSchema = z.enum([
  'RECEIVING',
  'ISSUING',
  'TRANSFER_OUT',
  'TRANSFER_IN',
  'ADJUSTMENT_IN',
  'ADJUSTMENT_OUT',
]);

export const createMovementSchema = z.object({
  movementType: movementTypeSchema,

  itemId: z.string().min(1, 'Item ID is required'),

  siteId: z.string().min(1, 'Site ID is required'),

  quantity: z.number()
    .finite()
    .positive('Quantity must be greater than zero'),

  batchNumber: z.string().trim().min(1, 'Batch number is required'),

  expiryDate: z.iso.date(),

  referenceId: z.string().trim().optional(),
}).strict();

export type CreateMovementInput = z.infer<
  typeof createMovementSchema
>;




  

