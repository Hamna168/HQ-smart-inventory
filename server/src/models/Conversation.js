import mongoose from 'mongoose';

const conversationSchema = new mongoose.Schema({
  buyerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  },
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    required: true,
    index: true,
  },
  lastMessage: {
    type: String,
    trim: true,
    default: '',
  },
  lastMessageAt: {
    type: Date,
    default: Date.now,
    index: true,
  },
  unreadByBuyer: {
    type: Number,
    default: 0,
    min: 0,
  },
  unreadByOrg: {
    type: Number,
    default: 0,
    min: 0,
  },
}, { timestamps: true });

conversationSchema.index({ buyerId: 1, organizationId: 1 }, { unique: true });
conversationSchema.index({ organizationId: 1, lastMessageAt: -1 });
conversationSchema.index({ buyerId: 1, lastMessageAt: -1 });

export default mongoose.model('Conversation', conversationSchema);
