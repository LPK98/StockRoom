import './helpers/setupEnv.js';
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { prisma } from '../src/config/database.js';
import { hashPassword } from '../src/utils/password.js';
import { request, startServer, type TestServer } from './helpers/testApp.js';

let server: TestServer;
const createdCompanyIds: string[] = [];
const createdRoleIds: string[] = [];

async function cleanupCompanies(): Promise<void> {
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
  if (createdRoleIds.length > 0) {
    await prisma.role.deleteMany({ where: { id: { in: createdRoleIds } } });
  }
}

before(async () => {
  server = await startServer();
});

after(async () => {
  await cleanupCompanies();
  await server.close();
});

describe('Multi-company stock isolation (BRD R3, Annexure A.2, Acceptance #1)', () => {
  it('logs in as Company A and proves Company B stock and products are inaccessible', async () => {
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const role = await prisma.role.create({ data: { name: `PHARMACIST_ISO_${suffix}` } });
    createdRoleIds.push(role.id);

    const companyA = await prisma.company.create({ data: { name: `Greenkettle-${suffix}` } });
    const companyB = await prisma.company.create({ data: { name: `OtherPharmacy-${suffix}` } });
    createdCompanyIds.push(companyA.id, companyB.id);

    const [siteA, siteB] = await Promise.all([
      prisma.site.create({ data: { companyId: companyA.id, code: 'S01', name: 'College Road', type: 'PHARMACY' } }),
      prisma.site.create({ data: { companyId: companyB.id, code: 'S01', name: 'Competitor Store', type: 'PHARMACY' } }),
    ]);

    const password = 'StrongPassword123!';
    const [staffA, staffB] = await Promise.all([
      prisma.staff.create({
        data: {
          companyId: companyA.id,
          roleId: role.id,
          name: 'Anita Deshpande',
          email: `anita-${suffix}@greenkettle.test`,
          passwordHash: hashPassword(password),
        },
      }),
      prisma.staff.create({
        data: {
          companyId: companyB.id,
          roleId: role.id,
          name: 'Other Pharmacist',
          email: `other-${suffix}@other.test`,
          passwordHash: hashPassword(password),
        },
      }),
    ]);

    await Promise.all([
      prisma.staffSite.create({ data: { companyId: companyA.id, staffId: staffA.id, siteId: siteA.id } }),
      prisma.staffSite.create({ data: { companyId: companyB.id, staffId: staffB.id, siteId: siteB.id } }),
    ]);

    const itemA = await prisma.item.create({
      data: { companyId: companyA.id, name: `AlphaMed-${suffix}`, genericName: 'Paracetamol' },
    });
    const itemB = await prisma.item.create({
      data: { companyId: companyB.id, name: `SecretBetaMed-${suffix}`, genericName: 'Ibuprofen' },
    });

    const variantA = await prisma.itemVariant.create({
      data: { companyId: companyA.id, itemId: itemA.id, itemCode: 'ITEM001', packSize: '10s', packQuantity: 10 },
    });
    const variantB = await prisma.itemVariant.create({
      data: { companyId: companyB.id, itemId: itemB.id, itemCode: 'ITEM001', packSize: '10s', packQuantity: 10 },
    });

    const nearExpiry = new Date(Date.now() + 15 * 24 * 60 * 60 * 1000);
    const [batchA, batchB] = await Promise.all([
      prisma.batch.create({
        data: { companyId: companyA.id, itemVariantId: variantA.id, batchNumber: 'BA-1', expiryDate: nearExpiry },
      }),
      prisma.batch.create({
        data: { companyId: companyB.id, itemVariantId: variantB.id, batchNumber: 'BB-1', expiryDate: nearExpiry },
      }),
    ]);

    await Promise.all([
      prisma.stockMovement.create({
        data: {
          companyId: companyA.id,
          siteId: siteA.id,
          itemId: itemA.id,
          itemVariantId: variantA.id,
          batchId: batchA.id,
          quantity: '100.000',
          movementType: 'RECEIVING',
          createdBy: staffA.id,
        },
      }),
      prisma.stockMovement.create({
        data: {
          companyId: companyB.id,
          siteId: siteB.id,
          itemId: itemB.id,
          itemVariantId: variantB.id,
          batchId: batchB.id,
          quantity: '250.000',
          movementType: 'RECEIVING',
          createdBy: staffB.id,
        },
      }),
    ]);

    // Unauthenticated call must fail with 401
    const unauthRes = await request(server.baseUrl, '/api/v1/stock');
    assert.equal(unauthRes.status, 401);

    // Log in as Company A user
    const loginRes = await request(server.baseUrl, '/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: staffA.email, password }),
    });
    assert.equal(loginRes.status, 200, loginRes.text);
    const tokenA = loginRes.body.data.token as string;
    assert.equal(loginRes.body.data.user.companyId, companyA.id);

    const authHeaders = { Authorization: `Bearer ${tokenA}` };

    // 1. Listing stock returns only Company A's item; Company B's item is missing
    const stockListRes = await request(server.baseUrl, '/api/v1/stock', { headers: authHeaders });
    assert.equal(stockListRes.status, 200, stockListRes.text);
    const returnedIds = (stockListRes.body.data as Array<{ id: string }>).map((item) => item.id);
    assert.ok(returnedIds.includes(itemA.id), 'Company A item should be visible');
    assert.ok(!returnedIds.includes(itemB.id), 'Company B item must be missing');

    // 2. Requesting Company B's productId directly returns 404 "not found" (Annexure A.2)
    const stockByIdRes = await request(server.baseUrl, `/api/v1/stock?productId=${itemB.id}`, {
      headers: authHeaders,
    });
    assert.equal(stockByIdRes.status, 404);
    assert.equal(stockByIdRes.body.error.code, 'NOT_FOUND');

    // 3. Searching products for Company B's item name returns empty
    const searchRes = await request(server.baseUrl, `/api/v1/products?search=${encodeURIComponent(itemB.name)}`, {
      headers: authHeaders,
    });
    assert.equal(searchRes.status, 200);
    assert.deepEqual(searchRes.body.data, []);

    // 4. Returns report does not leak Company B's near-expiry batch
    const returnsRes = await request(server.baseUrl, '/api/v1/reports/returns', { headers: authHeaders });
    assert.equal(returnsRes.status, 200);
    const allReportItemIds = (returnsRes.body.data.suppliers as Array<{ items: Array<{ itemId: string }> }>).flatMap(
      (s) => s.items.map((i) => i.itemId),
    );
    assert.ok(!allReportItemIds.includes(itemB.id));
  });
});
