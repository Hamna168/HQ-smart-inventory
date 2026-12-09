import { Router } from 'express';
import { z } from 'zod';
import mongoose from 'mongoose';
import Account from '../models/Account.js';
import JournalEntry from '../models/JournalEntry.js';
import Supplier from '../models/Supplier.js';
import SupplierPayment from '../models/SupplierPayment.js';
import SupplierReturn from '../models/SupplierReturn.js';
import Inventory from '../models/Inventory.js';
import InventoryLedger from '../models/InventoryLedger.js';
import StockMovement from '../models/StockMovement.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { logAudit } from '../services/auditLogger.js';
import { getDefaultOrganization } from '../services/organizationService.js';
import {
  ensureDefaultAccounts,
  getAccountByCode,
  postJournalEntry,
} from '../services/accountingService.js';

const router = Router();

// GET /api/accounting/summary - Executive Financial Health & General Ledger Overview
router.get('/summary', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    await ensureDefaultAccounts(orgId);

    const accounts = await Account.find({ organizationId: orgId, isActive: true });

    let cashBalance = 0;
    let bankBalance = 0;
    let receivables = 0;
    let inventoryValue = 0;
    let quarantinedValue = 0;
    let payables = 0;
    let salesRevenue = 0;
    let cogs = 0;

    for (const acc of accounts) {
      if (acc.subType === 'CASH') cashBalance += acc.balance;
      else if (acc.subType === 'BANK') bankBalance += acc.balance;
      else if (acc.accountCode === '1200') receivables += acc.balance;
      else if (acc.accountCode === '1300') inventoryValue += acc.balance;
      else if (acc.accountCode === '1350') quarantinedValue += acc.balance;
      else if (acc.accountCode === '2010') payables += acc.balance;
      else if (acc.accountCode === '4010') salesRevenue += acc.balance;
      else if (acc.accountCode === '5010') cogs += acc.balance;
    }

    // Also calculate actual supplier payables sum directly from Supplier models for cross-verification
    const suppliers = await Supplier.find({ organizationId: orgId, isActive: true });
    const totalSupplierPayables = suppliers.reduce((sum, s) => sum + (s.payableBalance || 0), 0);

    // If account 2010 balance is 0 but suppliers have balance, sync display
    const effectivePayable = Math.max(payables, totalSupplierPayables);

    const balances = {
      cashAndBank: cashBalance + bankBalance,
      accountsReceivable: receivables,
      accountsPayable: effectivePayable,
      inventoryAsset: inventoryValue,
      quarantinedAsset: quarantinedValue,
      workingCapital: (cashBalance + bankBalance + receivables) - effectivePayable,
    };

    res.json({
      balances,
      cashBalance,
      bankBalance,
      totalLiquid: cashBalance + bankBalance,
      receivables,
      inventoryValue,
      quarantinedValue,
      payables: effectivePayable,
      totalSupplierPayables,
      salesRevenue,
      cogs,
      grossProfit: Math.max(0, salesRevenue - cogs),
      netLiquidPosition: (cashBalance + bankBalance + receivables) - effectivePayable,
    });
  } catch (e) {
    next(e);
  }
});

// GET /api/accounting/accounts - Get Chart of Accounts & Bank Ledgers
router.get('/accounts', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    await ensureDefaultAccounts(orgId);

    const accounts = await Account.find({ organizationId: orgId, isActive: true }).sort({ accountCode: 1 });
    res.json(accounts);
  } catch (e) {
    next(e);
  }
});

