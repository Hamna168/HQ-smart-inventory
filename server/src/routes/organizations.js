import { Router } from 'express';
import { z } from 'zod';
import Organization from '../models/Organization.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { getDefaultOrganization, clearCachedOrganization } from '../services/organizationService.js';
import { logAudit } from '../services/auditLogger.js';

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
      summary: `Organization settings updated by ${req.user.name || 'Admin'}`,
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

export default router;
