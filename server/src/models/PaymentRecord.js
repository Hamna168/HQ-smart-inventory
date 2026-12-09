import mongoose from 'mongoose';

const paymentAllocationSchema = new mongoose.Schema({
  invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice', required: true },
  invoiceNumber: { type: String, default: '' },
  amountAllocated: { type: Number, required: true, min: 0.01 },
}, { _id: false });

const paymentRecordSchema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
  customerName: { type: String, default: '' },
  paymentNumber: { type: String, required: true, unique: true, uppercase: true, trim: true },
  totalAmount: { type: Number, required: true, min: 0.01 },
  paymentMethod: { type: String, enum: ['cash', 'card', 'transfer', 'check'], default: 'transfer' },
  paymentDate: { type: Date, default: Date.now },
  allocations: [paymentAllocationSchema], // Multi-invoice lump-sum split (FR-5.6)
  notes: { type: String, default: '' },
  recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });

paymentRecordSchema.index({ organizationId: 1, customerId: 1, createdAt: -1 });

export default mongoose.model('PaymentRecord', paymentRecordSchema);
