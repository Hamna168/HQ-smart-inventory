import mongoose from 'mongoose';

const supplierSchema = new mongoose.Schema({
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    required: true,
    index: true,
  },
  companyName: { type: String, required: true, trim: true },
  contactName: { type: String, default: '', trim: true },
  email: { type: String, default: '', trim: true, lowercase: true },
  phone: { type: String, default: '', trim: true },
  address: { type: String, default: '', trim: true },
  currency: { type: String, default: 'USD', uppercase: true, trim: true }, // Foreign currency support (FR-4.3)
  paymentTermsDays: { type: Number, default: 30, min: 0 },
  payableBalance: { type: Number, default: 0, min: 0 }, // Current debt owed to supplier
  totalBilled: { type: Number, default: 0, min: 0 }, // Total gross bills received from supplier
  totalPaid: { type: Number, default: 0, min: 0 }, // Total payments disbursed to supplier
  totalCreditClaimed: { type: Number, default: 0, min: 0 }, // Vendor credit claims from damaged/returned goods
  notes: { type: String, default: '' },
  isActive: { type: Boolean, default: true, index: true },
}, { timestamps: true });

// Compound index (SRS 6.5)
supplierSchema.index({ organizationId: 1, companyName: 1 });

export default mongoose.model('Supplier', supplierSchema);
