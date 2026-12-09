import mongoose from 'mongoose';

const soItemSchema = new mongoose.Schema({
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
  variantSku: { type: String, required: true, uppercase: true, trim: true },
  productName: { type: String, required: true, trim: true },
  quantity: { type: Number, required: true, min: 1 },
  unitPrice: { type: Number, required: true, min: 0 },
  unitCost: { type: Number, default: 0, min: 0 }, // Historical batch unit cost for COGS (FR-5.4)
  lineTotal: { type: Number, required: true, min: 0 },
}, { _id: true });

const salesOrderSchema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
  orderNumber: { type: String, required: true, unique: true, uppercase: true, trim: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
  warehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', required: true, index: true },
  items: [soItemSchema],
  // Lifecycle matches SRS Figure 2: DRAFT -> CONFIRMED -> ALLOCATED -> DISPATCHED -> INVOICED -> COMPLETED (or CANCELLED)
  status: {
    type: String,
    enum: ['DRAFT', 'CONFIRMED', 'ALLOCATED', 'DISPATCHED', 'INVOICED', 'COMPLETED', 'CANCELLED'],
    default: 'DRAFT',
    index: true,
  },
  orderStatus: {
    type: String,
    enum: ['DRAFT', 'CONFIRMED', 'ALLOCATED', 'DISPATCHED', 'INVOICED', 'COMPLETED', 'CANCELLED'],
    default: 'DRAFT',
    index: true,
  },
  subtotal: { type: Number, required: true, default: 0 },
  taxRate: { type: Number, default: 0, min: 0 },
  taxAmount: { type: Number, default: 0, min: 0 },
  grandTotal: { type: Number, required: true, default: 0 },
  totalCogs: { type: Number, default: 0 }, // Resolved at dispatch time (FR-5.4)
  paymentMethod: { type: String, enum: ['cash', 'card', 'transfer', 'credit'], default: 'credit' },
  notes: { type: String, default: '' },
  invoiceId: { type: mongoose.Schema.Types.ObjectId, ref: 'Invoice' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  dispatchedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  dispatchedAt: { type: Date },
}, { timestamps: true });

// Bidirectional synchronization between status and orderStatus for SRS NFR-2.2 compliance
salesOrderSchema.pre('save', function () {
  if (this.status && !this.orderStatus) this.orderStatus = this.status;
  if (this.orderStatus && !this.status) this.status = this.orderStatus;
});

// Compound indexes (NFR-2.2 and SRS Table 12 / 6.5)
salesOrderSchema.index({ organizationId: 1, customerId: 1, status: 1 });
salesOrderSchema.index({ organizationId: 1, customerId: 1, orderStatus: 1 });
salesOrderSchema.index({ organizationId: 1, createdAt: -1 });

export default mongoose.model('SalesOrder', salesOrderSchema);
