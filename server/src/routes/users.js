import { Router } from 'express';
import bcrypt from 'bcrypt';
import { z } from 'zod';
import User from '../models/User.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { logAudit } from '../services/auditLogger.js';
import { getDefaultOrganization } from '../services/organizationService.js';

const router = Router();

const createUserSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  password: z.string().min(6),
  role: z.enum(['admin', 'manager', 'sales', 'accountant']),
});

// GET /api/users - List all staff accounts for tenant (Admin & Manager only)
router.get('/', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const users = await User.find({ organizationId: orgId }).select('-passwordHash').sort({ createdAt: -1 });
    res.json(users);
  } catch (e) { next(e); }
});

// POST /api/users - Create new user account (Admin only)
router.post('/', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const { name, email, password, role } = createUserSchema.parse(req.body);

    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(400).json({ message: 'User with this email already exists' });
    }

    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const passwordHash = await bcrypt.hash(password, 12);
    const newUser = await User.create({ name, email, passwordHash, role, organizationId: orgId });

    await logAudit({
      req,
      organizationId: orgId,
      action: 'USER_CREATED',
      entityType: 'User',
      entityId: newUser.id,
      summary: `Admin created user account ${name} (${role})`,
      changes: {
        after: { name, email, role, isActive: true },
      },
    });

    res.status(201).json({ id: newUser.id, name: newUser.name, email: newUser.email, role: newUser.role, isActive: newUser.isActive });
  } catch (e) { next(e); }
});

// PATCH /api/users/:id/status - Toggle active/inactive user status (Admin only, strictly tenant-scoped)
router.patch('/:id/status', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const user = await User.findOne({ _id: req.params.id, organizationId: orgId });
    if (!user) return res.status(404).json({ message: 'User not found' });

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

    res.json({ id: user.id, name: user.name, isActive: user.isActive });
  } catch (e) { next(e); }
});

export default router;