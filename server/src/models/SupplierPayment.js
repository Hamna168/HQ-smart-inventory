import mongoose from 'mongoose';

const supplierPaymentSchema = new mongoose.Schema({
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    required: true,
    index: true,
  },
  paymentNumber: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    uppercase: true,
  },
  supplierId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Supplier',
    required: true,
    index: true,
  },
  supplierName: {
    type: String,
    default: '',
  },
  accountId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Account',
    required: true,
  },
  accountName: {
    type: String,
    default: '',
  },
  amount: {
    type: Number,
    required: true,
    min: 0.01,
  },
  currency: {
    type: String,
    default: 'PKR',
    uppercase: true,
  },
  paymentMethod: {
    type: String,
    enum: ['cash', 'bank_transfer', 'cheque', 'wire'],
    default: 'bank_transfer',
  },
  paymentDate: {
    type: Date,
    default: Date.now,
  },
  referenceNumber: {
    type: String,
    default: '',
    trim: true,
  },
  notes: {
    type: String,
    default: '',
  },
  recordedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
}, { timestamps: true });

supplierPaymentSchema.index({ organizationId: 1, supplierId: 1, createdAt: -1 });

export default mongoose.model('SupplierPayment', supplierPaymentSchema);
