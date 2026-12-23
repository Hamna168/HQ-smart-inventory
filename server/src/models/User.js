import mongoose from 'mongoose';

const userSchema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', index: true },
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true, select: false },
  role: {
    type: String,
    enum: [
      'admin', 'manager', 'sales', 'accountant',
      'Admin', 'SuperAdmin', 'OrganizationOwner', 'WarehouseManager', 'SalesRepresentative', 'Accountant',
      'Buyer',
    ],
    required: true,
  },
  // Optional fields for Buyer / MarketplaceCustomer profiles
  phone: { type: String, trim: true, default: '' },
  city: { type: String, trim: true, default: '' },
  businessName: { type: String, trim: true, default: '' },
  savedWholesalers: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Organization' }],
  assignedWarehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse' },
  isActive: { type: Boolean, default: true },
  resetPasswordTokenHash: { type: String, select: false },
  resetPasswordExpiresAt: { type: Date, select: false },
}, { timestamps: true });

// Virtual setter for password compatibility
userSchema.virtual('password').set(function (val) {
  if (val && typeof val === 'string') {
    this.passwordHash = val;
  }
});

// Compound index per organization (SRS 6.5)
userSchema.index({ organizationId: 1, email: 1 }, { unique: true, sparse: true });
userSchema.index({ email: 1 }, { unique: true, sparse: true });

export default mongoose.model('User', userSchema);
