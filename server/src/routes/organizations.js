import { Router } from 'express';
import { z } from 'zod';
import mongoose from 'mongoose';
import Organization from '../models/Organization.js';
import User from '../models/User.js';
import Subscription from '../models/Subscription.js';
import SubscriptionPayment from '../models/SubscriptionPayment.js';
import PaymentWebhookLog from '../models/PaymentWebhookLog.js';
import Warehouse from '../models/Warehouse.js';
import Product from '../models/Product.js';
import Category from '../models/Category.js';
import Inventory from '../models/Inventory.js';
import InventoryLedger from '../models/InventoryLedger.js';
import StockMovement from '../models/StockMovement.js';
import StockTransfer from '../models/StockTransfer.js';
import Customer from '../models/Customer.js';
import Supplier from '../models/Supplier.js';
import SupplierPayment from '../models/SupplierPayment.js';
import SupplierReturn from '../models/SupplierReturn.js';
import PurchaseOrder from '../models/PurchaseOrder.js';
import GoodsReceived from '../models/GoodsReceived.js';
import SalesOrder from '../models/SalesOrder.js';
import Sale from '../models/Sale.js';
import Invoice from '../models/Invoice.js';
import PaymentRecord from '../models/PaymentRecord.js';
import RMA from '../models/RMA.js';
import Account from '../models/Account.js';
import JournalEntry from '../models/JournalEntry.js';
import AuditLog from '../models/AuditLog.js';
import Conversation from '../models/Conversation.js';
import Message from '../models/Message.js';
import { requireAuth, requireRole, requirePlatformAdmin } from '../middleware/auth.js';
import { getDefaultOrganization, clearCachedOrganization } from '../services/organizationService.js';
import { logAudit } from '../services/auditLogger.js';
import { runInTransaction } from '../utils/withTransaction.js';

const router = Router();

const updateOrgSchema = z.object({
  name: z.string().min(1).optional(),
  currency: z.string().min(1).max(5).optional(),
  taxRate: z.number().min(0).max(100).optional(),
  ntn: z.string().optional(),
  strn: z.string().optional(),
  contactEmail: z.string().email().optional().or(z.literal('')),
  phone: z.string().optional(),
  logoUrl: z.string().max(500).optional().or(z.literal('')),
  address: z.object({
    street: z.string().optional(),
    city: z.string().optional(),
    state: z.string().optional(),
    postalCode: z.string().optional(),
    country: z.string().optional(),
  }).optional(),
  settings: z.object({
    defaultPaymentTermsDays: z.number().min(0).optional(),
    allowExceedCreditLimit: z.boolean().optional(),
    enforceStrictCreditHold: z.boolean().optional(),
  }).optional(),
});

// GET /api/organizations - List all organizations (Platform SuperAdmin / Admin only)
router.get('/', requireAuth, requirePlatformAdmin, async (req, res, next) => {
  try {
    const orgs = await Organization.find({}).sort({ createdAt: -1 }).lean();
    res.json(orgs);
  } catch (e) { next(e); }
});

// GET /api/organizations/current - Fetch active tenant profile
router.get('/current', requireAuth, async (req, res, next) => {
  try {
    let org = null;
    if (req.user.organizationId) {
      org = await Organization.findById(req.user.organizationId);
    }
    if (!org) {
      org = await getDefaultOrganization();
    }
    res.json(org);
  } catch (e) { next(e); }
});

// PUT /api/organizations/current - Update tenant profile & credit policy (OrganizationOwner / Platform Admin)
router.put('/current', requireAuth, requireRole('OrganizationOwner', 'admin'), async (req, res, next) => {
  try {
    const data = updateOrgSchema.parse(req.body);
    let org = null;
    if (req.user.organizationId) {
      org = await Organization.findById(req.user.organizationId);
    }
    if (!org) {
      org = await getDefaultOrganization();
    }

    const previousState = org.toObject();

    if (data.name !== undefined) org.name = data.name;
    if (data.currency !== undefined) org.currency = data.currency;
    if (data.taxRate !== undefined) org.taxRate = data.taxRate;
    if (data.ntn !== undefined) org.ntn = data.ntn;
    if (data.strn !== undefined) org.strn = data.strn;
    if (data.contactEmail !== undefined) org.contactEmail = data.contactEmail;
    if (data.phone !== undefined) org.phone = data.phone;
    if (data.logoUrl !== undefined) org.logoUrl = data.logoUrl;
    if (data.address) {
      org.address = { ...org.address, ...data.address };
    }
    if (data.settings) {
      org.settings = { ...org.settings, ...data.settings };
    }

    await org.save();
    clearCachedOrganization();

    await logAudit({
      req,
      organizationId: org._id,
      action: 'ORGANIZATION_UPDATED',
      entityType: 'Organization',
      entityId: org._id,
      summary: `Organization settings updated by ${req.user.name || 'Owner'}`,
      changes: {
        before: {
          name: previousState.name,
          currency: previousState.currency,
          taxRate: previousState.taxRate,
          settings: previousState.settings,
        },
        after: {
          name: org.name,
          currency: org.currency,
          taxRate: org.taxRate,
          settings: org.settings,
        },
      },
    });

    res.json(org);
  } catch (e) { next(e); }
});

