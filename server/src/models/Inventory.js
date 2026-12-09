import mongoose from 'mongoose';

const InventorySchema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
  warehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', required: true, index: true },
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  variantSku: { type: String, required: true, index: true },
  batchNumber: { type: String, default: 'DEFAULT', trim: true, uppercase: true },
  expirationDate: { type: Date },
  onHandQuantity: { type: Number, required: true, default: 0 },
  reservedQuantity: { type: Number, required: true, default: 0 },
  availableQuantity: { type: Number, required: true, default: 0 },
  quarantinedQuantity: { type: Number, required: true, default: 0 },
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true },
});

// Dynamic Available Stock Formula: Available = On-Hand - Reserved (FR-3.2)
InventorySchema.pre('save', function () {
  this.availableQuantity = Math.max(0, (this.onHandQuantity || 0) - (this.reservedQuantity || 0));
});

// Multi-tenant batch-level unique compound index (SRS FR-3.1, NFR-2.2 and SRS 5.2/6.5)
InventorySchema.index({ organizationId: 1, warehouseId: 1, variantSku: 1, batchNumber: 1 }, { unique: true });
InventorySchema.index({ warehouseId: 1, variantSku: 1 });
InventorySchema.index({ organizationId: 1, variantSku: 1 });
InventorySchema.index({ organizationId: 1, expirationDate: 1 });

export default mongoose.model('Inventory', InventorySchema);
