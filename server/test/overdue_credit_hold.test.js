import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import Customer from '../src/models/Customer.js';
import Invoice from '../src/models/Invoice.js';
import { evaluateCustomerOverdueCreditHolds } from '../src/services/creditHoldService.js';

describe('SRS FR-1.3 & FR-5.1: Automated Overdue Invoice & Credit Hold Engine', () => {
  const orgId = '66fa00000000000000000001';
  const customerId = '66fa11112222333344445555';

  it('should invoke evaluateCustomerOverdueCreditHolds and apply credit hold for past-due invoices', async () => {
    const origCustFind = Customer.find;
    const origInvFind = Invoice.find;

    const mockCustomer = {
      _id: customerId,
      organizationId: orgId,
      name: 'Lahore Cloth Merchants',
      creditLimit: 500000,
      currentBalance: 120000,
      paymentTermsDays: 30,
      isOnCreditHold: false,
      creditHoldReason: '',
      save: async function () { return this; },
    };

    const pastDueDate = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    const mockOverdueInvoice = {
      _id: 'inv_overdue_01',
      organizationId: orgId,
      customerId,
      invoiceNumber: 'INV-2026-0091',
      amountDue: 120000,
      amountPaid: 0,
      status: 'UNPAID',
      dueDate: pastDueDate,
      save: async function () { return this; },
    };

    try {
      Customer.find = () => ({
        session() { return this; },
        exec: async () => [mockCustomer],
      });

      Invoice.find = () => ({
        session() { return this; },
        exec: async () => [mockOverdueInvoice],
      });

      // Call the actual service function directly!
      const results = await evaluateCustomerOverdueCreditHolds(orgId, { customerId });

      assert.strictEqual(results.length, 1);
      assert.strictEqual(results[0].action, 'HOLD_APPLIED');
      assert.strictEqual(mockCustomer.isOnCreditHold, true);
      assert.match(mockCustomer.creditHoldReason, /Overdue invoice INV-2026-0091/);
      assert.strictEqual(mockOverdueInvoice.status, 'OVERDUE');
    } finally {
      Customer.find = origCustFind;
      Invoice.find = origInvFind;
    }
  });

  it('should invoke evaluateCustomerOverdueCreditHolds and apply credit hold when balance exceeds limit', async () => {
    const origCustFind = Customer.find;
    const origInvFind = Invoice.find;

    const mockCustomer = {
      _id: customerId,
      organizationId: orgId,
      name: 'Faisalabad Garments Corp',
      creditLimit: 200000,
      currentBalance: 250000, // Exceeds limit by 50,000
      paymentTermsDays: 30,
      isOnCreditHold: false,
      creditHoldReason: '',
      save: async function () { return this; },
    };

    try {
      Customer.find = () => ({
        session() { return this; },
        exec: async () => [mockCustomer],
      });

      Invoice.find = () => ({
        session() { return this; },
        exec: async () => [], // No overdue invoices, just over credit limit
      });

      const results = await evaluateCustomerOverdueCreditHolds(orgId, { customerId });

      assert.strictEqual(results.length, 1);
      assert.strictEqual(results[0].action, 'HOLD_APPLIED');
      assert.strictEqual(mockCustomer.isOnCreditHold, true);
      assert.match(mockCustomer.creditHoldReason, /exceeds credit limit/);
    } finally {
      Customer.find = origCustFind;
      Invoice.find = origInvFind;
    }
  });

  it('should automatically release automated hold when customer balance and invoices are brought current', async () => {
    const origCustFind = Customer.find;
    const origInvFind = Invoice.find;

    const mockCustomer = {
      _id: customerId,
      organizationId: orgId,
      name: 'Karachi Wholesale Emporium',
      creditLimit: 500000,
      currentBalance: 50000,
      paymentTermsDays: 30,
      isOnCreditHold: true,
      creditHoldReason: 'Automated Hold: Past due invoice',
      save: async function () { return this; },
    };

    // Current invoice (due 15 days in future)
    const futureDueDate = new Date(Date.now() + 15 * 24 * 60 * 60 * 1000);
    const mockCurrentInvoice = {
      _id: 'inv_current_01',
      organizationId: orgId,
      customerId,
      invoiceNumber: 'INV-2026-0099',
      amountDue: 50000,
      amountPaid: 0,
      status: 'UNPAID',
      dueDate: futureDueDate,
      save: async function () { return this; },
    };

    try {
      Customer.find = () => ({
        session() { return this; },
        exec: async () => [mockCustomer],
      });

      Invoice.find = () => ({
        session() { return this; },
        exec: async () => [mockCurrentInvoice],
      });

      const results = await evaluateCustomerOverdueCreditHolds(orgId, { customerId });

      assert.strictEqual(results.length, 1);
      assert.strictEqual(results[0].action, 'HOLD_RELEASED');
      assert.strictEqual(mockCustomer.isOnCreditHold, false);
      assert.strictEqual(mockCustomer.creditHoldReason, '');
    } finally {
      Customer.find = origCustFind;
      Invoice.find = origInvFind;
    }
  });
});
