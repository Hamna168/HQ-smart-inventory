import mongoose from 'mongoose';

const grnItemSchema = new mongoose.Schema({
  variantSku: { type: String, required: true, uppercase: true, trim: true },
  productName: { type: String, required: true, trim: true },
  orderedQuantity: { type: Number, required: true, min: 0 },
  receivedQuantity: { type: Number, required: true, min: 0 },
  damagedQuantity: { type: Number, default: 0, min: 0 }, // Routed to quarantine (FR-3.5)
  unitCost: { type: Number, required: true, min: 0 },
  batchNumber: { type: String, default: '' },
  expirationDate: { type: Date },
  lineTotal: { type: Number, required: true, min: 0 },
}, { _id: true });

const goodsReceivedSchema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
  grnNumber: { type: String, required: true, unique: true, uppercase: true, trim: true },
  purchaseOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'PurchaseOrder', required: true, index: true },
  supplierId: { type: mongoose.Schema.Types.ObjectId, ref: 'Supplier', index: true },
  warehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', required: true, index: true },
  items: [grnItemSchema],
  status: {
    type: String,
    enum: ['PENDING', 'COMPLETED', 'PARTIAL'],
    default: 'COMPLETED',
    index: true,
  },
  vendorCreditClaim: {
    claimed: { type: Boolean, default: false },
    amount: { type: Number, default: 0 },
    reason: { type: String, default: '' },
  },
  notes: { type: String, default: '' },
  receivedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  receivedAt: { type: Date, default: Date.now },
}, { timestamps: true });

goodsReceivedSchema.index({ organizationId: 1, purchaseOrderId: 1 });

export default mongoose.model('GoodsReceived', goodsReceivedSchema);
