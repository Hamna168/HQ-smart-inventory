import mongoose from 'mongoose';

const invoiceSchema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
  invoiceNumber: { type: String, required: true, unique: true, uppercase: true, trim: true },
  salesOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'SalesOrder', index: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
  customerName: { type: String, default: '' },
  amountDue: { type: Number, required: true, min: 0 },
  amountPaid: { type: Number, default: 0, min: 0 },
  status: {
    type: String,
    enum: ['UNPAID', 'PARTIAL', 'PAID', 'VOID', 'OVERDUE'],
    default: 'UNPAID',
    index: true,
  },
  dueDate: { type: Date },
  issuedDate: { type: Date, default: Date.now },
  notes: { type: String, default: '' },
  issuedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true },
});

invoiceSchema.virtual('remainingBalance').get(function () {
  return Math.max(0, (this.amountDue || 0) - (this.amountPaid || 0));
});

invoiceSchema.index({ organizationId: 1, customerId: 1, status: 1 });

export default mongoose.model('Invoice', invoiceSchema);
