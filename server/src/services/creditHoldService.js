import Customer from '../models/Customer.js';
import Invoice from '../models/Invoice.js';
import { logAudit } from './auditLogger.js';

/**
 * Evaluates whether customer accounts exceed their credit limit or pass their
 * payment terms / invoice due dates, automatically applying or lifting credit holds.
 *
 * Implements SRS FR-1.3 & FR-5.1:
 * "Accounts exceeding thresholds or passing Net 30/Net X due dates automatically enter credit hold."
 *
 * @param {string|mongoose.Types.ObjectId} organizationId
 * @param {Object} [options]
 * @param {string|mongoose.Types.ObjectId} [options.customerId]
 * @param {mongoose.ClientSession} [options.session]
 * @param {Object} [options.req] Express request for audit logging
 * @returns {Promise<Array>} List of customers evaluated and modified
 */
export async function evaluateCustomerOverdueCreditHolds(organizationId, options = {}) {
  const { customerId, session, req } = options;
  const now = new Date();

  const query = {
    organizationId,
    isActive: true,
  };
  if (customerId) {
    query._id = customerId;
  }

  const customerQuery = Customer.find(query);
  if (session) customerQuery.session(session);
  const customers = await customerQuery.exec();

  const evaluated = [];

  for (const customer of customers) {
    const invoiceQuery = Invoice.find({
      organizationId,
      customerId: customer._id,
      status: { $in: ['UNPAID', 'PARTIAL', 'OVERDUE'] },
    });
    if (session) invoiceQuery.session(session);
    const openInvoices = await invoiceQuery.exec();

    let hasOverdueInvoice = false;
    let mostOverdueInvoice = null;

    for (const inv of openInvoices) {
      if (inv.dueDate && new Date(inv.dueDate) < now) {
        hasOverdueInvoice = true;
        if (!mostOverdueInvoice || new Date(inv.dueDate) < new Date(mostOverdueInvoice.dueDate)) {
          mostOverdueInvoice = inv;
        }
        if (inv.status !== 'OVERDUE') {
          inv.status = 'OVERDUE';
          await inv.save(session ? { session } : {});
        }
      }
    }

    const hasExceededCreditLimit =
      customer.creditLimit > 0 && customer.currentBalance > customer.creditLimit;

    const shouldBeOnHold = hasOverdueInvoice || hasExceededCreditLimit;

    if (shouldBeOnHold && !customer.isOnCreditHold) {
      const reasons = [];
      if (hasOverdueInvoice && mostOverdueInvoice) {
        reasons.push(
          `Overdue invoice ${mostOverdueInvoice.invoiceNumber} due on ${new Date(
            mostOverdueInvoice.dueDate
          ).toLocaleDateString()} (Terms: Net ${customer.paymentTermsDays || 30} days)`
        );
      }
      if (hasExceededCreditLimit) {
        reasons.push(
          `Outstanding balance (Rs. ${customer.currentBalance.toLocaleString()}) exceeds credit limit (Rs. ${customer.creditLimit.toLocaleString()})`
        );
      }

      const holdReason = `Automated Hold: ${reasons.join('; ')}`;
      customer.isOnCreditHold = true;
      customer.creditHoldReason = holdReason;
      await customer.save(session ? { session } : {});

      await logAudit({
        req,
        organizationId,
        userName: req?.user?.name || 'Automated Credit Monitor',
        userEmail: req?.user?.email || 'system@platform',
        action: 'AUTOMATED_CREDIT_HOLD_APPLIED',
        entityType: 'Customer',
        entityId: customer._id,
        summary: `Automated credit hold applied to ${customer.name}: ${holdReason}`,
        changes: {
          before: { isOnCreditHold: false },
          after: { isOnCreditHold: true, creditHoldReason: holdReason },
        },
      });

      evaluated.push({
        customerId: customer._id,
        name: customer.name,
        action: 'HOLD_APPLIED',
        reason: holdReason,
      });
    } else if (!shouldBeOnHold && customer.isOnCreditHold && customer.creditHoldReason?.startsWith('Automated Hold:')) {
      // Automatically release automated credit hold if all invoices are current and within limit
      customer.isOnCreditHold = false;
      customer.creditHoldReason = '';
      await customer.save(session ? { session } : {});

      await logAudit({
        req,
        organizationId,
        userName: req?.user?.name || 'Automated Credit Monitor',
        userEmail: req?.user?.email || 'system@platform',
        action: 'AUTOMATED_CREDIT_HOLD_RELEASED',
        entityType: 'Customer',
        entityId: customer._id,
        summary: `Automated credit hold released for ${customer.name}: All overdue invoices settled and within credit limit`,
        changes: {
          before: { isOnCreditHold: true },
          after: { isOnCreditHold: false },
        },
      });

      evaluated.push({
        customerId: customer._id,
        name: customer.name,
        action: 'HOLD_RELEASED',
        reason: 'Account brought current and within credit limit',
      });
    }
  }

  return evaluated;
}
