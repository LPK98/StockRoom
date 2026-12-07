import './helpers/setupEnv.js';
import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import { prisma } from '../src/config/database.js';
import { isUniqueViolation } from '../src/services/transaction.js';

describe('ItemVariant company-scoped itemCode uniqueness', () => {
  const createdCompanyIds: string[] = [];

  after(async () => {
    if (createdCompanyIds.length > 0) {
      await prisma.itemVariant.deleteMany({ where: { companyId: { in: createdCompanyIds } } });
      await prisma.item.deleteMany({ where: { companyId: { in: createdCompanyIds } } });
      await prisma.company.deleteMany({ where: { id: { in: createdCompanyIds } } });
    }
    await prisma.$disconnect();
  });

  it('rejects duplicate itemCode within the same company but allows it across companies', async () => {
    const suffix = Date.now().toString();
    const greenkettle = await prisma.company.create({ data: { name: `Greenkettle-${suffix}` } });
    const otherCompany = await prisma.company.create({ data: { name: `OtherCo-${suffix}` } });
    createdCompanyIds.push(greenkettle.id, otherCompany.id);

    const itemA = await prisma.item.create({
      data: { companyId: greenkettle.id, name: 'Paracetamol 500mg' },
    });
    const itemB = await prisma.item.create({
      data: { companyId: otherCompany.id, name: 'Paracetamol 500mg' },
    });

    // Allowed: ITEM001 in Greenkettle
    await prisma.itemVariant.create({
      data: {
        companyId: greenkettle.id,
        itemId: itemA.id,
        itemCode: 'ITEM001',
        packSize: '10s',
        packQuantity: 10,
      },
    });

    // Allowed: ITEM001 in Another Company
    await prisma.itemVariant.create({
      data: {
        companyId: otherCompany.id,
        itemId: itemB.id,
        itemCode: 'ITEM001',
        packSize: '10s',
        packQuantity: 10,
      },
    });

    // Not allowed: duplicate ITEM001 in Greenkettle
    await assert.rejects(
      () =>
        prisma.itemVariant.create({
          data: {
            companyId: greenkettle.id,
            itemId: itemA.id,
            itemCode: 'ITEM001',
            packSize: '30s',
            packQuantity: 30,
          },
        }),
      (err: unknown) => isUniqueViolation(err),
    );
  });
});
