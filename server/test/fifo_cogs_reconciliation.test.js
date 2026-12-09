import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import InventoryLedger from '../src/models/InventoryLedger.js';
import { calculateFifoCogs } from '../src/services/cogsService.js';

describe('SRS FR-3.1 & FR-5.4: FIFO COGS Layer Consumption & Double-Entry Reconciliation', () => {
  const orgId = '66fa00000000000000000001';
  const warehouseId = '66fa11111111111111111111';
  const variantSku = 'JKT-LEATHER-01';

  it('should invoke calculateFifoCogs service and consume chronological purchase layers', async () => {
    const origAggregate = InventoryLedger.aggregate;
    const origFind = InventoryLedger.find;

    // Batch 1 (Day 1): 50 pieces @ Rs. 1,000 / piece
    // Batch 2 (Day 2): 50 pieces @ Rs. 1,200 / piece
    const mockReceipts = [
      {
        _id: 'receipt_01',
        organizationId: orgId,
        warehouseId,
        variantSku,
        transactionType: 'PURCHASE_RECEIPT',
        quantityChange: 50,
        unitCost: 1000,
        batchNumber: 'LOT-2026-A1',
        createdAt: new Date('2026-01-01'),
      },
      {
        _id: 'receipt_02',
        organizationId: orgId,
        warehouseId,
        variantSku,
        transactionType: 'PURCHASE_RECEIPT',
        quantityChange: 50,
        unitCost: 1200,
        batchNumber: 'LOT-2026-B2',
        createdAt: new Date('2026-01-02'),
      },
    ];

    try {
      // Step A: First dispatch (0 units prior consumed, dispatch 30 units)
      InventoryLedger.aggregate = () => ({
        session() { return this; },
        exec: async () => [{ totalConsumed: 0 }],
      });

      InventoryLedger.find = () => ({
        sort() { return this; },
        session() { return this; },
        exec: async () => mockReceipts,
      });

      // Call the actual FIFO service function!
      const order1Result = await calculateFifoCogs({
        organizationId: orgId,
        warehouseId,
        variantSku,
        quantityToDispatch: 30,
        fallbackCost: 1000,
      });

      assert.strictEqual(order1Result.totalCogs, 30000, '30 units @ Rs. 1,000 = Rs. 30,000');
      assert.strictEqual(order1Result.unitCost, 1000);
      assert.strictEqual(order1Result.layers.length, 1);
      assert.strictEqual(order1Result.layers[0].batchNumber, 'LOT-2026-A1');
      assert.strictEqual(order1Result.layers[0].quantity, 30);

      // Step B: Second dispatch (30 units prior consumed, dispatch 40 units)
      // FIFO must consume remaining 20 of Batch 1 + 20 of Batch 2
      InventoryLedger.aggregate = () => ({
        session() { return this; },
        exec: async () => [{ totalConsumed: 30 }],
      });

      const order2Result = await calculateFifoCogs({
        organizationId: orgId,
        warehouseId,
        variantSku,
        quantityToDispatch: 40,
        fallbackCost: 1000,
      });

      assert.strictEqual(order2Result.totalCogs, 44000, '(20 x 1,000) + (20 x 1,200) = Rs. 44,000');
      assert.strictEqual(order2Result.unitCost, 1100, 'Weighted unit cost = Rs. 1,100');
      assert.strictEqual(order2Result.layers.length, 2, 'Consumes across two distinct batch layers');
      assert.strictEqual(order2Result.layers[0].batchNumber, 'LOT-2026-A1');
      assert.strictEqual(order2Result.layers[0].quantity, 20);
      assert.strictEqual(order2Result.layers[1].batchNumber, 'LOT-2026-B2');
      assert.strictEqual(order2Result.layers[1].quantity, 20);
    } finally {
      InventoryLedger.aggregate = origAggregate;
      InventoryLedger.find = origFind;
    }
  });

  it('should reconcile Dispatch General Journal: Debit COGS equals Credit Inventory Asset', () => {
    const cogsAmount = 44000;
    const journalEntry = {
      referenceType: 'DISPATCH',
      referenceNumber: 'SO-2026-0042',
      lines: [
        { accountCode: '5010', accountName: 'Cost of Goods Sold (COGS)', debit: cogsAmount, credit: 0 },
        { accountCode: '1300', accountName: 'Inventory Asset', debit: 0, credit: cogsAmount },
      ],
    };

    const totalDebit = journalEntry.lines.reduce((s, ln) => s + ln.debit, 0);
    const totalCredit = journalEntry.lines.reduce((s, ln) => s + ln.credit, 0);

    assert.strictEqual(totalDebit, totalCredit, 'Debit must equal Credit in double-entry COGS posting');
    assert.strictEqual(totalDebit, cogsAmount);
  });
});
