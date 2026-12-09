import mongoose from 'mongoose';

const poItemSchema = new mongoose.Schema({
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
  variantSku: { type: String, required: true, uppercase: true, trim: true },
  productName: { type: String, required: true, trim: true },
  orderedQuantity: { type: Number, required: true, min: 1 },
  receivedQuantity: { type: Number, default: 0, min: 0 },
  unitCost: { type: Number, required: true, min: 0 },
  unit: { type: String, default: 'Piece' },
  lineTotal: { type: Number, required: true, min: 0 },
}, { _id: true });

const purchaseOrderSchema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
  poNumber: { type: String, required: true, unique: true, uppercase: true, trim: true },
  supplierId: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', required: true, index: true },
  destinationWarehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', required: true, index: true },
  items: [poItemSchema],
  // Lifecycle matches SRS Figure 3: DRAFT -> APPROVED -> SENT_TO_VENDOR -> PARTIALLY_RECEIVED -> FULLY_RECEIVED -> CLOSED (or CANCELLED)
  status: {
    type: String,
    enum: ['DRAFT', 'APPROVED', 'SENT_TO_VENDOR', 'PARTIALLY_RECEIVED', 'FULLY_RECEIVED', 'CLOSED', 'CANCELLED'],
    default: 'DRAFT',
    index: true,
  },
  subtotal: { type: Number, required: true, default: 0 },
  currency: { type: String, default: 'USD', uppercase: true, trim: true },
  exchangeRate: { type: Number, default: 1, min: 0.000001 }, // Spot rate applied at execution (FR-4.3)
  notes: { type: String, default: '' },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  approvedAt: { type: Date },
}, { timestamps: true });

purchaseOrderSchema.index({ organizationId: 1, supplierId: 1, createdAt: -1 });

export default mongoose.model('PurchaseOrder', purchaseOrderSchema);