// POST /api/accounting/accounts - Add new Bank or Ledger Account
router.post('/accounts', requireAuth, requireRole('admin', 'accountant'), async (req, res, next) => {
  try {
    const schema = z.object({
      accountCode: z.string().min(3).trim().uppercase(),
      accountName: z.string().min(2).trim(),
      accountType: z.enum(['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE']),
      subType: z.enum(['CASH', 'BANK', 'ACCOUNTS_RECEIVABLE', 'INVENTORY', 'ACCOUNTS_PAYABLE', 'SALES', 'COGS', 'OTHER']),
      initialBalance: z.number().default(0),
      currency: z.string().default('PKR'),
      bankDetails: z.object({
        bankName: z.string().optional().default(''),
        accountNumber: z.string().optional().default(''),
        iban: z.string().optional().default(''),
        branch: z.string().optional().default(''),
      }).optional().default({}),
    });

    const body = schema.parse(req.body);
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;

    const existing = await Account.findOne({ organizationId: orgId, accountCode: body.accountCode });
    if (existing) {
      return res.status(400).json({ message: `Account code "${body.accountCode}" already exists.` });
    }

    const account = await Account.create({
      organizationId: orgId,
      accountCode: body.accountCode,
      accountName: body.accountName,
      accountType: body.accountType,
      subType: body.subType,
      balance: body.initialBalance,
      currency: body.currency,
      bankDetails: body.bankDetails,
      isSystem: false,
    });

    await logAudit({
      req,
      organizationId: orgId,
      action: 'ACCOUNT_CREATED',
      entityType: 'Account',
      entityId: account._id,
      summary: `Created ledger account: ${account.accountCode} - ${account.accountName} (${account.subType})`,
    });

    res.status(201).json(account);
  } catch (e) {
    next(e);
  }
});

// GET /api/accounting/journal-entries - Query Double-Entry General Journal
router.get('/journal-entries', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const { referenceType, page, limit } = req.query;

    const filter = { organizationId: orgId };
    if (referenceType) filter.referenceType = referenceType;

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const skip = (pageNum - 1) * limitNum;

    const total = await JournalEntry.countDocuments(filter);
    const entries = await JournalEntry.find(filter)
      .populate('createdBy', 'name email role')
      .sort({ date: -1, createdAt: -1 })
      .skip(skip)
      .limit(limitNum);

    res.setHeader('X-Total-Count', total);

    if (page) {
      return res.json({
        data: entries,
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(total / limitNum) || 1,
      });
    }

    res.json(entries);
  } catch (e) {
    next(e);
  }
});

// GET /api/accounting/supplier-payables - Real-Time Supplier Accounts Payable Ledger
router.get('/supplier-payables', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const suppliers = await Supplier.find({ organizationId: orgId, isActive: true })
      .sort({ payableBalance: -1, companyName: 1 });

    const totalPayableDebt = suppliers.reduce((s, sup) => s + (sup.payableBalance || 0), 0);
    const totalBilled = suppliers.reduce((s, sup) => s + (sup.totalBilled || 0), 0);
    const totalPaid = suppliers.reduce((s, sup) => s + (sup.totalPaid || 0), 0);
    const totalCredits = suppliers.reduce((s, sup) => s + (sup.totalCreditClaimed || 0), 0);

    res.json({
      suppliers,
      summary: {
        totalPayableDebt,
        totalBilled,
        totalPaid,
        totalCredits,
      },
    });
  } catch (e) {
    next(e);
  }
});

