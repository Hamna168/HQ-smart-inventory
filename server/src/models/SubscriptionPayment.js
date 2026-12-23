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
    required: true,
    min: 1,
  },
  currency: {
    type: String,
    default: 'PKR',
    uppercase: true,
  },
  paymentMethod: {
    type: String,
    enum: ['EASYPAISA_PAY', 'EASYPAISA_DIRECT', 'EASYPAISA_AUTO', 'GATEWAY_SIMULATOR'],
    default: 'EASYPAISA_PAY',
  },
  gateway: {
    type: String,
    default: 'EASYPAISA',
  },
  merchantAccount: {
    type: String,
  },
  senderAccount: {
    type: String,
  },
  trackerToken: {
    type: String,
    index: true,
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
    enum: ['PENDING', 'PAYMENT_PENDING', 'SUCCESS', 'FAILED', 'CANCELLED'],
    default: 'PENDING',
    index: true,
  },
  verificationSource: {
    type: String,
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
  webhookPayload: {
    type: mongoose.Schema.Types.Mixed,
  },
  failureReason: {
    type: String,
  },
}, { timestamps: true });

export default mongoose.model('SubscriptionPayment', subscriptionPaymentSchema);
