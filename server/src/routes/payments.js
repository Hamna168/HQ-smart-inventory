import { Router } from 'express';
import { z } from 'zod';
import mongoose from 'mongoose';
import PaymentRecord from '../models/PaymentRecord.js';
import Invoice from '../models/Invoice.js';
import Customer from '../models/Customer.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { logAudit } from '../services/auditLogger.js';
import { getDefaultOrganization } from '../services/organizationService.js';
import { postJournalEntry } from '../services/accountingService.js';

const router = Router();

const allocationSchema = z.object({
  invoiceId: z.string().min(1, 'Invoice ID is required'),
  amountAllocated: z.number().positive('Allocated amount must be positive'),
});

const createPaymentSchema = z.object({
  customerId: z.string().min(1, 'Customer is required'),
  totalAmount: z.number().positive('Payment total must be positive'),
  paymentMethod: z.enum(['cash', 'card', 'transfer', 'check']).default('transfer'),
  allocations: z.array(allocationSchema).min(1, 'At least one invoice allocation is required'),
  notes: z.string().optional().default(''),
});

// GET /api/payments - List customer payments
router.get('/', requireAuth, requireRole('admin', 'manager', 'accountant'), async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const payments = await PaymentRecord.find({ organizationId: orgId })
      .populate('customerId', 'companyName name email currentBalance creditLimit')
      .populate('recordedBy', 'name email')
      .sort({ createdAt: -1 })
      .limit(100);
    res.json(payments);
  } catch (e) {
    next(e);
  }
});

// POST /api/payments - Allocate lump-sum payment across multiple open invoices (FR-5.6)
router.post('/', requireAuth, requireRole('admin', 'accountant'), async (req, res, next) => {
  const session = await mongoose.startSession();

  try {
    session.startTransaction();

    const body = createPaymentSchema.parse(req.body);
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;

    const totalAllocated = body.allocations.reduce((s, a) => s + a.amountAllocated, 0);
    if (Math.abs(totalAllocated - body.totalAmount) > 0.01) {
      throw new Error(`Allocated total ($${totalAllocated.toFixed(2)}) must exactly match the payment total ($${body.totalAmount.toFixed(2)}).`);
    }

    const customer = await Customer.findOne({
      _id: body.customerId,
      $or: [{ organizationId: orgId }, { organization: orgId }],
    }).session(session);
    if (!customer) throw new Error('Customer not found or unauthorized for this organization');

    const processedAllocations = [];
    let totalSettled = 0;

    for (const alloc of body.allocations) {
      const invoice = await Invoice.findOne({ _id: alloc.invoiceId, organizationId: orgId }).session(session);
      if (!invoice) throw new Error(`Invoice with ID ${alloc.invoiceId} not found or unauthorized for this organization`);

      const remainingBefore = Math.max(0, invoice.amountDue - invoice.amountPaid);
      if (alloc.amountAllocated > remainingBefore + 0.01) {
        throw new Error(`Cannot allocate $${alloc.amountAllocated.toFixed(2)} to invoice ${invoice.invoiceNumber}. Remaining balance is $${remainingBefore.toFixed(2)}.`);
      }

      invoice.amountPaid = Math.min(invoice.amountDue, invoice.amountPaid + alloc.amountAllocated);
      if (invoice.amountPaid >= invoice.amountDue) {
        invoice.status = 'PAID';
      } else {
        invoice.status = 'PARTIAL';
      }
      await invoice.save({ session });

      processedAllocations.push({
        invoiceId: invoice._id,
        invoiceNumber: invoice.invoiceNumber,
        amountAllocated: alloc.amountAllocated,
      });

      totalSettled += alloc.amountAllocated;
    }

    // Reduce customer's outstanding balance
    const prevBalance = customer.currentBalance;
    customer.currentBalance = Math.max(0, (customer.currentBalance || 0) - totalSettled);

    // Automated credit hold release if account is now back within threshold (FR-5.2)
    let holdCleared = false;
    if (customer.isOnCreditHold && customer.currentBalance <= customer.creditLimit) {
      customer.isOnCreditHold = false;
      customer.creditHoldReason = '';
      holdCleared = true;
    }
    await customer.save({ session });

    const paymentNumber = `PAY-${Date.now().toString().slice(-6)}`;
    const [payment] = await PaymentRecord.create([{
      organizationId: orgId,
      customerId: customer._id,
      customerName: customer.companyName || customer.name,
      paymentNumber,
      totalAmount: body.totalAmount,
      paymentMethod: body.paymentMethod,
      allocations: processedAllocations,
      notes: body.notes,
      recordedBy: req.user.id,
    }], { session });

    // Post Double-Entry General Journal Entry for Customer Payment Received
    const cashOrBankCode = body.paymentMethod === 'cash' ? '1010' : '1020'; // Cash on Hand or Meezan Bank
    await postJournalEntry({
      organizationId: orgId,
      referenceType: 'CUSTOMER_PAYMENT',
      referenceId: payment._id,
      referenceNumber: paymentNumber,
      description: `Customer payment ${paymentNumber} received from ${customer.companyName || customer.name} via ${body.paymentMethod}`,
      lines: [
        {
          accountCode: cashOrBankCode,
          debit: body.totalAmount,
          credit: 0,
          memo: `Payment received into ${cashOrBankCode === '1010' ? 'Cash on Hand' : 'Meezan Bank'}`,
        },
        {
          accountCode: '1200', // Accounts Receivable (Trade Debtors)
          debit: 0,
          credit: body.totalAmount,
          memo: `Credit settlement on invoices for ${customer.companyName || customer.name}`,
        },
      ],
      createdBy: req.user.id,
      session,
    });

    await session.commitTransaction();
    session.endSession();

    await logAudit({
      req,
      organizationId: orgId,
      action: 'PAYMENT_ALLOCATED',
      entityType: 'PaymentRecord',
      entityId: payment._id,
      summary: `Payment ${paymentNumber} of $${body.totalAmount.toFixed(2)} allocated across ${processedAllocations.length} invoices for ${customer.companyName || customer.name} by ${req.user.name}.${holdCleared ? ' Credit hold automatically cleared.' : ''}`,
      changes: {
        previousBalance: prevBalance,
        newBalance: customer.currentBalance,
        holdCleared,
      },
    });

    const populatedPayment = await PaymentRecord.findById(payment._id)
      .populate('customerId')
      .populate('recordedBy', 'name email');

    res.status(201).json(populatedPayment);
  } catch (e) {
    await session.abortTransaction();
    session.endSession();
    next(e);
  }
});

export default router;
