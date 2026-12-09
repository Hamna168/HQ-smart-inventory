import mongoose from 'mongoose';

const InventoryLedgerSchema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
  warehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', required: true, index: true },
  variantSku: { type: String, required: true, index: true },
  transactionType: {
    type: String,
    enum: [
      'PURCHASE_RECEIPT',
      'SALES_SHIPMENT',
      'CUSTOMER_RETURN',
      'SUPPLIER_RETURN',
      'ADJUSTMENT',
      'TRANSFER_IN',
      'TRANSFER_OUT',
      'QUARANTINE_LOCK',
    ],
    required: true,
  },
  quantityChange: { type: Number, required: true },
  resultingOnHand: { type: Number, required: true },
  unitCost: { type: Number, required: true, default: 0 },
  batchNumber: { type: String, default: 'DEFAULT', trim: true, uppercase: true },
  expirationDate: { type: Date },
  referenceDocumentType: {
    type: String,
    enum: ['PO', 'SO', 'GRN', 'DN', 'RMA', 'ADJUSTMENT', 'TRANSFER'],
  },
  referenceDocumentId: { type: mongoose.Schema.Types.ObjectId },
  performedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  notes: { type: String, default: '' },
}, {
  timestamps: { createdAt: true, updatedAt: false }, // Immutable ledger
});

// Compound index for query performance (NFR-2.2 and SRS 5.2/6.5)
InventoryLedgerSchema.index({ warehouseId: 1, variantSku: 1, createdAt: -1 });
InventoryLedgerSchema.index({ organizationId: 1, createdAt: -1 });

// Guard against tampering: immutable ledger records
const disallowMutation = function (next) {
  next(new Error('InventoryLedger records are strictly immutable and cannot be updated or deleted.'));
};
InventoryLedgerSchema.pre('updateOne', disallowMutation);
InventoryLedgerSchema.pre('updateMany', disallowMutation);
InventoryLedgerSchema.pre('findOneAndUpdate', disallowMutation);
InventoryLedgerSchema.pre('deleteOne', disallowMutation);
InventoryLedgerSchema.pre('deleteMany', disallowMutation);
InventoryLedgerSchema.pre('findOneAndDelete', disallowMutation);

export default mongoose.model('InventoryLedger', InventoryLedgerSchema);
