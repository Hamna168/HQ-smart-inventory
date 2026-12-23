import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import Organization from '../models/Organization.js';
import Product from '../models/Product.js';
import Subscription from '../models/Subscription.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();

const MARKETPLACE_ELIGIBLE_TIERS = ['GROWTH', 'ENTERPRISE'];

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isSubscriptionActiveForMarketplace(sub) {
  if (!sub) return false;
  if (!MARKETPLACE_ELIGIBLE_TIERS.includes(String(sub.planTier || '').toUpperCase())) return false;
  const now = new Date();
  if (sub.currentPeriodEnd && now <= new Date(sub.currentPeriodEnd)) return true;
  if (sub.gracePeriodEnd && now <= new Date(sub.gracePeriodEnd)) return true;
  return false;
}

// Sanitize a Product document so internal costs, suppliers & stock ledgers are NEVER exposed publicly
function toPublicProduct(p) {
  const firstVariant = p.variants?.[0];
  const sellingPrice = Number(p.sellingPrice || firstVariant?.standardWholesalePrice || 0);
  return {
    _id: p._id,
    name: p.productName || p.name || 'Product',
    sku: p.sku || firstVariant?.sku || '',
    category: typeof p.category === 'string' ? p.category : 'General',
    brand: p.brand || '',
    description: p.description || '',
    sellingPrice,
    tieredPricing: (firstVariant?.tieredPricing || []).map((t) => ({
      minQuantity: t.minQuantity,
      maxQuantity: t.maxQuantity,
      unitPrice: t.unitPrice,
    })),
    unitConversions: (firstVariant?.unitConversions || []).map((u) => ({
      unitName: u.unitName,
      conversionFactor: u.conversionFactor,
    })),
  };
}

function toPublicWholesaler(org, sampleProducts = []) {
  const mp = org.marketplaceProfile || {};
  return {
    _id: org._id,
    name: org.name,
    city: mp.city || org.address?.city || '',
    tagline: mp.tagline || '',
    categories: mp.categories || [],
    minOrderQuantity: mp.minOrderQuantity || '',
    deliveryNote: mp.deliveryNote || 'Delivery and fulfillment are handled directly by the wholesaler.',
    contactPhone: mp.contactPhone || org.phone || '',
    whatsapp: mp.whatsapp || '',
    logoUrl: org.logoUrl || '',
    verifiedGrowth: true,
    sampleProducts: sampleProducts.slice(0, 4).map(toPublicProduct),
    createdAt: org.createdAt,
  };
}

// GET /api/marketplace/wholesalers - Public / Buyer Discovery Directory
router.get('/wholesalers', async (req, res, next) => {
  try {
    const { search, category, city, sort = 'newest' } = req.query;

    // 1. Only organizations with an active/grace Growth or Enterprise subscription
    const eligibleSubs = await Subscription.find({
      planTier: { $in: MARKETPLACE_ELIGIBLE_TIERS },
    }).lean();

    const eligibleOrgIds = eligibleSubs
      .filter(isSubscriptionActiveForMarketplace)
      .map((s) => s.organizationId);

    if (eligibleOrgIds.length === 0) {
      return res.json({ wholesalers: [], total: 0 });
    }

    const orgFilter = {
      _id: { $in: eligibleOrgIds },
      isActive: true,
      'marketplaceProfile.isListed': true,
    };

    if (category && String(category).trim() && String(category).toLowerCase() !== 'all') {
      orgFilter['marketplaceProfile.categories'] = new RegExp(`^${escapeRegex(String(category).trim())}$`, 'i');
    }

    if (city && String(city).trim() && String(city).toLowerCase() !== 'all') {
      const cityRegex = new RegExp(`^${escapeRegex(String(city).trim())}$`, 'i');
      orgFilter.$or = [
        { 'marketplaceProfile.city': cityRegex },
        { 'address.city': cityRegex },
      ];
    }

    const sortSpec = sort === 'name' ? { name: 1 } : { createdAt: -1 };
    let orgs = await Organization.find(orgFilter)
      .select('name logoUrl phone address.city marketplaceProfile createdAt')
      .sort(sortSpec)
      .lean();

    // Load sample public products for matched orgs
    const orgIds = orgs.map((o) => o._id);
    const products = orgIds.length > 0
      ? await Product.find({ organizationId: { $in: orgIds }, status: { $ne: 'Archived' } })
          .select('organizationId productName name sku category brand description sellingPrice variants.sku variants.standardWholesalePrice variants.tieredPricing variants.unitConversions.unitName variants.unitConversions.conversionFactor')
          .lean()
      : [];

    const productsByOrg = new Map();
    for (const p of products) {
      const k = String(p.organizationId);
      if (!productsByOrg.has(k)) productsByOrg.set(k, []);
      productsByOrg.get(k).push(p);
    }

    if (search && String(search).trim()) {
      const needle = String(search).trim().toLowerCase();
      orgs = orgs.filter((org) => {
        if ((org.name || '').toLowerCase().includes(needle)) return true;
        if ((org.marketplaceProfile?.tagline || '').toLowerCase().includes(needle)) return true;
        if ((org.marketplaceProfile?.categories || []).some((c) => c.toLowerCase().includes(needle))) return true;
        const orgProds = productsByOrg.get(String(org._id)) || [];
        return orgProds.some((p) => (p.productName || p.name || '').toLowerCase().includes(needle));
      });
    }

    const wholesalers = orgs.map((org) =>
      toPublicWholesaler(org, productsByOrg.get(String(org._id)) || [])
    );

    res.json({ wholesalers, total: wholesalers.length });
  } catch (e) {
    next(e);
  }
});

