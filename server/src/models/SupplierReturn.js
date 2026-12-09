import mongoose from 'mongoose';

const returnItemSchema = new mongoose.Schema({
  variantSku: { type: String, required: true, uppercase: true, trim: true },
  productName: { type: String, required: true, trim: true },
  quantity: { type: Number, required: true, min: 1 },
  unitCost: { type: Number, required: true, min: 0 },
  lineTotal: { type: Number, required: true, min: 0 },
  reason: { type: String, default: 'Damaged in transit / Manufacturing defect' },
}, { _id: true });

const supplierReturnSchema = new mongoose.Schema({
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    required: true,
    index: true,
  },
  returnNumber: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    uppercase: true,
  },
  debitNoteNumber: {
    type: String,
    default: '',
    trim: true,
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
  warehouseId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Warehouse',
    required: true,
    index: true,
  },
  grnId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'GoodsReceived',
  },
  items: [returnItemSchema],
  totalAmount: {
    type: Number,
    required: true,
    min: 0.01,
  },
  status: {
    type: String,
    enum: ['DRAFT', 'RETURNED_TO_SUPPLIER', 'CREDIT_CLAIMED', 'SETTLED'],
    default: 'RETURNED_TO_SUPPLIER',
    index: true,
  },
  notes: {
    type: String,
    default: '',
  },
  processedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  processedAt: {
    type: Date,
    default: Date.now,
  },
}, { timestamps: true });

supplierReturnSchema.index({ organizationId: 1, supplierId: 1, createdAt: -1 });

export default mongoose.model('SupplierReturn', supplierReturnSchema);
