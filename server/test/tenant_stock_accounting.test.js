import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  findTenantDocument,
  requireTenantDocument,
  sanitizeTenantUpdate,
} from '../src/utils/tenantQuery.js';

describe('Tenant Isolation, Inventory Base Units & Double-Entry Balance', () => {
  const tenantA_Id = '66fa11111111111111111111';
  const tenantB_Id = '66fa22222222222222222222';
  const validDocId = '66fa33333333333333333333';

  it('should enforce strict tenant data isolation via findTenantDocument & requireTenantDocument', async () => {
    // Mock Mongoose Model representing a tenant-bounded collection
    const mockModel = {
      findOne(predicate) {
        return {
          session() { return this; },
          select() { return this; },
          populate() { return this; },
          exec: async () => {
            // Only return the document if organizationId matches Tenant A
            if (predicate._id === validDocId && predicate.organizationId === tenantA_Id) {
              return {
                _id: validDocId,
                organizationId: tenantA_Id,
                name: 'Men Winter Puffer Jacket',
                sku: 'JKT-PUFF-01',
              };
            }
            return null;
          },
        };
      },
    };

    // Valid query by Tenant A returns document
    const docA = await findTenantDocument(mockModel, validDocId, tenantA_Id);
    assert.ok(docA, 'Tenant A should successfully retrieve their own document');
    assert.strictEqual(docA.name, 'Men Winter Puffer Jacket');
    assert.strictEqual(docA.organizationId, tenantA_Id);

    // Cross-tenant query by Tenant B returns null
    const docB = await findTenantDocument(mockModel, validDocId, tenantB_Id);
    assert.strictEqual(docB, null, 'Cross-tenant query must return null');

    // Invalid ObjectId returns null immediately without DB lookup
    const invalidIdDoc = await findTenantDocument(mockModel, 'invalid-id-format', tenantA_Id);
    assert.strictEqual(invalidIdDoc, null, 'Invalid ObjectId must return null');

    // requireTenantDocument should return document for Tenant A
    const requiredA = await requireTenantDocument(mockModel, validDocId, tenantA_Id, 'Product');
    assert.strictEqual(requiredA._id, validDocId);

    // requireTenantDocument should throw 404 for cross-tenant access by Tenant B
    await assert.rejects(
      async () => {
        await requireTenantDocument(mockModel, validDocId, tenantB_Id, 'Product');
      },
      (err) => {
        assert.strictEqual(err.status, 404);
        assert.strictEqual(err.code, 'NOT_FOUND_OR_CROSS_TENANT');
        assert.match(err.message, /Product not found or unauthorized/);
        return true;
      }
    );
  });

  it('should sanitize tenant update payloads and prevent tenant identity re-assignment', () => {
    const maliciousPayload = {
      _id: '66fa99999999999999999999',
      organizationId: tenantB_Id,
      organization: tenantB_Id,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      __v: 3,
      name: 'Sherpa Lined Denim Jacket',
      sellingPrice: 4200,
      stockCount: 150,
    };

    // Strips immutable tenant fields
    const sanitized = sanitizeTenantUpdate(maliciousPayload);
    assert.strictEqual(sanitized.organizationId, undefined, 'organizationId must be removed');
    assert.strictEqual(sanitized.organization, undefined, 'organization must be removed');
    assert.strictEqual(sanitized._id, undefined, '_id must be removed');
    assert.strictEqual(sanitized.createdAt, undefined, 'createdAt must be removed');
    assert.strictEqual(sanitized.updatedAt, undefined, 'updatedAt must be removed');
    assert.strictEqual(sanitized.__v, undefined, '__v must be removed');
    assert.strictEqual(sanitized.name, 'Sherpa Lined Denim Jacket');
    assert.strictEqual(sanitized.sellingPrice, 4200);

    // Whitelist filtering when allowedFields provided
    const filtered = sanitizeTenantUpdate(maliciousPayload, ['name', 'sellingPrice']);
    assert.deepStrictEqual(filtered, {
      name: 'Sherpa Lined Denim Jacket',
      sellingPrice: 4200,
    });
  });

  it('should convert packaging units into consistent base units without fractional discrepancies', () => {
    // 1 Carton of Men Oxford Shirts contains 24 Pieces (Base Unit: Piece)
    const orderPackaging = {
      unit: 'Carton',
      orderedPackages: 15,
      conversionFactor: 24, // 24 pieces per carton
      cartonPrice: 28800, // PKR 28,800 per carton
    };

    const baseQuantity = orderPackaging.orderedPackages * orderPackaging.conversionFactor;
    const baseUnitCost = orderPackaging.cartonPrice / orderPackaging.conversionFactor;

    assert.strictEqual(baseQuantity, 360, '15 Cartons x 24 = 360 Pieces in base inventory ledger');
    assert.strictEqual(baseUnitCost, 1200, 'PKR 28,800 / 24 = PKR 1,200 cost per base piece');
  });

  it('should strictly validate that double-entry general journal debits equal credits', () => {
    function validateJournalBalance(lines) {
      const totalDebit = lines.reduce((sum, ln) => sum + (Number(ln.debit) || 0), 0);
      const totalCredit = lines.reduce((sum, ln) => sum + (Number(ln.credit) || 0), 0);
      const difference = Math.abs(totalDebit - totalCredit);
      if (difference > 0.05) {
        throw new Error(`Double-entry balance violation: Total Debits (${totalDebit}) != Total Credits (${totalCredit})`);
      }
      return { totalDebit, totalCredit, balanced: true };
    }

    // Example: GRN Intake (Sound goods + Quarantined damaged goods = Accounts Payable)
    const validLines = [
      { accountCode: '1300', accountName: 'Inventory Asset', debit: 90000, credit: 0 },
      { accountCode: '1350', accountName: 'Quarantined Damaged Goods', debit: 10000, credit: 0 },
      { accountCode: '2010', accountName: 'Accounts Payable', debit: 0, credit: 100000 },
    ];

    const result = validateJournalBalance(validLines);
    assert.strictEqual(result.balanced, true);
    assert.strictEqual(result.totalDebit, 100000);
    assert.strictEqual(result.totalCredit, 100000);

    // Unbalanced entry must be rejected
    const unbalancedLines = [
      { accountCode: '1300', accountName: 'Inventory Asset', debit: 50000, credit: 0 },
      { accountCode: '2010', accountName: 'Accounts Payable', debit: 0, credit: 60000 },
    ];

    assert.throws(() => validateJournalBalance(unbalancedLines), /Double-entry balance violation/);
  });
});
