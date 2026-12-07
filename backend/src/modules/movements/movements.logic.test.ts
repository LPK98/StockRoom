
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  calculateStockOnHand,
  planFefoIssue,
  type StockMovement,
} from '../src/modules/movements/movements.logic.js';

test('calculates stock received minus stock issued', () => {
  const movements: StockMovement[] = [
    {
      companyId: 'company-1',
      siteId: 'site-1',
      itemId: 'item-1',
      batchNumber: 'B001',
      expiryDate: '2027-12-31',
      movementType: 'RECEIVING',
      quantity: 100,
    },
    {
      companyId: 'company-1',
      siteId: 'site-1',
      itemId: 'item-1',
      batchNumber: 'B001',
      expiryDate: '2027-12-31',
      movementType: 'ISSUING',
      quantity: 30,
    },
  ];

  const result = calculateStockOnHand(movements);

  assert.equal(result.length, 1);
  assert.equal(result[0].quantity, 70);
});

test('keeps stock balances separate for different sites', () => {
  const movements: StockMovement[] = [
    {
      companyId: 'company-1',
      siteId: 'site-1',
      itemId: 'item-1',
      batchNumber: 'B001',
      expiryDate: '2027-12-31',
      movementType: 'RECEIVING',
      quantity: 50,
    },
    {
      companyId: 'company-1',
      siteId: 'site-2',
      itemId: 'item-1',
      batchNumber: 'B001',
      expiryDate: '2027-12-31',
      movementType: 'RECEIVING',
      quantity: 20,
    },
  ];

  const result = calculateStockOnHand(movements);

  assert.equal(result.length, 2);
});

test('rejects zero or negative movement quantities', () => {
  const movements: StockMovement[] = [
    {
      companyId: 'company-1',
      siteId: 'site-1',
      itemId: 'item-1',
      batchNumber: 'B001',
      expiryDate: '2027-12-31',
      movementType: 'RECEIVING',
      quantity: 0,
    },
  ];

  assert.throws(() => calculateStockOnHand(movements));
});

test('allocates stock using earliest expiry first', () => {
  const batches = [
    {
      companyId: 'company-1',
      siteId: 'site-1',
      itemId: 'item-1',
      batchNumber: 'B002',
      expiryDate: '2027-12-31',
      quantity: 50,
    },
    {
      companyId: 'company-1',
      siteId: 'site-1',
      itemId: 'item-1',
      batchNumber: 'B001',
      expiryDate: '2027-06-30',
      quantity: 30,
    },
  ];

  const result = planFefoIssue(
    batches,
    40,
    '2027-01-01',
  );

  assert.equal(result.length, 2);
  assert.equal(result[0].batchNumber, 'B001');
  assert.equal(result[0].quantity, 30);
  assert.equal(result[1].batchNumber, 'B002');
  assert.equal(result[1].quantity, 10);
});

test('does not allocate expired stock', () => {
  const batches = [
    {
      companyId: 'company-1',
      siteId: 'site-1',
      itemId: 'item-1',
      batchNumber: 'B001',
      expiryDate: '2026-01-01',
      quantity: 50,
    },
  ];

  assert.throws(() =>
    planFefoIssue(batches, 10, '2026-12-07'),
  );
});

test('rejects an issue when available stock is insufficient', () => {
  const batches = [
    {
      companyId: 'company-1',
      siteId: 'site-1',
      itemId: 'item-1',
      batchNumber: 'B001',
      expiryDate: '2027-12-31',
      quantity: 5,
    },
  ];

  assert.throws(() =>
    planFefoIssue(batches, 10, '2027-01-01'),
  );
});
