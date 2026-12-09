import mongoose from 'mongoose';

const warehouseSchema = new mongoose.Schema({
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    index: true,
  },
  name: { type: String, required: true, trim: true },
  code: { type: String, required: true, uppercase: true, trim: true },
  warehouseCode: { type: String, uppercase: true, trim: true },
  address: { type: String, default: '', trim: true },
  isMain: { type: Boolean, default: false },
}, { timestamps: true });

warehouseSchema.pre('save', function () {
  if (!this.warehouseCode && this.code) {
    this.warehouseCode = this.code;
  }
  if (!this.code && this.warehouseCode) {
    this.code = this.warehouseCode;
  }
});

// Compound unique index per organization (SRS 6.5)
warehouseSchema.index({ organizationId: 1, warehouseCode: 1 }, { unique: true, sparse: true });
warehouseSchema.index({ code: 1 }, { unique: true, sparse: true });

export default mongoose.model('Warehouse', warehouseSchema);
