import mongoose from 'mongoose';

const subscriptionPaymentSchema = new mongoose.Schema({
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    required: true,
    index: true,
  },
  subscriptionId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Subscription',
    required: true,
    index: true,
  },
  planTier: {
    type: String,
    enum: ['STARTER', 'GROWTH', 'ENTERPRISE'],
    default: 'STARTER',
  },
  amount: {
    type: Number,
    required: true, // PKR 500+
    min: 1,
  },
  currency: {
    type: String,
    default: 'PKR',
    uppercase: true,
  },
  paymentMethod: {
    type: String,
    enum: ['SAFEPAY_CHECKOUT', 'PAYFAST_MERCHANT', 'EASYPAISA_DIRECT', 'DIRECT_DEBIT_RECURRING', 'GATEWAY_SIMULATOR'],
    default: 'SAFEPAY_CHECKOUT',
  },
  gateway: {
    type: String,
    default: 'SAFEPAY',
  },
  merchantAccount: {
    type: String,
  },
  senderAccount: {
    type: String,
  },
  trackerToken: {
    type: String,
    index: true, // Safepay tracker token track_...
  },
  transactionReference: {
    type: String,
    index: true,
  },
  idempotencyKey: {
    type: String,
    unique: true,
    sparse: true,
    index: true,
  },
  renewalType: {
    type: String,
    enum: ['MANUAL', 'AUTO_RENEW'],
    default: 'MANUAL',
  },
  status: {
    type: String,
    enum: ['PENDING', 'SUCCESS', 'FAILED', 'CANCELLED'],
    default: 'PENDING',
    index: true,
  },
  periodCoveredStart: {
    type: Date,
  },
  periodCoveredEnd: {
    type: Date,
  },
  verifiedAt: {
    type: Date,
  },
  checkoutUrl: {
    type: String,
  },
  webhookPayload: {
    type: mongoose.Schema.Types.Mixed,
  },
  failureReason: {
    type: String,
  },
}, { timestamps: true });

export default mongoose.model('SubscriptionPayment', subscriptionPaymentSchema);
