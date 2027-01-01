import './helpers/setupEnv.js';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { prisma } from '../src/config/database.js';
import { RoleNames } from '../src/middleware/auth.js';
import { allocateFefoBatches } from '../src/modules/stock/stock.service.js';
import { hashPassword, verifyPassword } from '../src/utils/password.js';
import { request, startServer, type TestServer } from './helpers/testApp.js';

describe('FEFO & password unit checks', () => {
  it('allocates earliest expiry first, tie-breaks on receivedAt, and blocks expired stock', () => {
    const asOf = new Date('2026-12-10T00:00:00Z');
    const allocations = allocateFefoBatches({
      asOfDate: asOf,
      packQuantity: 10,
      requestedQuantity: 25,
      batches: [
        {
          batchId: 'expired',
          batchNumber: 'EXP-1',
          expiryDate: new Date('2026-11-30T00:00:00Z'),
          receivedAt: new Date('2026-01-01T00:00:00Z'),
          costPerPack: 100,
          supplierId: null,
          onHandQuantity: 50,
          reservedForReturn: 0,
          availableQuantity: 50,
        },
        {
          batchId: 'later-exp',
          batchNumber: 'B-LATE',
          expiryDate: new Date('2027-06-30T00:00:00Z'),
          receivedAt: new Date('2026-01-01T00:00:00Z'),
          costPerPack: 100,
          supplierId: null,
          onHandQuantity: 40,
          reservedForReturn: 0,
          availableQuantity: 40,
        },
        {
          batchId: 'early-second',
          batchNumber: 'B-EARLY-2',
          expiryDate: new Date('2027-02-28T00:00:00Z'),
          receivedAt: new Date('2026-02-01T00:00:00Z'),
          costPerPack: 100,
          supplierId: null,
          onHandQuantity: 10,
          reservedForReturn: 0,
          availableQuantity: 10,
        },
        {
          batchId: 'early-first',
          batchNumber: 'B-EARLY-1',
          expiryDate: new Date('2027-02-28T00:00:00Z'),
          receivedAt: new Date('2026-01-15T00:00:00Z'),
          costPerPack: 100,
          supplierId: null,
          onHandQuantity: 10,
          reservedForReturn: 0,
          availableQuantity: 10,
        },
      ],
    });

    assert.deepEqual(
      allocations.map((a) => ({ batchId: a.batchId, quantity: a.quantity })),
      [
        { batchId: 'early-first', quantity: 10 },
        { batchId: 'early-second', quantity: 10 },
        { batchId: 'later-exp', quantity: 5 },
      ],
    );
  });

  it('hashes passwords securely and verifies with scrypt', () => {
    const hash = hashPassword('SecretPass#1');
    assert.ok(!hash.includes('SecretPass#1'));
    assert.equal(verifyPassword('SecretPass#1', hash), true);
    assert.equal(verifyPassword('WrongPass', hash), false);
  });
});

