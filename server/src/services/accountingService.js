import Account from '../models/Account.js';
import JournalEntry from '../models/JournalEntry.js';

const DEFAULT_CHART_OF_ACCOUNTS = [
  {
    accountCode: '1010',
    accountName: 'Cash on Hand',
    accountType: 'ASSET',
    subType: 'CASH',
    balance: 250000,
    isSystem: true,
  },
  {
    accountCode: '1020',
    accountName: 'Meezan Bank (Main Business A/C)',
    accountType: 'ASSET',
    subType: 'BANK',
    balance: 1850000,
    bankDetails: {
      bankName: 'Meezan Bank Ltd',
      accountNumber: '0102-0105847291',
      iban: 'PK45MEZN0001020105847291',
      branch: 'Shah Alam Market Branch, Lahore',
    },
    isSystem: true,
  },
  {
    accountCode: '1030',
    accountName: 'Habib Bank Limited (HBL Corporate A/C)',
    accountType: 'ASSET',
    subType: 'BANK',
    balance: 920000,
    bankDetails: {
      bankName: 'Habib Bank Limited (HBL)',
      accountNumber: '0042-7901234503',
      iban: 'PK89HABB0000427901234503',
      branch: 'Circular Road Branch, Lahore',
    },
    isSystem: true,
  },
  {
    accountCode: '1200',
    accountName: 'Accounts Receivable (Trade Debtors)',
    accountType: 'ASSET',
    subType: 'ACCOUNTS_RECEIVABLE',
    balance: 640000,
    isSystem: true,
  },
  {
    accountCode: '1300',
    accountName: 'Inventory Asset (Finished Goods)',
    accountType: 'ASSET',
    subType: 'INVENTORY',
    balance: 0,
    isSystem: true,
  },
  {
    accountCode: '1350',
    accountName: 'Quarantined Goods & Vendor Claims in Transit',
    accountType: 'ASSET',
    subType: 'INVENTORY',
    balance: 0,
    isSystem: true,
  },
  {
    accountCode: '2010',
    accountName: 'Accounts Payable (Trade Creditors - Suppliers)',
    accountType: 'LIABILITY',
    subType: 'ACCOUNTS_PAYABLE',
    balance: 0,
    isSystem: true,
  },
  {
    accountCode: '4010',
    accountName: 'Sales Revenue',
    accountType: 'REVENUE',
    subType: 'SALES',
    balance: 0,
    isSystem: true,
  },
  {
    accountCode: '5010',
    accountName: 'Cost of Goods Sold (COGS)',
    accountType: 'EXPENSE',
    subType: 'COGS',
    balance: 0,
    isSystem: true,
  },
  {
    accountCode: '5020',
    accountName: 'Purchase Returns & Allowances',
    accountType: 'EXPENSE',
    subType: 'OTHER',
    balance: 0,
    isSystem: true,
  },
];

/**
 * Ensures that the standard Chart of Accounts exists for the organization.
 */
export async function ensureDefaultAccounts(organizationId, session = null) {
  for (const def of DEFAULT_CHART_OF_ACCOUNTS) {
    const query = Account.findOne({ organizationId, accountCode: def.accountCode });
    if (session) query.session(session);
    let acc = await query;

    if (!acc) {
      const doc = new Account({
        organizationId,
        ...def,
      });
      if (session) {
        await doc.save({ session });
      } else {
        await doc.save();
      }
    }
  }
}

/**
 * Resolves an account by its standard code.
 */
export async function getAccountByCode(organizationId, accountCode, session = null) {
  await ensureDefaultAccounts(organizationId, session);
  const query = Account.findOne({ organizationId, accountCode });
  if (session) query.session(session);
  return await query;
}

/**
 * Posts an immutable, balanced Double-Entry Journal Entry and updates account balances atomically.
 *
 * Accounting Equation:
 * For ASSET & EXPENSE: Balance = Balance + (Debit - Credit)
 * For LIABILITY, EQUITY & REVENUE: Balance = Balance + (Credit - Debit)
 */
export async function postJournalEntry({
  organizationId,
  referenceType,
  referenceId = null,
  referenceNumber = '',
  description,
  lines,
  createdBy,
  date = new Date(),
  session = null,
}) {
  if (!lines || lines.length < 2) {
    throw new Error('A journal entry must contain at least two balancing lines (Debit and Credit).');
  }

  // Calculate and verify balanced debit and credit totals
  let totalDebit = 0;
  let totalCredit = 0;
  const processedLines = [];

  for (const line of lines) {
    const debit = Math.round((Number(line.debit) || 0) * 100) / 100;
    const credit = Math.round((Number(line.credit) || 0) * 100) / 100;

    if (debit < 0 || credit < 0) {
      throw new Error('Debit and credit values must not be negative.');
    }
    if (debit === 0 && credit === 0) {
      continue;
    }

    totalDebit += debit;
    totalCredit += credit;

    // Resolve Account
    let acc = null;
    if (line.accountId) {
      const q = Account.findById(line.accountId);
      if (session) q.session(session);
      acc = await q;
    } else if (line.accountCode) {
      acc = await getAccountByCode(organizationId, line.accountCode, session);
    }

    if (!acc) {
      throw new Error(`Account not found for code: "${line.accountCode || line.accountId}".`);
    }

    // Update running balance of the account
    if (['ASSET', 'EXPENSE'].includes(acc.accountType)) {
      acc.balance = (acc.balance || 0) + (debit - credit);
    } else {
      // LIABILITY, EQUITY, REVENUE
      acc.balance = (acc.balance || 0) + (credit - debit);
    }

    if (session) {
      await acc.save({ session });
    } else {
      await acc.save();
    }

    processedLines.push({
      accountId: acc._id,
      accountCode: acc.accountCode,
      accountName: acc.accountName,
      debit,
      credit,
      memo: line.memo || '',
    });
  }

  totalDebit = Math.round(totalDebit * 100) / 100;
  totalCredit = Math.round(totalCredit * 100) / 100;

  if (Math.abs(totalDebit - totalCredit) > 0.05) {
    throw new Error(`Journal entry is unbalanced! Total Debits ($${totalDebit}) must equal Total Credits ($${totalCredit}).`);
  }

  const entryNumber = `JE-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 90 + 10)}`;

  const entryDoc = new JournalEntry({
    organizationId,
    entryNumber,
    date,
    referenceType,
    referenceId,
    referenceNumber,
    description,
    lines: processedLines,
    totalDebit,
    totalCredit,
    createdBy,
  });

  if (session) {
    await entryDoc.save({ session });
  } else {
    await entryDoc.save();
  }

  return entryDoc;
}

export default {
  ensureDefaultAccounts,
  getAccountByCode,
  postJournalEntry,
};
