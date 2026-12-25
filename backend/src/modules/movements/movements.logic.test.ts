
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  calculateStockOnHand,
  planFefoIssue,
  type StockMovement,
} from '../src/modules/movements/movements.logic.js';

const baseMovement: StockMovement = {
  companyId: 'company-1',
  siteId: 'site-1',
  itemId: 'item-1',
  itemVariantId: 'variant-1',
  batchId: 'batch-1',
  expiryDate: '2027-12-31',
  movementType: 'RECEIVING',
  quantity: 100,
};

test('calculates stock received minus stock issued', () => {
  const movements: StockMovement[] = [
    baseMovement,
    { ...baseMovement, movementType: 'ISSUING', quantity: 30 },
  ];

  const result = calculateStockOnHand(movements);

  assert.equal(result.length, 1);
  assert.equal(result[0].quantity, 70);
});

test('keeps stock balances separate for different sites', () => {
  const movements: StockMovement[] = [
    baseMovement,
    { ...baseMovement, siteId: 'site-2', quantity: 20 },
  ];

  const result = calculateStockOnHand(movements);

  assert.equal(result.length, 2);
});

test('keeps stock balances separate for different companies', () => {
  const movements: StockMovement[] = [
    baseMovement,
    { ...baseMovement, companyId: 'company-2', quantity: 20 },
  ];

  const result = calculateStockOnHand(movements);

  assert.equal(result.length, 2);
});

test('keeps stock balances separate for different batches', () => {
  const movements: StockMovement[] = [
    baseMovement,
    { ...baseMovement, batchId: 'batch-2', quantity: 20 },
  ];

  const result = calculateStockOnHand(movements);

  assert.equal(result.length, 2);
});

test('rejects zero or negative movement quantities', () => {
  const movements: StockMovement[] = [
    { ...baseMovement, quantity: 0 },
  ];

  assert.throws(() => calculateStockOnHand(movements));
});

test('allocates stock using earliest expiry first', () => {
  const batches = [
    {
      ...baseMovement,
      batchId: 'batch-2',
      expiryDate: '2027-12-31',
      quantity: 50,
    },
    {
      ...baseMovement,
      batchId: 'batch-1',
      expiryDate: '2027-06-30',
      quantity: 30,
    },
  ];

  const result = planFefoIssue(batches, 40, '2027-01-01');

  assert.equal(result.length, 2);
  assert.equal(result[0].batchId, 'batch-1');
  assert.equal(result[0].quantity, 30);
  assert.equal(result[1].batchId, 'batch-2');
  assert.equal(result[1].quantity, 10);
});

test('does not allocate expired stock', () => {
  const batches = [
    {
      ...baseMovement,
      expiryDate: '2026-01-01',
      quantity: 50,
    },
  ];

  assert.throws(() =>
    planFefoIssue(batches, 10, '2026-12-25'),
  );
});

test('does not allocate stock with an unknown expiry date', () => {
  const batches = [
    {
      ...baseMovement,
      expiryDate: null,
      quantity: 50,
    },
  ];

  assert.throws(() =>
    planFefoIssue(batches, 10, '2026-12-25'),
  );
});

test('rejects an issue when available stock is insufficient', () => {
  const batches = [
    {
      ...baseMovement,
      quantity: 5,
    },
  ];

  assert.throws(() =>
    planFefoIssue(batches, 10, '2027-01-01'),
  );
});

test('rejects zero or negative requested quantities', () => {
  assert.throws(() =>
    planFefoIssue([], 0, '2027-01-01'),
  );
});

