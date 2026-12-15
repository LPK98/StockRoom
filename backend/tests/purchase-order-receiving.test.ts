import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { receivePurchaseOrderSchema, receivingQuantitySchema } from '../src/modules/purchase-orders/receiving.validation.js';
import {
  calculateRemainingQuantity,
  isEligiblePurchaseOrderStatus,
  isReceiptWithinRemainingQuantity,
} from '../src/modules/purchase-orders/receiving.js';

describe('purchase order receiving quantity validation', () => {
  it('accepts positive quantities at Decimal(12,3) precision', () => {
    assert.equal(receivingQuantitySchema.parse('0.001'), '0.001');
    assert.equal(receivingQuantitySchema.parse(12.5), '12.5');
    assert.equal(receivingQuantitySchema.parse('999999999.999'), '999999999.999');
  });

  it('rejects zero, negative, over-precision, and out-of-range quantities', () => {
    for (const quantity of ['0', '0.000', '-0.001', '1.0001', '1000000000']) {
      assert.equal(receivingQuantitySchema.safeParse(quantity).success, false, quantity);
    }
  });

  it('validates a non-empty list of line receipt quantities', () => {
    assert.equal(
      receivePurchaseOrderSchema.safeParse({
        lines: [{ purchaseOrderLineId: '00000000-0000-4000-8000-000000000001', quantity: '2.125' }],
      }).success,
      true,
    );
    assert.equal(receivePurchaseOrderSchema.safeParse({ lines: [] }).success, false);
  });

  it('rejects duplicate purchase order line IDs with a clear validation error', () => {
    const result = receivePurchaseOrderSchema.safeParse({
      lines: [
        { purchaseOrderLineId: '00000000-0000-4000-8000-000000000001', quantity: '2.125' },
        { purchaseOrderLineId: '00000000-0000-4000-8000-000000000001', quantity: '1' },
      ],
    });

    assert.equal(result.success, false);
    if (!result.success) {
      assert.equal(
        result.error.issues[0]?.message,
        'Purchase order line ID must be unique within the request',
      );
      assert.deepEqual(result.error.issues[0]?.path, ['lines', 1, 'purchaseOrderLineId']);
    }
  });
});

describe('purchase order receiving quantities', () => {
  it('calculates remaining quantity without floating point rounding', () => {
    assert.equal(calculateRemainingQuantity('10', '3.125'), '6.875');
  });

  it('allows partial receipts and exact completion, but rejects over-receipts', () => {
    assert.equal(isReceiptWithinRemainingQuantity('10.000', '2.500', '1.125'), true);
    assert.equal(isReceiptWithinRemainingQuantity('10.000', '2.500', '7.500'), true);
    assert.equal(isReceiptWithinRemainingQuantity('10.000', '2.500', '7.501'), false);
  });

  it('treats configured receivable statuses as the only eligible statuses', () => {
    const eligible = ['eligible'];
    assert.equal(isEligiblePurchaseOrderStatus('eligible', eligible), true);
    assert.equal(isEligiblePurchaseOrderStatus('ineligible', eligible), false);
  });
});
