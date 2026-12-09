import mongoose from 'mongoose';

const stockMovementSchema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
  product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  warehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse' },
  variantSku: { type: String, default: '' },
  type: {
    type: String,
    enum: ['IN', 'OUT', 'ADJUSTMENT', 'TRANSFER_IN', 'TRANSFER_OUT', 'QUARANTINE'],
    required: true,
  },
  quantity: { type: Number, required: true },
  previousQuantity: { type: Number, required: true },
  newQuantity: { type: Number, required: true },
  unitCost: { type: Number, default: 0 },
  referenceDocumentType: { type: String, enum: ['PO', 'SO', 'GRN', 'DN', 'RMA', 'ADJUSTMENT', 'TRANSFER'] },
  referenceDocumentId: { type: mongoose.Schema.Types.ObjectId },
  reason: { type: String, default: '' },
  performedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });

stockMovementSchema.index({ product: 1, createdAt: -1 });
stockMovementSchema.index({ warehouseId: 1, createdAt: -1 });

export default mongoose.model('StockMovement', stockMovementSchema);
