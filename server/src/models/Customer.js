import mongoose from 'mongoose';

const customerSchema = new mongoose.Schema({
  organization: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    index: true,
  },
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    index: true,
  },
  name: { type: String, required: true, trim: true },
  companyName: { type: String, trim: true, default: '' },
  email: { type: String, trim: true, lowercase: true, default: '' },
  phone: { type: String, trim: true, default: '' },
  taxId: { type: String, trim: true, default: '' },
  billingAddress: {
    street: { type: String, default: '' },
    city: { type: String, default: '' },
    state: { type: String, default: '' },
    postalCode: { type: String, default: '' },
    country: { type: String, default: '' },
  },
  shippingAddress: {
    street: { type: String, default: '' },
    city: { type: String, default: '' },
    state: { type: String, default: '' },
    postalCode: { type: String, default: '' },
    country: { type: String, default: '' },
  },
  creditLimit: { type: Number, default: 0, min: 0 },
  currentBalance: { type: Number, default: 0 },
  paymentTermsDays: { type: Number, default: 30, min: 0 },
  isOnCreditHold: { type: Boolean, default: false, index: true },
  creditHoldReason: { type: String, default: '' },
  notes: { type: String, default: '' },
  isActive: { type: Boolean, default: true, index: true },
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true },
});

// Synchronize organization and organizationId
customerSchema.pre('save', function () {
  if (!this.organization && this.organizationId) {
    this.organization = this.organizationId;
  }
  if (!this.organizationId && this.organization) {
    this.organizationId = this.organization;
  }
});

// Virtual for available credit calculation
customerSchema.virtual('availableCredit').get(function () {
  return Math.max(0, (this.creditLimit || 0) - (this.currentBalance || 0));
});

// Virtual for credit utilization percentage
customerSchema.virtual('creditUtilizationPercentage').get(function () {
  if (!this.creditLimit || this.creditLimit <= 0) return 0;
  return Math.min(100, Math.round(((this.currentBalance || 0) / this.creditLimit) * 100));
});

// Check if customer can place order on credit
customerSchema.methods.canAuthorizeCredit = function (orderAmount = 0) {
  if (this.isOnCreditHold) {
    return {
      allowed: false,
      reason: `Customer is on credit hold: ${this.creditHoldReason || 'Account frozen'}`,
    };
  }
  const projectedBalance = (this.currentBalance || 0) + orderAmount;
  if (projectedBalance > (this.creditLimit || 0)) {
    return {
      allowed: false,
      reason: `Credit limit exceeded. Limit: ${this.creditLimit}, Current Balance: ${this.currentBalance}, Attempted: ${orderAmount}, Excess: ${projectedBalance - this.creditLimit}`,
    };
  }
  return { allowed: true };
};

// Compound indexes (SRS Table 12 & NFR-2.2)
customerSchema.index({ organization: 1, name: 1 });
customerSchema.index({ organization: 1, companyName: 1 });
customerSchema.index({ organizationId: 1, companyName: 1 }, { unique: true, sparse: true });
customerSchema.index({ organization: 1, email: 1 });
customerSchema.index({ organization: 1, isOnCreditHold: 1 });
customerSchema.index({ organizationId: 1, isOnCreditHold: 1 });

export default mongoose.model('Customer', customerSchema);
