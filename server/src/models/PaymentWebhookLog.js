import mongoose from 'mongoose';

const paymentWebhookLogSchema = new mongoose.Schema({
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    index: true,
  },
  paymentId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'SubscriptionPayment',
    index: true,
  },
  gateway: {
    type: String,
    default: 'EASYPAISA',
    index: true,
  },
  eventType: {
    type: String,
    enum: ['PAYMENT_INTENT_CREATED', 'WEBHOOK_RECEIVED', 'MOCK_WEBHOOK_TRIGGERED', 'SMS_RECEIVED'],
    required: true,
    index: true,
  },
  eventId: {
    type: String,
    unique: true,
    sparse: true,
    index: true,
  },
  gatewayTrackerToken: {
    type: String,
    index: true,
  },
  transactionReference: {
    type: String,
    index: true,
  },
  signatureValid: {
    type: Boolean,
    default: null,
  },
  status: {
    type: String,
    enum: ['PAYMENT_PENDING', 'PROCESSED', 'DUPLICATE_IGNORED', 'REJECTED_INVALID_SIGNATURE', 'FAILED'],
    default: 'PAYMENT_PENDING',
    index: true,
  },
  payload: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
  },
  responseSummary: {
    type: String,
    default: '',
  },
  processedAt: {
    type: Date,
  },
}, {
  timestamps: { createdAt: true, updatedAt: false },
});

paymentWebhookLogSchema.index({ gatewayTrackerToken: 1, eventType: 1, createdAt: -1 });

export default mongoose.model('PaymentWebhookLog', paymentWebhookLogSchema);
