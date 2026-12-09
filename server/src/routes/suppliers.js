import { Router } from 'express';
import { z } from 'zod';
import Supplier from '../models/Supplier.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { logAudit } from '../services/auditLogger.js';
import { getDefaultOrganization } from '../services/organizationService.js';
import { requireTenantDocument, sanitizeTenantUpdate } from '../utils/tenantQuery.js';

const router = Router();

const supplierSchema = z.object({
  companyName: z.string().min(1, 'Company name is required'),
  contactName: z.string().optional().default(''),
  email: z.string().email().optional().or(z.literal('')).default(''),
  phone: z.string().optional().default(''),
  address: z.string().optional().default(''),
  currency: z.string().min(1).default('USD'),
  paymentTermsDays: z.number().int().min(0).default(30),
  notes: z.string().optional().default(''),
});

// GET /api/suppliers - Get active suppliers (Strictly tenant-scoped)
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const suppliers = await Supplier.find({ organizationId: orgId, isActive: true }).sort({ companyName: 1 });
    res.json(suppliers);
  } catch (e) {
    next(e);
  }
});

// GET /api/suppliers/all - Get all suppliers including inactive (Strictly tenant-scoped)
router.get('/all', requireAuth, requireRole('admin', 'manager', 'accountant'), async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const suppliers = await Supplier.find({ organizationId: orgId }).sort({ companyName: 1 });
    res.json(suppliers);
  } catch (e) {
    next(e);
  }
});

// GET /api/suppliers/:id - Get single supplier (Strictly tenant-scoped)
router.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const supplier = await requireTenantDocument(Supplier, req.params.id, orgId, 'Supplier');
    res.json(supplier);
  } catch (e) {
    next(e);
  }
});

// POST /api/suppliers - Create supplier
router.post('/', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const body = supplierSchema.parse(req.body);

    const supplier = await Supplier.create({
      ...body,
      organizationId: orgId,
    });

    await logAudit({
      req,
      organizationId: orgId,
      action: 'SUPPLIER_CREATED',
      entityType: 'Supplier',
      entityId: supplier._id,
      summary: `Supplier "${supplier.companyName}" added (${supplier.currency}) by ${req.user.name}`,
    });

    res.status(201).json(supplier);
  } catch (e) {
    next(e);
  }
});

// PATCH /api/suppliers/:id - Update supplier (Strictly tenant-scoped with sanitized updates)
router.patch('/:id', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const supplier = await requireTenantDocument(Supplier, req.params.id, orgId, 'Supplier');

    const rawUpdates = supplierSchema.partial().parse(req.body);
    const sanitizedUpdates = sanitizeTenantUpdate(rawUpdates);

    const before = supplier.toObject();
    Object.assign(supplier, sanitizedUpdates);
    await supplier.save();

    await logAudit({
      req,
      organizationId: orgId,
      action: 'SUPPLIER_UPDATED',
      entityType: 'Supplier',
      entityId: supplier._id,
      summary: `Supplier "${supplier.companyName}" updated by ${req.user.name}`,
      changes: { before, after: supplier.toObject() },
    });

    res.json(supplier);
  } catch (e) {
    next(e);
  }
});

// PATCH /api/suppliers/:id/status - Toggle active/inactive (Strictly tenant-scoped)
router.patch('/:id/status', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const supplier = await requireTenantDocument(Supplier, req.params.id, orgId, 'Supplier');

    supplier.isActive = !supplier.isActive;
    await supplier.save();

    await logAudit({
      req,
      organizationId: orgId,
      action: supplier.isActive ? 'SUPPLIER_ACTIVATED' : 'SUPPLIER_DEACTIVATED',
      entityType: 'Supplier',
      entityId: supplier._id,
      summary: `Supplier "${supplier.companyName}" marked as ${supplier.isActive ? 'Active' : 'Inactive'}`,
    });

    res.json(supplier);
  } catch (e) {
    next(e);
  }
});

export default router;