describe('Client-specific BRD acceptance criteria (integration)', () => {
  let server: TestServer;
  const createdCompanyIds: string[] = [];

  before(async () => {
    server = await startServer();
  });

  after(async () => {
    if (createdCompanyIds.length > 0) {
      const filter = { companyId: { in: createdCompanyIds } };
      await prisma.supplierReturnLine.deleteMany({ where: filter });
      await prisma.supplierReturn.deleteMany({ where: filter });
      await prisma.stockCountLine.deleteMany({ where: filter });
      await prisma.stockCount.deleteMany({ where: filter });
      await prisma.issueLine.deleteMany({ where: filter });
      await prisma.issue.deleteMany({ where: filter });
      await prisma.transferLine.deleteMany({ where: filter });
      await prisma.transfer.deleteMany({ where: filter });
      await prisma.purchaseOrderLine.deleteMany({ where: filter });
      await prisma.purchaseOrder.deleteMany({ where: filter });
      await prisma.stockMovement.deleteMany({ where: filter });
      await prisma.batch.deleteMany({ where: filter });
      await prisma.supplier.deleteMany({ where: filter });
      await prisma.itemVariant.deleteMany({ where: filter });
      await prisma.item.deleteMany({ where: filter });
      await prisma.staffSite.deleteMany({ where: filter });
      await prisma.staff.deleteMany({ where: filter });
      await prisma.location.deleteMany({ where: filter });
      await prisma.site.deleteMany({ where: filter });
      await prisma.company.deleteMany({ where: { id: { in: createdCompanyIds } } });
    }
    await server.close();
  });

  async function ensureRole(name: string): Promise<string> {
    const role = await prisma.role.upsert({ where: { name }, update: {}, create: { name } });
    return role.id;
  }

  async function loginAs(email: string, password: string): Promise<string> {
    const res = await request(server.baseUrl, '/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(res.status, 200, res.text);
    return res.body.data.token as string;
  }

  it('enforces inventory flows and reconciles 50 parallel successful stock entries to the movement ledger', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const company = await prisma.company.create({ data: { name: `Greenkettle-BRD-${suffix}` } });
    createdCompanyIds.push(company.id);

    const [wh, store1, store2] = await Promise.all([
      prisma.site.create({ data: { companyId: company.id, code: 'WH', name: 'Satpur WH', type: 'WAREHOUSE' } }),
      prisma.site.create({ data: { companyId: company.id, code: 'S01', name: 'College Road', type: 'PHARMACY' } }),
      prisma.site.create({ data: { companyId: company.id, code: 'S02', name: 'Nashik Road', type: 'PHARMACY' } }),
    ]);

    const [adminRoleId, whMgrRoleId, pharmRoleId, storeMgrRoleId, staffRoleId] = await Promise.all([
      ensureRole(RoleNames.ADMIN),
      ensureRole(RoleNames.WAREHOUSE_MANAGER),
      ensureRole(RoleNames.PHARMACIST),
      ensureRole(RoleNames.STORE_MANAGER),
      ensureRole(RoleNames.STORE_STAFF),
    ]);

    const pw = 'Pass1234!';
    const pwHash = hashPassword(pw);
    const [admin, whMgr, pharmacist, storeMgr, counterStaff, exStaff] = await Promise.all([
      prisma.staff.create({
        data: {
          companyId: company.id,
          roleId: adminRoleId,
          name: 'Meera',
          email: `admin-${suffix}@gk.test`,
          passwordHash: pwHash,
        },
      }),
      prisma.staff.create({
        data: {
          companyId: company.id,
          roleId: whMgrRoleId,
          name: 'Suresh',
          email: `wh-${suffix}@gk.test`,
          passwordHash: pwHash,
        },
      }),
      prisma.staff.create({
        data: {
          companyId: company.id,
          roleId: pharmRoleId,
          name: 'Anita',
          email: `pharm-${suffix}@gk.test`,
          passwordHash: pwHash,
        },
      }),
      prisma.staff.create({
        data: {
          companyId: company.id,
          roleId: storeMgrRoleId,
          name: 'Manager1',
          email: `sm-${suffix}@gk.test`,
          passwordHash: pwHash,
        },
      }),
      prisma.staff.create({
        data: {
          companyId: company.id,
          roleId: staffRoleId,
          name: 'Counter1',
          email: `staff-${suffix}@gk.test`,
          passwordHash: pwHash,
        },
      }),
      prisma.staff.create({
        data: {
          companyId: company.id,
          roleId: staffRoleId,
          name: 'Former',
          email: `ex-${suffix}@gk.test`,
          passwordHash: pwHash,
          isActive: false,
        },
      }),
    ]);

    await prisma.staffSite.createMany({
      data: [
        { companyId: company.id, staffId: whMgr.id, siteId: wh.id },
        { companyId: company.id, staffId: pharmacist.id, siteId: store1.id },
        { companyId: company.id, staffId: storeMgr.id, siteId: store1.id },
        { companyId: company.id, staffId: counterStaff.id, siteId: store1.id },
        { companyId: company.id, staffId: exStaff.id, siteId: store1.id },
      ],
    });

    // R4: Inactive user cannot log in
    const inactiveLogin = await request(server.baseUrl, '/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: exStaff.email, password: pw }),
    });
    assert.equal(inactiveLogin.status, 401);

    const [adminToken, whToken, pharmToken, storeMgrToken, staffToken] = await Promise.all([
      loginAs(admin.email, pw),
      loginAs(whMgr.email, pw),
      loginAs(pharmacist.email, pw),
      loginAs(storeMgr.email, pw),
      loginAs(counterStaff.email, pw),
    ]);

    const supplier = await prisma.supplier.create({
      data: { companyId: company.id, name: 'Balaji Surgicals', nearExpiryDays: 45 },
    });

    const regularItem = await prisma.item.create({
      data: { companyId: company.id, name: 'Paracetamol 500mg', genericName: 'Paracetamol', schedule: 'NONE' },
    });
    const schHItem = await prisma.item.create({
      data: { companyId: company.id, name: 'Amoxicillin 500mg', genericName: 'Amoxicillin', schedule: 'SCHEDULE_H' },
    });

    const regVariant = await prisma.itemVariant.create({
      data: {
        companyId: company.id,
        itemId: regularItem.id,
        itemCode: 'PARA-10',
        barcode: '8901234500017',
        packSize: '10s',
        packQuantity: 10,
      },
    });
    const schHVariant = await prisma.itemVariant.create({
      data: {
        companyId: company.id,
        itemId: schHItem.id,
        itemCode: 'AMOX-10',
        barcode: '8901234500154',
        packSize: '10s',
        packQuantity: 10,
      },
    });

    // R7: Search by barcode
    const searchRes = await request(server.baseUrl, '/api/v1/products?search=8901234500017', {
      headers: { Authorization: `Bearer ${staffToken}` },
    });
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.body.data.length, 1);

    // R14-R17 & Acceptance #5: PO + Receiving + Over-receipt refusal
    const poRes = await request(server.baseUrl, '/api/v1/purchase-orders', {
      method: 'POST',
      headers: { Authorization: `Bearer ${whToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        supplierId: supplier.id,
        siteId: wh.id,
        poNumber: `PO-${suffix}`,
        lines: [
          { itemVariantId: regVariant.id, orderedQuantity: 100 },
          { itemVariantId: schHVariant.id, orderedQuantity: 20 },
        ],
      }),
    });
    assert.equal(poRes.status, 201, poRes.text);
    const poId = poRes.body.data.id as string;
    const poLines = poRes.body.data.lines as Array<{ id: string; itemVariantId: string }>;
    const regPoLine = poLines.find((l) => l.itemVariantId === regVariant.id)!;
    const schHPoLine = poLines.find((l) => l.itemVariantId === schHVariant.id)!;

    // Receive two batches with different expiry dates (part deliveries)
    const expEarly = new Date('2027-01-20T00:00:00Z');
    const expLater = new Date('2027-08-31T00:00:00Z');
    const rcv1 = await request(server.baseUrl, '/api/v1/receipts', {
      method: 'POST',
      headers: { Authorization: `Bearer ${whToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        purchaseOrderId: poId,
        lines: [
          {
            purchaseOrderLineId: regPoLine.id,
            quantity: 40,
            batchNumber: 'BATCH-EARLY',
            expiryDate: expEarly.toISOString(),
            costPerPack: 100,
          },
          {
            purchaseOrderLineId: schHPoLine.id,
            quantity: 20,
            batchNumber: 'BATCH-SCH-H',
            expiryDate: expLater.toISOString(),
            costPerPack: 1200,
          },
        ],
      }),
    });
    assert.equal(rcv1.status, 201, rcv1.text);

    const rcv2 = await request(server.baseUrl, '/api/v1/receipts', {
      method: 'POST',
      headers: { Authorization: `Bearer ${whToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        purchaseOrderId: poId,
        lines: [
          {
            purchaseOrderLineId: regPoLine.id,
            quantity: 60,
            batchNumber: 'BATCH-LATER',
            expiryDate: expLater.toISOString(),
            costPerPack: 100,
          },
        ],
      }),
    });
    assert.equal(rcv2.status, 201, rcv2.text);

    // Acceptance #5: Receipt beyond ordered quantity is refused
    const overRcv = await request(server.baseUrl, '/api/v1/receipts', {
      method: 'POST',
      headers: { Authorization: `Bearer ${whToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        purchaseOrderId: poId,
        lines: [
          {
            purchaseOrderLineId: regPoLine.id,
            quantity: 1,
            batchNumber: 'BATCH-EXTRA',
            expiryDate: expLater.toISOString(),
          },
        ],
      }),
    });
    assert.equal(overRcv.status, 422);
    assert.equal(overRcv.body.error.code, 'OVER_RECEIPT');

    // Acceptance #4 & #6: Transfer picks earliest expiry automatically (FEFO), shows in-transit, cannot be received twice
    const transferRes = await request(server.baseUrl, '/api/v1/transfers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${whToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fromSiteId: wh.id,
        toSiteId: store1.id,
        lines: [
          { itemVariantId: regVariant.id, quantity: 30 },
          { itemVariantId: schHVariant.id, quantity: 10 },
        ],
      }),
    });
    assert.equal(transferRes.status, 201, transferRes.text);
    const transfer = transferRes.body.data;
    const regTransferLine = (transfer.lines as Array<{ id: string; itemVariantId: string; batchId: string }>).find(
      (l) => l.itemVariantId === regVariant.id,
    )!;
    const schHTransferLine = (transfer.lines as Array<{ id: string; itemVariantId: string; batchId: string }>).find(
      (l) => l.itemVariantId === schHVariant.id,
    )!;

    const earlyBatch = await prisma.batch.findFirstOrThrow({
      where: { companyId: company.id, itemVariantId: regVariant.id, batchNumber: 'BATCH-EARLY' },
    });
    assert.equal(regTransferLine.batchId, earlyBatch.id, 'Transfer must take earliest expiry batch automatically');

    // R19: In-transit stock visible on stock endpoint
    const inTransitStock = await request(server.baseUrl, `/api/v1/stock?productId=${regularItem.id}`, {
      headers: { Authorization: `Bearer ${staffToken}` },
    });
    assert.equal(inTransitStock.status, 200);
    assert.equal(inTransitStock.body.data[0].totalInTransit, 30);

    // R2: Staff assigned to store1 cannot dispatch from store2
    const wrongSiteTransfer = await request(server.baseUrl, '/api/v1/transfers', {
      method: 'POST',
      headers: { Authorization: `Bearer ${storeMgrToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fromSiteId: store2.id,
        toSiteId: store1.id,
        lines: [{ itemVariantId: regVariant.id, quantity: 1 }],
      }),
    });
    assert.equal(wrongSiteTransfer.status, 403);

    // Receive transfer at store1
    const receiveTransferRes = await request(server.baseUrl, `/api/v1/transfers/${transfer.id}/receive`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${storeMgrToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lines: [
          { transferLineId: regTransferLine.id, receivedQuantity: 30 },
          { transferLineId: schHTransferLine.id, receivedQuantity: 10 },
        ],
      }),
    });
    assert.equal(receiveTransferRes.status, 200, receiveTransferRes.text);

    // Acceptance #6: Transfer cannot be received twice
    const doubleReceiveRes = await request(server.baseUrl, `/api/v1/transfers/${transfer.id}/receive`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${storeMgrToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lines: [
          { transferLineId: regTransferLine.id, receivedQuantity: 30 },
          { transferLineId: schHTransferLine.id, receivedQuantity: 10 },
        ],
      }),
    });
    assert.equal(doubleReceiveRes.status, 422);
    assert.equal(doubleReceiveRes.body.error.code, 'TRANSFER_ALREADY_RECEIVED');

    // Acceptance #2 (R31-R33): Counter staff cannot issue Schedule H item
    const staffSchH = await request(server.baseUrl, '/api/v1/issues', {
      method: 'POST',
      headers: { Authorization: `Bearer ${staffToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        siteId: store1.id,
        prescriberName: 'Dr. Rao',
        prescriberRegNo: 'MMC-1234',
        prescriptionDate: '2026-12-10',
        lines: [{ itemVariantId: schHVariant.id, quantity: 1 }],
      }),
    });
    assert.equal(staffSchH.status, 403);

    // Pharmacist CAN issue Schedule H item with prescriber details
    const pharmSchH = await request(server.baseUrl, '/api/v1/issues', {
      method: 'POST',
      headers: { Authorization: `Bearer ${pharmToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        siteId: store1.id,
        prescriberName: 'Dr. Rao',
        prescriberRegNo: 'MMC-1234',
        prescriptionDate: '2026-12-10',
        lines: [{ itemVariantId: schHVariant.id, quantity: 2 }],
      }),
    });
    assert.equal(pharmSchH.status, 201, pharmSchH.text);

    // R33: Schedule H register records it
    const registerRes = await request(server.baseUrl, '/api/v1/reports/schedule-h', {
      headers: { Authorization: `Bearer ${pharmToken}` },
    });
    assert.equal(registerRes.status, 200);
    assert.equal(registerRes.body.data.length, 1);
    assert.equal(registerRes.body.data[0].prescriberRegNo, 'MMC-1234');

    // Acceptance #3 (R11, R13): 50 simultaneous entries on one item (30 units in stock at store1, 50 concurrent 1-unit issues)
    const concurrentCalls = Array.from({ length: 50 }, () =>
      request(server.baseUrl, '/api/v1/issues', {
        method: 'POST',
        headers: { Authorization: `Bearer ${staffToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          siteId: store1.id,
          lines: [{ itemVariantId: regVariant.id, quantity: 1 }],
        }),
      }),
    );
    const concurrentResults = await Promise.all(concurrentCalls);
    const acceptedCount = concurrentResults.filter((r) => r.status === 201).length;
    const rejectedCount = concurrentResults.filter((r) => r.status === 422).length;
    assert.equal(acceptedCount, 30, 'Exactly 30 issues should succeed out of 30 available');
    assert.equal(rejectedCount, 20, 'Remaining 20 issues must fail without going negative');

    // Acceptance #9 (§11.6, §11.7): Blind count + Store Manager cannot approve large difference
    const countRes = await request(server.baseUrl, '/api/v1/counts', {
      method: 'POST',
      headers: { Authorization: `Bearer ${staffToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        siteId: store1.id,
        lines: [{ itemVariantId: regVariant.id, batchId: earlyBatch.id, countedQuantity: 10 }],
      }),
    });
    assert.equal(countRes.status, 201, countRes.text);
    // R24: expectedQuantity must not be leaked to counter
    assert.equal(countRes.body.data.lines[0].expectedQuantity, undefined);
    const countId = countRes.body.data.id as string;

    const smApproveRes = await request(server.baseUrl, `/api/v1/counts/${countId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${storeMgrToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'FOUND' }),
    });
    assert.equal(smApproveRes.status, 403);

    const adminApproveRes = await request(server.baseUrl, `/api/v1/counts/${countId}/approve`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'FOUND' }),
    });
    assert.equal(adminApproveRes.status, 200, adminApproveRes.text);

    // Acceptance #8 (R35-R37): Near-expiry report for chosen date (2026-12-15 + 45d = 2027-01-29 includes 2027-01-20 earlyBatch)
    const returnsReportRes = await request(server.baseUrl, '/api/v1/reports/returns?date=2026-12-15', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(returnsReportRes.status, 200, returnsReportRes.text);
    const supplierGroups = returnsReportRes.body.data.suppliers as Array<{
      supplierId: string;
      items: Array<{ batchId: string; quantity: number }>;
    }>;
    assert.equal(supplierGroups.length, 1);
    assert.equal(supplierGroups[0]!.items.length, 2); // earlyBatch at WH (10) and at store1 (10)
    assert.equal(
      supplierGroups[0]!.items.reduce((sum, i) => sum + i.quantity, 0),
      20,
    );

    const movementCountBefore = await prisma.stockMovement.count({
      where: { companyId: company.id, itemId: regularItem.id },
    });
    const parallelStockEntries = await Promise.all(
      Array.from({ length: 50 }, (_, index) =>
        request(server.baseUrl, '/api/v1/movements', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${whToken}`,
            'Content-Type': 'application/json',
            'Idempotency-Key': `parallel-stock-${suffix}-${index}`,
          },
          body: JSON.stringify({
            siteId: wh.id,
            itemVariantId: regVariant.id,
            batchId: earlyBatch.id,
            quantity: 1,
            movementType: 'ADJUSTMENT_IN',
            reason: 'FOUND',
          }),
        }),
      ),
    );
    assert.ok(parallelStockEntries.every((result) => result.status === 201));

    const itemMovements = await prisma.stockMovement.findMany({
      where: { companyId: company.id, itemId: regularItem.id },
      select: { movementType: true, quantity: true },
    });
    assert.equal(
      itemMovements.length - movementCountBefore,
      50,
      'All parallel entries must create one ledger movement',
    );
    const incomingTypes = new Set(['RECEIVING', 'TRANSFER_IN', 'ADJUSTMENT_IN']);
    const ledgerOnHand =
      Math.round(
        itemMovements.reduce((total, movement) => {
          const quantity = Number(movement.quantity);
          return total + (incomingTypes.has(movement.movementType) ? quantity : -quantity);
        }, 0) * 1000,
      ) / 1000;
    const stockAfterParallelEntries = await request(server.baseUrl, `/api/v1/stock?productId=${regularItem.id}`, {
      headers: { Authorization: `Bearer ${staffToken}` },
    });
    assert.equal(stockAfterParallelEntries.status, 200, stockAfterParallelEntries.text);
    assert.equal(stockAfterParallelEntries.body.data[0].totalOnHand, ledgerOnHand);
  });
});
