import mongoose from 'mongoose';

const subscriptionSchema = new mongoose.Schema({
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    required: true,
    unique: true,
    index: true,
  },
  planTier: {
    type: String,
    enum: ['STARTER', 'GROWTH', 'ENTERPRISE'],
    default: 'STARTER',
  },
  planId: {
    type: String,
    default: 'STARTER_WHOLESALE_MONTHLY',
  },
  planName: {
    type: String,
    default: 'HQ Starter Wholesale Suite',
  },
  amount: {
    type: Number,
    required: true,
    default: 500, // PKR 500
  },
  currency: {
    type: String,
    default: 'PKR',
    uppercase: true,
  },
  billingInterval: {
    type: String,
    enum: ['MONTHLY', 'ANNUAL'],
    default: 'MONTHLY',
  },
  renewalMethod: {
    type: String,
    enum: ['MANUAL', 'AUTO_RENEW'],
    default: 'MANUAL',
  },
  autoRenew: {
    type: Boolean,
    default: false,
  },
  status: {
    type: String,
    enum: ['TRIAL', 'PENDING_PAYMENT', 'ACTIVE', 'PAST_DUE', 'GRACE_PERIOD', 'SUSPENDED', 'CANCELLED'],
    default: 'TRIAL',
    index: true,
  },
  currentPeriodStart: {
    type: Date,
  },
  currentPeriodEnd: {
    type: Date,
  },
  gracePeriodEnd: {
    type: Date, // Strictly currentPeriodEnd + 3 calendar days
  },
  lastPaymentDate: {
    type: Date,
  },
  lastPaymentReference: {
    type: String,
  },
  lastPaymentAmount: {
    type: Number,
  },
  gatewayCustomerId: {
    type: String,
  },
  gatewayRecurringToken: {
    type: String, // Tokenized authorization for auto-renewal (never raw cards)
  },
  autoChargeFailedAt: {
    type: Date,
  },
  autoChargeFailureReason: {
    type: String,
  },
  // Offline & Local Server License Management (SRS ISO/IEC/IEEE 29148:2018)
  deploymentMode: {
    type: String,
    enum: ['ONLINE_SAAS', 'OFFLINE_LOCAL', 'HYBRID'],
    default: 'HYBRID',
  },
  offlineLicense: {
    licenseKey: { type: String },
    licensedUntil: { type: Date },
    issuedAt: { type: Date },
    maxOfflineDays: { type: Number, default: 365 },
    licenseTier: { type: String, default: 'ENTERPRISE_OFFLINE_LOCAL' },
    signature: { type: String },
  },
  auditTrail: [{
    date: { type: Date, default: Date.now },
    action: { type: String, required: true },
    details: { type: String },
    performedBy: { type: String, default: 'SYSTEM' },
  }],
}, { timestamps: true });

// Virtual to evaluate active access including 14-day trial, 3-day grace period, and bounded offline license
subscriptionSchema.methods.hasAccess = function () {
  const now = new Date();

  // 1. Check Offline Cryptographic License if present
  if (this.offlineLicense && this.offlineLicense.licensedUntil) {
    if (now <= this.offlineLicense.licensedUntil) {
      return true;
    }
  }

  // 2. Check Standard Paid Period or Active 14-Day Trial
  if (['ACTIVE', 'TRIAL'].includes(this.status) && this.currentPeriodEnd && now <= this.currentPeriodEnd) {
    return true;
  }

  // 3. Check 3-day grace period
  if (this.gracePeriodEnd && now <= this.gracePeriodEnd) {
    return true;
  }

  return false;
};

// Method to compute status dynamically based on current time
subscriptionSchema.methods.getComputedStatus = function () {
  const now = new Date();

  // Check offline license lease first
  if (this.offlineLicense && this.offlineLicense.licensedUntil) {
    if (now <= this.offlineLicense.licensedUntil) {
      return 'ACTIVE';
    }
  }

  if (!this.currentPeriodEnd) {
    return 'PENDING_PAYMENT';
  }
  if (now <= this.currentPeriodEnd) {
    return this.status === 'TRIAL' ? 'TRIAL' : 'ACTIVE';
  }
  if (this.gracePeriodEnd && now <= this.gracePeriodEnd) {
    return 'GRACE_PERIOD';
  }
  return 'SUSPENDED';
};

export default mongoose.model('Subscription', subscriptionSchema);
