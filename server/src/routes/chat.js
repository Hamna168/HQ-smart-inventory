import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import Conversation from '../models/Conversation.js';
import Message from '../models/Message.js';
import Organization from '../models/Organization.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

function isBuyer(user) {
  return user?.role === 'Buyer';
}

// GET /api/chat/conversations - Scoped to logged-in Buyer OR Organization staff/owner
router.get('/conversations', requireAuth, async (req, res, next) => {
  try {
    const filter = isBuyer(req.user)
      ? { buyerId: req.user.id }
      : { organizationId: req.user.organizationId };

    if (!isBuyer(req.user) && !req.user.organizationId) {
      return res.json([]);
    }

    const conversations = await Conversation.find(filter)
      .populate('buyerId', 'name email city businessName phone')
      .populate('organizationId', 'name logoUrl marketplaceProfile.city marketplaceProfile.deliveryNote marketplaceProfile.categories')
      .sort({ lastMessageAt: -1 })
      .limit(100)
      .lean();

    res.json(conversations);
  } catch (e) {
    next(e);
  }
});

// POST /api/chat/conversations - Start or fetch existing conversation between a Buyer and Wholesaler
router.post('/conversations', requireAuth, async (req, res, next) => {
  try {
    const schema = z.object({
      organizationId: z.string().min(1),
    });
    const { organizationId } = schema.parse(req.body || {});

    if (!mongoose.Types.ObjectId.isValid(organizationId)) {
      return res.status(400).json({ message: 'Invalid wholesaler organization ID.' });
    }

    if (!isBuyer(req.user)) {
      return res.status(403).json({ message: 'Only Buyer accounts can initiate a new wholesale inquiry.' });
    }

    const org = await Organization.findOne({ _id: organizationId, isActive: true })
      .select('_id name logoUrl marketplaceProfile.city marketplaceProfile.deliveryNote')
      .lean();
    if (!org) {
      return res.status(404).json({ message: 'Wholesaler organization not found.' });
    }

    let conversation = await Conversation.findOne({
      buyerId: req.user.id,
      organizationId: org._id,
    });

    if (!conversation) {
      conversation = await Conversation.create({
        buyerId: req.user.id,
        organizationId: org._id,
        lastMessage: '',
        lastMessageAt: new Date(),
        unreadByBuyer: 0,
        unreadByOrg: 0,
      });
    }

    const populated = await Conversation.findById(conversation._id)
      .populate('buyerId', 'name email city businessName phone')
      .populate('organizationId', 'name logoUrl marketplaceProfile.city marketplaceProfile.deliveryNote marketplaceProfile.categories')
      .lean();

    res.status(201).json(populated);
  } catch (e) {
    next(e);
  }
});

// GET /api/chat/conversations/:id/messages - Strictly verify participant ownership
router.get('/conversations/:id/messages', requireAuth, async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid conversation ID.' });
    }

    const conversation = await Conversation.findById(id);
    if (!conversation) {
      return res.status(404).json({ message: 'Conversation not found.' });
    }

    const ownsAsBuyer = isBuyer(req.user) && String(conversation.buyerId) === String(req.user.id);
    const ownsAsOrg = !isBuyer(req.user) && String(conversation.organizationId) === String(req.user.organizationId);

    if (!ownsAsBuyer && !ownsAsOrg) {
      return res.status(403).json({ message: 'Forbidden: You are not a participant in this conversation.' });
    }

    // Clear unread count for viewer
    if (ownsAsBuyer && conversation.unreadByBuyer > 0) {
      conversation.unreadByBuyer = 0;
      await conversation.save();
    } else if (ownsAsOrg && conversation.unreadByOrg > 0) {
      conversation.unreadByOrg = 0;
      await conversation.save();
    }

    const messages = await Message.find({ conversationId: conversation._id })
      .sort({ createdAt: 1 })
      .limit(250)
      .lean();

    res.json({ conversationId: conversation._id, messages });
  } catch (e) {
    next(e);
  }
});

// POST /api/chat/conversations/:id/messages - Send message and update conversation preview/unread counts
router.post('/conversations/:id/messages', requireAuth, async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ message: 'Invalid conversation ID.' });
    }

    const schema = z.object({
      text: z.string().trim().min(1, 'Message text cannot be empty').max(2000),
      productRef: z.object({
        productId: z.string().optional(),
        name: z.string().trim().max(120).optional(),
        sku: z.string().trim().max(60).optional(),
      }).optional(),
    });
    const data = schema.parse(req.body || {});

    const conversation = await Conversation.findById(id);
    if (!conversation) {
      return res.status(404).json({ message: 'Conversation not found.' });
    }

    const ownsAsBuyer = isBuyer(req.user) && String(conversation.buyerId) === String(req.user.id);
    const ownsAsOrg = !isBuyer(req.user) && String(conversation.organizationId) === String(req.user.organizationId);

    if (!ownsAsBuyer && !ownsAsOrg) {
      return res.status(403).json({ message: 'Forbidden: You are not a participant in this conversation.' });
    }

    const senderRole = ownsAsBuyer ? 'Buyer' : 'Wholesaler';
    const message = await Message.create({
      conversationId: conversation._id,
      senderId: req.user.id,
      senderRole,
      text: data.text,
      productRef: data.productRef ? {
        productId: data.productRef.productId && mongoose.Types.ObjectId.isValid(data.productRef.productId)
          ? data.productRef.productId
          : undefined,
        name: data.productRef.name || '',
        sku: data.productRef.sku || '',
      } : undefined,
    });

    conversation.lastMessage = data.text.slice(0, 140);
    conversation.lastMessageAt = new Date();
    if (ownsAsBuyer) {
      conversation.unreadByOrg = (conversation.unreadByOrg || 0) + 1;
    } else {
      conversation.unreadByBuyer = (conversation.unreadByBuyer || 0) + 1;
    }
    await conversation.save();

    res.status(201).json(message);
  } catch (e) {
    next(e);
  }
});

export default router;