// GET /api/marketplace/wholesalers/:orgId - Public Wholesaler Storefront & Catalog (zero sensitive data)
router.get('/wholesalers/:orgId', async (req, res, next) => {
  try {
    const { orgId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(orgId)) {
      return res.status(400).json({ message: 'Invalid wholesaler ID' });
    }

    const org = await Organization.findOne({
      _id: orgId,
      isActive: true,
      'marketplaceProfile.isListed': true,
    })
      .select('name logoUrl phone address.city marketplaceProfile createdAt')
      .lean();

    if (!org) {
      return res.status(404).json({ message: 'Wholesaler listing not found.' });
    }

    const sub = await Subscription.findOne({ organizationId: org._id }).lean();
    if (!isSubscriptionActiveForMarketplace(sub)) {
      return res.status(404).json({ message: 'This wholesaler listing is currently unavailable.' });
    }

    const rawProducts = await Product.find({
      organizationId: org._id,
      status: { $ne: 'Archived' },
    })
      .select('productName name sku category brand description sellingPrice variants.sku variants.standardWholesalePrice variants.tieredPricing variants.unitConversions.unitName variants.unitConversions.conversionFactor')
      .sort({ productName: 1 })
      .limit(200)
      .lean();

    res.json({
      wholesaler: toPublicWholesaler(org, rawProducts),
      products: rawProducts.map(toPublicProduct),
    });
  } catch (e) {
    next(e);
  }
});

// Shared handlers for /api/organization/marketplace-profile & /api/marketplace/profile
export async function getMarketplaceProfileHandler(req, res, next) {
  try {
    const org = await Organization.findById(req.user.organizationId)
      .select('name marketplaceProfile address.city phone')
      .lean();
    if (!org) return res.status(404).json({ message: 'Organization not found' });

    const sub = await Subscription.findOne({ organizationId: org._id }).lean();
    const planTier = String(sub?.planTier || 'STARTER').toUpperCase();
    const canListOnMarketplace = isSubscriptionActiveForMarketplace(sub);

    res.json({
      planTier,
      canListOnMarketplace,
      marketplaceProfile: org.marketplaceProfile || {
        isListed: false,
        tagline: '',
        categories: [],
        city: org.address?.city || '',
        minOrderQuantity: '',
        deliveryNote: '',
        contactPhone: org.phone || '',
        whatsapp: '',
      },
    });
  } catch (e) {
    next(e);
  }
}

export async function updateMarketplaceProfileHandler(req, res, next) {
  try {
    const schema = z.object({
      isListed: z.boolean().optional(),
      tagline: z.string().trim().max(180).optional(),
      categories: z.array(z.string().trim().min(1).max(60)).max(12).optional(),
      city: z.string().trim().max(80).optional(),
      minOrderQuantity: z.string().trim().max(80).optional(),
      deliveryNote: z.string().trim().max(400).optional(),
      contactPhone: z.string().trim().max(30).optional(),
      whatsapp: z.string().trim().max(30).optional(),
    });
    const data = schema.parse(req.body || {});

    const org = await Organization.findById(req.user.organizationId);
    if (!org) return res.status(404).json({ message: 'Organization not found' });

    const sub = await Subscription.findOne({ organizationId: org._id }).lean();
    const canList = isSubscriptionActiveForMarketplace(sub);

    if (data.isListed === true && !canList) {
      return res.status(403).json({
        message: 'Upgrade to the Growth plan (PKR 1,500/month) to list your business on the Wholesaler Discovery Directory.',
        upgradeRequired: true,
      });
    }

    org.marketplaceProfile = {
      isListed: data.isListed !== undefined ? data.isListed : Boolean(org.marketplaceProfile?.isListed),
      tagline: data.tagline !== undefined ? data.tagline : (org.marketplaceProfile?.tagline || ''),
      categories: data.categories !== undefined ? data.categories : (org.marketplaceProfile?.categories || []),
      city: data.city !== undefined ? data.city : (org.marketplaceProfile?.city || ''),
      minOrderQuantity: data.minOrderQuantity !== undefined ? data.minOrderQuantity : (org.marketplaceProfile?.minOrderQuantity || ''),
      deliveryNote: data.deliveryNote !== undefined ? data.deliveryNote : (org.marketplaceProfile?.deliveryNote || ''),
      contactPhone: data.contactPhone !== undefined ? data.contactPhone : (org.marketplaceProfile?.contactPhone || ''),
      whatsapp: data.whatsapp !== undefined ? data.whatsapp : (org.marketplaceProfile?.whatsapp || ''),
    };

    await org.save();

    res.json({
      ok: true,
      planTier: String(sub?.planTier || 'STARTER').toUpperCase(),
      canListOnMarketplace: canList,
      marketplaceProfile: org.marketplaceProfile,
    });
  } catch (e) {
    next(e);
  }
}

router.get('/profile', requireAuth, requireRole('OrganizationOwner', 'admin'), getMarketplaceProfileHandler);
router.put('/profile', requireAuth, requireRole('OrganizationOwner', 'admin'), updateMarketplaceProfileHandler);

export default router;
