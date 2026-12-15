import { z } from 'zod';

const quantityTextSchema = z
  .string()
  .regex(
    /^(?:0|[1-9]\d{0,8})(?:\.\d{1,3})?$/,
    'Must be a decimal quantity with at most 9 integer and 3 fractional digits',
  )
  .refine((value) => value !== '0' && !/^0\.0{1,3}$/.test(value), 'Quantity must be greater than zero');

/** Decimal(12,3) quantity accepted as a JSON number or decimal string. */
export const receivingQuantitySchema = z
  .union([z.string(), z.number().finite()])
  .transform(String)
  .pipe(quantityTextSchema);

/** Request body for receiving one or more PO lines in a single operation. */
export const receivePurchaseOrderSchema = z
  .object({
    lines: z
      .array(
        z.object({
          purchaseOrderLineId: z.uuid({ message: 'Must be a valid UUID' }),
          quantity: receivingQuantitySchema,
        }),
      )
      .min(1, 'At least one line is required'),
  })
  .superRefine(({ lines }, context) => {
    const seenLineIds = new Set<string>();

    lines.forEach((line, index) => {
      if (seenLineIds.has(line.purchaseOrderLineId)) {
        context.addIssue({
          code: 'custom',
          path: ['lines', index, 'purchaseOrderLineId'],
          message: 'Purchase order line ID must be unique within the request',
        });
      } else {
        seenLineIds.add(line.purchaseOrderLineId);
      }
    });
  });

export type ReceivePurchaseOrderInput = z.infer<typeof receivePurchaseOrderSchema>;
