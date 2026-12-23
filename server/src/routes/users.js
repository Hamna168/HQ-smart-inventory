import { Router } from 'express';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import User from '../models/User.js';
import { requireAuth, requireRole, PLATFORM_ADMIN_ROLES } from '../middleware/auth.js';
import { logAudit } from '../services/auditLogger.js';
import { getDefaultOrganization } from '../services/organizationService.js';

const router = Router();

// Strictly allowed staff roles for tenant user creation (one OrganizationOwner per org, created at signup)
const STAFF_ROLES = ['WarehouseManager', 'SalesRepresentative', 'Accountant'];
const FORBIDDEN_STAFF_ROLES = ['OrganizationOwner', 'organizationowner', 'Admin', 'admin', 'SuperAdmin', 'superadmin'];

const createUserSchema = z.object({
  name: z.string().trim().min(1, 'Name is required'),
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  role: z.enum(STAFF_ROLES, {
    errorMap: () => ({ message: 'Invalid role. Allowed staff roles: WarehouseManager, SalesRepresentative, Accountant.' }),
  }),
});

// GET /api/users - List staff accounts for tenant (OrganizationOwner, WarehouseManager, or Platform Admin)
router.get('/', requireAuth, requireRole('OrganizationOwner', 'WarehouseManager', 'admin'), async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const isPlatformAdmin = PLATFORM_ADMIN_ROLES.includes(req.user.role);
    const filter = { organizationId: orgId };
    if (!isPlatformAdmin) {
      filter.role = { $nin: ['SuperAdmin', 'Admin', 'admin'] };
    }
    const users = await User.find(filter).select('-passwordHash').sort({ createdAt: -1 });
    res.json(users);
  } catch (e) { next(e); }
});

// POST /api/users - Create new tenant staff account (blocks OrganizationOwner / Admin assignment with 403)
router.post('/', requireAuth, requireRole('OrganizationOwner', 'admin'), async (req, res, next) => {
  try {
    const requestedRole = String(req.body?.role || '').trim();
    if (FORBIDDEN_STAFF_ROLES.includes(requestedRole)) {
      return res.status(403).json({
        message: 'Forbidden: Cannot create OrganizationOwner or Admin accounts via staff management. Allowed roles: SalesRepresentative, WarehouseManager, Accountant.',
      });
    }

    const { name, email, password, role } = createUserSchema.parse(req.body);
    const normalizedEmail = email.toLowerCase();

    const existingUser = await User.findOne({ email: normalizedEmail });
    if (existingUser) {
      return res.status(409).json({ message: 'User with this email already exists' });
    }

    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const passwordHash = await bcrypt.hash(password, 12);
    const newUser = await User.create({
      name,
      email: normalizedEmail,
      passwordHash,
      role,
      organizationId: orgId,
    });

    await logAudit({
      req,
      organizationId: orgId,
      action: 'USER_CREATED',
      entityType: 'User',
      entityId: newUser.id,
      summary: `${req.user.name || 'Owner'} created staff account ${name} (${role})`,
      changes: {
        after: { name, email: normalizedEmail, role, isActive: true },
      },
    });

    res.status(201).json({
      id: newUser.id,
      _id: newUser._id,
      name: newUser.name,
      email: newUser.email,
      role: newUser.role,
      isActive: newUser.isActive,
    });
  } catch (e) { next(e); }
});

// PATCH /api/users/:id/status - Toggle active/inactive user status (strictly tenant-scoped)
router.patch('/:id/status', requireAuth, requireRole('OrganizationOwner', 'admin'), async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const user = await User.findOne({ _id: req.params.id, organizationId: orgId });
    if (!user) return res.status(404).json({ message: 'User not found' });

    const isPlatformAdmin = PLATFORM_ADMIN_ROLES.includes(req.user.role);
    if (!isPlatformAdmin && PLATFORM_ADMIN_ROLES.includes(user.role)) {
      return res.status(403).json({ message: 'Forbidden: Cannot modify a platform administrator account' });
    }

    const previousStatus = user.isActive;
    user.isActive = !user.isActive;
    await user.save();

    await logAudit({
      req,
      organizationId: user.organizationId,
      action: 'USER_STATUS_TOGGLED',
      entityType: 'User',
      entityId: user.id,
      summary: `User ${user.name} active status changed from ${previousStatus} to ${user.isActive}`,
      changes: {
        before: { isActive: previousStatus },
        after: { isActive: user.isActive },
      },
    });

    res.json({ id: user.id, _id: user._id, name: user.name, isActive: user.isActive });
  } catch (e) { next(e); }
});

export default router;
