import mongoose from 'mongoose';

const accountSchema = new mongoose.Schema({
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    required: true,
    index: true,
  },
  accountCode: {
    type: String,
    required: true,
    trim: true,
    uppercase: true,
  },
  accountName: {
    type: String,
    required: true,
    trim: true,
  },
  accountType: {
    type: String,
    enum: ['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'],
    required: true,
    index: true,
  },
  subType: {
    type: String,
    enum: [
      'CASH',
      'BANK',
      'ACCOUNTS_RECEIVABLE',
      'INVENTORY',
      'ACCOUNTS_PAYABLE',
      'SALES',
      'COGS',
      'OTHER',
    ],
    required: true,
    index: true,
  },
  balance: {
    type: Number,
    default: 0,
  },
  currency: {
    type: String,
    default: 'PKR',
    uppercase: true,
  },
  bankDetails: {
    bankName: { type: String, default: '' },
    accountNumber: { type: String, default: '' },
    iban: { type: String, default: '' },
    branch: { type: String, default: '' },
  },
  isSystem: {
    type: Boolean,
    default: false,
  },
  isActive: {
    type: Boolean,
    default: true,
    index: true,
  },
}, { timestamps: true });

// Compound unique index per organization and account code
accountSchema.index({ organizationId: 1, accountCode: 1 }, { unique: true });

export default mongoose.model('Account', accountSchema);
