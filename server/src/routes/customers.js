import { Router } from 'express';
import { z } from 'zod';
import mongoose from 'mongoose';
import Customer from '../models/Customer.js';
import AuditLog from '../models/AuditLog.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { getDefaultOrganization } from '../services/organizationService.js';
import { logAudit } from '../services/auditLogger.js';
import { sanitizeTenantUpdate } from '../utils/tenantQuery.js';
import { evaluateCustomerOverdueCreditHolds } from '../services/creditHoldService.js';

const router = Router();

async function findTenantCustomer(id, orgId) {
  if (!id || !mongoose.Types.ObjectId.isValid(id)) return null;
  return Customer.findOne({
    _id: id,
    $or: [{ organizationId: orgId }, { organization: orgId }],
  });
}

const addressSchema = z.object({
  street: z.string().optional().default(''),
  city: z.string().optional().default(''),
  state: z.string().optional().default(''),
  postalCode: z.string().optional().default(''),
  country: z.string().optional().default(''),
}).optional();

const customerSchema = z.object({
  name: z.string().min(1, 'Customer name is required'),
  companyName: z.string().optional().default(''),
  email: z.string().email().optional().or(z.literal('')),
  phone: z.string().optional().default(''),
  taxId: z.string().optional().default(''),
  billingAddress: addressSchema,
  shippingAddress: addressSchema,
  creditLimit: z.number().min(0).optional().default(0),
  paymentTermsDays: z.number().min(0).optional().default(30),
  notes: z.string().optional().default(''),
});

const updateCustomerSchema = customerSchema.partial();

const creditHoldSchema = z.object({
  isOnCreditHold: z.boolean(),
  reason: z.string().optional().default(''),
});

// GET /api/customers - List B2B customers with search, hold filter, and pagination
// GET /api/customers - List all B2B customers for the authenticated organization
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    await evaluateCustomerOverdueCreditHolds(orgId).catch(() => {});
    const { q, onHold, isActive, page, limit } = req.query;

    const filter = {
      $or: [{ organizationId: orgId }, { organization: orgId }],
    };

    if (isActive !== undefined) {
      filter.isActive = isActive === 'true';
    } else {
      filter.isActive = true;
    }

    if (onHold !== undefined) {
      filter.isOnCreditHold = onHold === 'true';
    }

    if (q) {
      const regex = new RegExp(q.toString().trim(), 'i');
      filter.$and = [
        { $or: [{ organizationId: orgId }, { organization: orgId }] },
        {
          $or: [
            { name: regex },
            { companyName: regex },
            { email: regex },
            { phone: regex },
            { taxId: regex },
          ],
        },
      ];
      delete filter.$or;
    }

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const skip = (pageNum - 1) * limitNum;

    const [total, customers] = await Promise.all([
      Customer.countDocuments(filter),
      Customer.find(filter)
        .sort({ companyName: 1, name: 1 })
        .skip(skip)
        .limit(limitNum),
    ]);

    res.json({
      customers,
      total,
      page: pageNum,
      totalPages: Math.ceil(total / limitNum) || 1,
    });
  } catch (e) { next(e); }
});

// POST /api/customers/bulk-import - Bulk CSV/Spreadsheet Customer Import
const bulkCustomerRowSchema = z.object({
  name: z.string().min(1),
  companyName: z.string().optional().default(''),
  email: z.string().email().optional().or(z.literal('')),
  phone: z.string().optional().default(''),
  taxId: z.string().optional().default(''),
  creditLimit: z.number().min(0).default(0),
  paymentTermsDays: z.number().min(0).default(30),
});

router.post('/bulk-import', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  try {
    const schema = z.object({
      rows: z.array(bulkCustomerRowSchema).min(1).max(500),
    });
    const { rows } = schema.parse(req.body);
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;

    let created = 0;
    let skipped = 0;
    const errors = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      try {
        const dupFilter = row.companyName
          ? { organizationId: orgId, companyName: row.companyName.trim() }
          : { organizationId: orgId, name: row.name.trim() };

        const existing = await Customer.findOne(dupFilter);
        if (existing) {
          skipped++;
          continue;
        }

        await Customer.create({
          organization: orgId,
          organizationId: orgId,
          name: row.name.trim(),
          companyName: row.companyName?.trim() || '',
          email: row.email || '',
          phone: row.phone || '',
          taxId: row.taxId || '',
          creditLimit: row.creditLimit,
          paymentTermsDays: row.paymentTermsDays,
          currentBalance: 0,
          isOnCreditHold: false,
        });
        created++;
      } catch (rowErr) {
        errors.push({ row: i + 1, name: row.name, message: rowErr.message });
      }
    }

    await logAudit({
      req,
      organizationId: orgId,
      action: 'CUSTOMERS_BULK_IMPORTED',
      entityType: 'Customer',
      summary: `Bulk imported ${created} B2B customers (${skipped} skipped, ${errors.length} failed)`,
    });

    res.status(201).json({ ok: true, created, skipped, failed: errors.length, errors });
  } catch (e) {
    next(e);
  }
});