// DELETE /api/organizations/:id - Safe cascading deletion inside a MongoDB ACID transaction
router.delete('/:id', requireAuth, async (req, res, next) => {
  try {
    const userOrgId = req.user.organizationId?._id
      ? String(req.user.organizationId._id)
      : String(req.user.organizationId || '');
    const targetOrgId = String(req.params.id || '');

    if (!mongoose.Types.ObjectId.isValid(targetOrgId)) {
      return res.status(400).json({ message: 'Invalid organization ID.' });
    }

    const role = String(req.user.role || '').replace(/[\s_-]+/g, '').toLowerCase();
    const isPlatformAdmin = ['admin', 'superadmin', 'platformadmin'].includes(role);
    const isOwnerOfThisOrg = role === 'organizationowner' && Boolean(userOrgId) && userOrgId === targetOrgId;

    console.log('[Delete Org Auth Check]', {
      userRoleRaw: req.user.role,
      roleNormalized: role,
      userOrgId,
      targetOrgId,
      isPlatformAdmin,
      isOwnerOfThisOrg,
    });

    if (!isPlatformAdmin && !isOwnerOfThisOrg) {
      return res.status(403).json({
        message: 'Forbidden: Only Platform Admin or the OrganizationOwner of this organization may delete it.',
      });
    }

    const org = await Organization.findById(targetOrgId);
    if (!org) {
      return res.status(404).json({ message: 'Organization not found.' });
    }

    // Protect the platform owner's SuperAdmin host organization from accidental deletion
    const platformAdminEmail = (process.env.PLATFORM_ADMIN_EMAIL || '').trim().toLowerCase();
    const hostOrFilter = [{ role: 'SuperAdmin' }];
    if (platformAdminEmail) {
      hostOrFilter.push({ email: platformAdminEmail });
    }
    const containsPlatformAdmin = await User.exists({
      organizationId: org._id,
      $or: hostOrFilter,
    });
    if (containsPlatformAdmin) {
      return res.status(403).json({
        message: 'Forbidden: Cannot delete an organization that hosts a Platform SuperAdmin account.',
      });
    }

    const orgFilter = { organizationId: org._id };
    const orgIdObj = org._id;

    // Collect conversation IDs to also clean up linked Message records
    const convIds = await Conversation.find(orgFilter).distinct('_id');

    await runInTransaction(async (session) => {
      const opts = session ? { session } : {};

      await Promise.all([
        convIds.length > 0 ? Message.deleteMany({ conversationId: { $in: convIds } }, opts) : Promise.resolve(),
        Conversation.deleteMany(orgFilter, opts),
        User.deleteMany(orgFilter, opts),
        Subscription.deleteMany(orgFilter, opts),
        SubscriptionPayment.deleteMany(orgFilter, opts),
        PaymentWebhookLog.deleteMany(orgFilter, opts),
        Warehouse.deleteMany(orgFilter, opts),
        Product.deleteMany(orgFilter, opts),
        Category.deleteMany(orgFilter, opts),
        Inventory.deleteMany(orgFilter, opts),
        StockMovement.deleteMany(orgFilter, opts),
        StockTransfer.deleteMany(orgFilter, opts),
        Customer.deleteMany({ $or: [{ organizationId: orgIdObj }, { organization: orgIdObj }] }, opts),
        Supplier.deleteMany(orgFilter, opts),
        SupplierPayment.deleteMany(orgFilter, opts),
        SupplierReturn.deleteMany(orgFilter, opts),
        PurchaseOrder.deleteMany(orgFilter, opts),
        GoodsReceived.deleteMany(orgFilter, opts),
        SalesOrder.deleteMany(orgFilter, opts),
        Sale.deleteMany(orgFilter, opts),
        Invoice.deleteMany(orgFilter, opts),
        PaymentRecord.deleteMany(orgFilter, opts),
        RMA.deleteMany(orgFilter, opts),
        Account.deleteMany(orgFilter, opts),
        JournalEntry.deleteMany(orgFilter, opts),
        // Immutable collections: use native collection deleteMany strictly for authorized org teardown
        InventoryLedger.collection.deleteMany(orgFilter, opts),
        AuditLog.collection.deleteMany({ $or: [{ organizationId: orgIdObj }, { organization: orgIdObj }] }, opts),
      ]);

      await Organization.deleteOne({ _id: orgIdObj }, opts);
    });

    clearCachedOrganization();

    if (isOwnerOfThisOrg) {
      res.clearCookie('token', {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
      });
    }

    res.json({
      ok: true,
      deletedOrganizationId: String(orgIdObj),
      deletedOrganizationName: org.name,
      loggedOut: isOwnerOfThisOrg,
      message: `Organization "${org.name}" and all associated records were permanently deleted.`,
    });
  } catch (e) {
    next(e);
  }
});

export default router;
