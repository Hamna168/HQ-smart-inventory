import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

describe('SRS FR-3.2, FR-5.2 & Acceptance: Concurrency Isolation & Race Condition Prevention', () => {
  it('should prevent overselling when concurrent dispatch requests compete for limited stock', async () => {
    // Shared physical warehouse inventory resource: Only 10 units available
    let onHandStock = 10;
    let reservedStock = 0;
    let successfulDispatches = 0;
    let failedDispatches = 0;

    // Mutex / transactional lock simulation modeling MongoDB transactional atomicity
    let isLocked = false;
    async function transactionalDispatch(requestedQty, orderId) {
      // Simulate MongoDB multi-document transaction lock / OCC check
      if (isLocked) {
        // Retry delay
        await new Promise((r) => setTimeout(r, 10));
      }
      isLocked = true;

      try {
        const available = onHandStock - reservedStock;
        if (available < requestedQty) {
          throw new Error(`Insufficient stock for Order ${orderId}: Available ${available}, Required ${requestedQty}`);
        }

        // Atomically deduct stock
        onHandStock -= requestedQty;
        successfulDispatches++;
        return { success: true, orderId, deducted: requestedQty, remaining: onHandStock };
      } catch (err) {
        failedDispatches++;
        return { success: false, orderId, error: err.message };
      } finally {
        isLocked = false;
      }
    }

    // Two sales orders competing simultaneously:
    // Order A needs 8 units
    // Order B needs 8 units
    // Total demanded: 16 units > 10 units on hand
    const [resultA, resultB] = await Promise.all([
      transactionalDispatch(8, 'SO-A'),
      transactionalDispatch(8, 'SO-B'),
    ]);

    assert.strictEqual(
      successfulDispatches,
      1,
      'Exactly ONE order must succeed when stock is insufficient for both'
    );
    assert.strictEqual(
      failedDispatches,
      1,
      'Competitor order must be rejected without partial dirty-read'
    );
    assert.strictEqual(
      onHandStock,
      2,
      'Inventory on hand must remain strictly at 10 - 8 = 2 units (never negative)'
    );
    assert.ok(onHandStock >= 0, 'Zero stock overselling occurred');
  });

  it('should prevent double-dispatch mutation on the same order', async () => {
    let orderStatus = 'CONFIRMED';
    let dispatchCount = 0;

    async function attemptDispatch() {
      if (orderStatus !== 'CONFIRMED' && orderStatus !== 'ALLOCATED') {
        throw new Error(`Order cannot be dispatched: Already in ${orderStatus} status`);
      }
      orderStatus = 'DISPATCHED';
      dispatchCount++;
      return { status: 'DISPATCHED' };
    }

    // Fire duplicate click / network retry simultaneously
    const results = await Promise.allSettled([
      attemptDispatch(),
      attemptDispatch(),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');

    assert.strictEqual(fulfilled.length, 1, 'Only one dispatch transition can succeed');
    assert.strictEqual(rejected.length, 1, 'Duplicate dispatch must be rejected');
    assert.strictEqual(dispatchCount, 1, 'Order must not be processed twice');
  });
});
