import mongoose from 'mongoose';

const easypaisaReceiptSchema = new mongoose.Schema({
  transactionReference: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    index: true,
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
  receiverAccount: {
    type: String,
    default: '+92 3319300535',
  },
  senderAccount: {
    type: String,
  },
  source: {
    type: String,
    enum: ['WEBHOOK', 'SMS_FORWARDER', 'MERCHANT_API'],
    default: 'WEBHOOK',
  },
  rawMessage: {
    type: String,
  },
  rawPayload: {
    type: mongoose.Schema.Types.Mixed,
  },
  consumed: {
    type: Boolean,
    default: false,
    index: true,
  },
  consumedByPaymentId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'SubscriptionPayment',
  },
  consumedAt: {
    type: Date,
  },
}, { timestamps: true });

export default mongoose.model('EasypaisaReceipt', easypaisaReceiptSchema);