// GET /api/customers/:id - Retrieve single customer details (Strictly tenant-scoped)
router.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const customer = await findTenantCustomer(req.params.id, orgId);
    if (!customer) return res.status(404).json({ message: 'Customer not found' });
    res.json(customer);
  } catch (e) { next(e); }
});

// POST /api/customers - Create new B2B customer (Admin, Manager, Sales)
router.post('/', requireAuth, requireRole('admin', 'manager', 'sales'), async (req, res, next) => {
  try {
    const data = customerSchema.parse(req.body);
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;

    const customer = await Customer.create({
      ...data,
      organization: orgId,
      organizationId: orgId,
      currentBalance: 0,
      isOnCreditHold: false,
    });

    await logAudit({
      req,
      organizationId: orgId,
      action: 'CUSTOMER_CREATED',
      entityType: 'Customer',
      entityId: customer._id,
      summary: `Created customer: ${customer.name}${customer.companyName ? ` (${customer.companyName})` : ''} with credit limit $${customer.creditLimit}`,
      changes: {
        after: customer.toObject(),
      },
    });

    res.status(201).json(customer);
  } catch (e) { next(e); }
});

// PUT /api/customers/:id - Update customer profile and credit limits (Strictly tenant-scoped)
router.put('/:id', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const data = updateCustomerSchema.parse(req.body);
    const customer = await findTenantCustomer(req.params.id, orgId);
    if (!customer) return res.status(404).json({ message: 'Customer not found' });

    const previousState = customer.toObject();
    const oldCreditLimit = customer.creditLimit;
    const sanitized = sanitizeTenantUpdate(data);

    Object.assign(customer, sanitized);
    await customer.save();

    // Specific audit for credit limit modification (FR-1.3 & FR-5.1)
    if (sanitized.creditLimit !== undefined && sanitized.creditLimit !== oldCreditLimit) {
      await logAudit({
        req,
        organizationId: orgId,
        action: 'CREDIT_LIMIT_CHANGED',
        entityType: 'Customer',
        entityId: customer._id,
        summary: `Credit limit for ${customer.name} changed from $${oldCreditLimit} to ${customer.creditLimit}`,
        changes: {
          before: { creditLimit: oldCreditLimit },
          after: { creditLimit: customer.creditLimit },
        },
      });
    }

    await logAudit({
      req,
      organizationId: orgId,
      action: 'CUSTOMER_UPDATED',
      entityType: 'Customer',
      entityId: customer._id,
      summary: `Updated profile details for customer: ${customer.name}`,
      changes: {
        before: previousState,
        after: customer.toObject(),
      },
    });

    res.json(customer);
  } catch (e) { next(e); }
});

// PATCH /api/customers/:id/credit-hold - Toggle credit hold status (Admin & Manager only) (Strictly tenant-scoped)
router.patch('/:id/credit-hold', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const { isOnCreditHold, reason } = creditHoldSchema.parse(req.body);
    const customer = await findTenantCustomer(req.params.id, orgId);
    if (!customer) return res.status(404).json({ message: 'Customer not found' });

    const previousHold = customer.isOnCreditHold;
    const previousReason = customer.creditHoldReason;

    customer.isOnCreditHold = isOnCreditHold;
    customer.creditHoldReason = isOnCreditHold ? (reason || 'Placed on hold by management') : '';
    await customer.save();

    await logAudit({
      req,
      organizationId: orgId,
      action: 'CREDIT_HOLD_TOGGLED',
      entityType: 'Customer',
      entityId: customer._id,
      summary: `Credit hold ${isOnCreditHold ? 'ENABLED' : 'RELEASED'} for customer ${customer.name}. Reason: ${customer.creditHoldReason || 'None provided'}`,
      changes: {
        before: { isOnCreditHold: previousHold, creditHoldReason: previousReason },
        after: { isOnCreditHold: customer.isOnCreditHold, creditHoldReason: customer.creditHoldReason },
      },
    });

    res.json({
      id: customer._id,
      name: customer.name,
      isOnCreditHold: customer.isOnCreditHold,
      creditHoldReason: customer.creditHoldReason,
      availableCredit: customer.availableCredit,
    });
  } catch (e) { next(e); }
});

// GET /api/customers/:id/audit-history - Customer specific audit history (Strictly tenant-scoped)
router.get('/:id/audit-history', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const customer = await findTenantCustomer(req.params.id, orgId);
    if (!customer) return res.status(404).json({ message: 'Customer not found' });

    const logs = await AuditLog.find({
      organizationId: orgId,
      entityType: 'Customer',
      entityId: customer._id,
    })
      .sort({ createdAt: -1 })
      .limit(50);

    res.json(logs);
  } catch (e) { next(e); }
});

// POST /api/customers/evaluate-holds - Run automated overdue invoice & credit threshold evaluation
router.post('/evaluate-holds', requireAuth, requireRole('admin', 'manager', 'accountant'), async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const evaluated = await evaluateCustomerOverdueCreditHolds(orgId, { req });
    res.json({
      success: true,
      message: `Evaluated customer accounts for overdue payment terms and credit limits.`,
      evaluated,
    });
  } catch (e) { next(e); }
});

export default router;
