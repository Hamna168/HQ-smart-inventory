import mongoose from 'mongoose';

const rmaItemSchema = new mongoose.Schema({
  variantSku: { type: String, required: true, uppercase: true, trim: true },
  productName: { type: String, required: true, trim: true },
  returnedQuantity: { type: Number, required: true, min: 1 },
  unitPrice: { type: Number, required: true, min: 0 },
  lineTotal: { type: Number, required: true, min: 0 },
  disposition: {
    type: String,
    enum: ['RETURN_TO_STOCK', 'QUARANTINE', 'SCRAPPED'],
    default: 'RETURN_TO_STOCK',
  },
}, { _id: true });

const rmaSchema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
  rmaNumber: { type: String, required: true, unique: true, uppercase: true, trim: true },
  customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
  salesOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'SalesOrder' },
  warehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', required: true, index: true },
  items: [rmaItemSchema],
  status: {
    type: String,
    enum: ['PENDING', 'APPROVED', 'COMPLETED', 'REJECTED'],
    default: 'PENDING',
    index: true,
  },
  creditNoteAmount: { type: Number, default: 0, min: 0 },
  creditNoteNumber: { type: String, default: '' },
  reason: { type: String, default: '' },
  processedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  processedAt: { type: Date },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });

rmaSchema.index({ organizationId: 1, customerId: 1, createdAt: -1 });

export default mongoose.model('RMA', rmaSchema);