// POST /api/accounting/supplier-payments - Disburse Payment to Supplier from Cash/Bank (Settles Payables)
router.post('/supplier-payments', requireAuth, requireRole('admin', 'accountant', 'manager'), async (req, res, next) => {
  const session = await mongoose.startSession();

  try {
    session.startTransaction();

    const schema = z.object({
      supplierId: z.string().min(1, 'Supplier is required'),
      accountId: z.string().optional(),
      paidFromAccountId: z.string().optional(),
      amount: z.number().positive('Payment amount must be greater than zero'),
      paymentMethod: z.string().optional().default('bank_transfer'),
      paymentDate: z.string().optional(),
      referenceNumber: z.string().optional().default(''),
      notes: z.string().optional().default(''),
    });

    const body = schema.parse(req.body);
    const targetAccountId = body.accountId || body.paidFromAccountId;
    if (!targetAccountId) {
      throw new Error('Payment account (Cash or Bank) is required');
    }

    const normalizedMethod = (body.paymentMethod || 'bank_transfer').toLowerCase().trim();
    const validMethods = ['cash', 'bank_transfer', 'cheque', 'wire'];
    const finalMethod = validMethods.includes(normalizedMethod) ? normalizedMethod : 'bank_transfer';

    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;

    const supplier = await Supplier.findOne({ _id: body.supplierId, organizationId: orgId }).session(session);
    if (!supplier) throw new Error('Supplier not found or unauthorized for this organization');

    const account = await Account.findOne({ _id: targetAccountId, organizationId: orgId }).session(session);
    if (!account) throw new Error('Payment account not found or unauthorized for this organization');

    if (!['CASH', 'BANK'].includes(account.subType)) {
      throw new Error(`Payments can only be disbursed from Cash or Bank accounts (Selected: ${account.subType}).`);
    }

    if (account.balance < body.amount) {
      throw new Error(`Insufficient funds in ${account.accountName}. Available: Rs. ${account.balance.toLocaleString()}, Required: Rs. ${body.amount.toLocaleString()}`);
    }

    // 1. Deduct funds from Cash/Bank Account
    account.balance -= body.amount;
    await account.save({ session });

    // 2. Reduce Supplier Payable Balance & increment totalPaid
    const prevBalance = supplier.payableBalance || 0;
    supplier.payableBalance = Math.max(0, prevBalance - body.amount);
    supplier.totalPaid = (supplier.totalPaid || 0) + body.amount;
    await supplier.save({ session });

    const paymentNumber = `SPAY-${Date.now().toString().slice(-6)}`;

    // 3. Record SupplierPayment document
    const [paymentRecord] = await SupplierPayment.create([{
      organizationId: orgId,
      paymentNumber,
      supplierId: supplier._id,
      supplierName: supplier.companyName,
      accountId: account._id,
      accountName: `${account.accountCode} - ${account.accountName}`,
      amount: body.amount,
      currency: supplier.currency || 'PKR',
      paymentMethod: finalMethod,
      paymentDate: body.paymentDate ? new Date(body.paymentDate) : new Date(),
      referenceNumber: body.referenceNumber,
      notes: body.notes,
      recordedBy: req.user.id,
    }], { session });

    // 4. Post Double-Entry General Journal Entry:
    // Debit Accounts Payable (decreases debt owed to supplier)
    // Credit Cash / Bank Account (decreases cash asset)
    await postJournalEntry({
      organizationId: orgId,
      referenceType: 'SUPPLIER_PAYMENT',
      referenceId: paymentRecord._id,
      referenceNumber: paymentNumber,
      description: `Payment ${paymentNumber} disbursed to ${supplier.companyName} via ${finalMethod.replace('_', ' ').toUpperCase()}`,
      lines: [
        {
          accountCode: '2010', // Accounts Payable - Supplier
          debit: body.amount,
          credit: 0,
          memo: `Settlement of supplier payable to ${supplier.companyName}`,
        },
        {
          accountId: account._id,
          accountCode: account.accountCode,
          accountName: account.accountName,
          debit: 0,
          credit: body.amount,
          memo: `Payment out of ${account.accountName} (${body.referenceNumber || paymentNumber})`,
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
      action: 'SUPPLIER_PAYMENT_DISBURSED',
      entityType: 'SupplierPayment',
      entityId: paymentRecord._id,
      summary: `Supplier Payment ${paymentNumber} for Rs. ${body.amount.toLocaleString()} disbursed to ${supplier.companyName} from ${account.accountName}. Remaining debt: Rs. ${supplier.payableBalance.toLocaleString()}`,
    });

    res.status(201).json({
      payment: paymentRecord,
      supplier,
      account,
      remainingPayable: supplier.payableBalance,
    });
  } catch (e) {
    await session.abortTransaction();
    session.endSession();
    next(e);
  }
});

// GET /api/accounting/supplier-payments - List Supplier Payment History
router.get('/supplier-payments', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const payments = await SupplierPayment.find({ organizationId: orgId })
      .populate('supplierId', 'companyName contactName email phone')
      .populate('accountId', 'accountCode accountName subType')
      .populate('recordedBy', 'name email')
      .sort({ createdAt: -1 })
      .limit(100);

    res.json(payments);
  } catch (e) {
    next(e);
  }
});

export default router;
