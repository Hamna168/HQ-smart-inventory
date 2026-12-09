import mongoose from 'mongoose';

const journalLineSchema = new mongoose.Schema({
  accountId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Account',
    required: true,
  },
  accountCode: {
    type: String,
    required: true,
  },
  accountName: {
    type: String,
    required: true,
  },
  debit: {
    type: Number,
    default: 0,
    min: 0,
  },
  credit: {
    type: Number,
    default: 0,
    min: 0,
  },
  memo: {
    type: String,
    default: '',
  },
}, { _id: false });

const journalEntrySchema = new mongoose.Schema({
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    required: true,
    index: true,
  },
  entryNumber: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    uppercase: true,
  },
  date: {
    type: Date,
    default: Date.now,
    index: true,
  },
  referenceType: {
    type: String,
    enum: [
      'GRN',
      'PURCHASE_BILL',
      'SUPPLIER_PAYMENT',
      'SUPPLIER_RETURN',
      'SALES_ORDER',
      'CUSTOMER_PAYMENT',
      'RMA_REFUND',
      'MANUAL_ADJUSTMENT',
      'SYSTEM_INITIAL',
    ],
    required: true,
    index: true,
  },
  referenceId: {
    type: mongoose.Schema.Types.Mixed,
  },
  referenceNumber: {
    type: String,
    default: '',
    trim: true,
  },
  description: {
    type: String,
    required: true,
    trim: true,
  },
  lines: [journalLineSchema],
  totalDebit: {
    type: Number,
    required: true,
    min: 0,
  },
  totalCredit: {
    type: Number,
    required: true,
    min: 0,
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
}, {
  timestamps: { createdAt: true, updatedAt: false }, // Immutable: createdAt only
});

// Guard against tampering: Block updates and deletes
const disallowMutation = function (next) {
  next(new Error('JournalEntry records are strictly immutable and cannot be updated or deleted.'));
};

journalEntrySchema.pre('updateOne', disallowMutation);
journalEntrySchema.pre('updateMany', disallowMutation);
journalEntrySchema.pre('findOneAndUpdate', disallowMutation);
journalEntrySchema.pre('deleteOne', disallowMutation);
journalEntrySchema.pre('deleteMany', disallowMutation);
journalEntrySchema.pre('findOneAndDelete', disallowMutation);

// Compound indexes
journalEntrySchema.index({ organizationId: 1, date: -1 });
journalEntrySchema.index({ organizationId: 1, referenceType: 1, date: -1 });

export default mongoose.model('JournalEntry', journalEntrySchema);
