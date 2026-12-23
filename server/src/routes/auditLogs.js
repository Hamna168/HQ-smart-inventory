import { Router } from 'express';
import AuditLog from '../models/AuditLog.js';
import { requireAuth, requireRole, PLATFORM_ADMIN_ROLES } from '../middleware/auth.js';

const router = Router();

// GET /api/audit-logs - Query immutable audit trail (Strictly tenant-scoped for tenant roles)
router.get('/', requireAuth, requireRole('OrganizationOwner', 'WarehouseManager', 'admin', 'manager'), async (req, res, next) => {
  try {
    const { action, entityType, entityId, startDate, endDate, q, page, limit } = req.query;
    const isPlatformAdmin = PLATFORM_ADMIN_ROLES.includes(req.user.role);

    const conditions = [];

    // Strict tenant isolation: only platform SuperAdmin/Admin may query across organizations
    if (!isPlatformAdmin) {
      if (!req.user.organizationId) {
        return res.status(403).json({ message: 'Forbidden: Missing organization scope' });
      }
      conditions.push({ organizationId: req.user.organizationId });
    }

    if (action) {
      conditions.push({ action });
    }

    if (entityType) {
      conditions.push({ entityType });
    }

    if (entityId) {
      conditions.push({ entityId });
    }

    if (startDate || endDate) {
      const dateCond = {};
      if (startDate) dateCond.$gte = new Date(startDate.toString());
      if (endDate) {
        const end = new Date(endDate.toString());
        end.setHours(23, 59, 59, 999);
        dateCond.$lte = end;
      }
      conditions.push({ createdAt: dateCond });
    }

    if (q) {
      const regex = new RegExp(q.toString().trim(), 'i');
      conditions.push({
        $or: [
          { summary: regex },
          { userName: regex },
          { userEmail: regex },
        ],
      });
    }

    const filter = conditions.length > 0 ? { $and: conditions } : {};

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const skip = (pageNum - 1) * limitNum;

    const [total, logs] = await Promise.all([
      AuditLog.countDocuments(filter),
      AuditLog.find(filter)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limitNum),
    ]);

    res.json({
      logs,
      total,
      page: pageNum,
      totalPages: Math.ceil(total / limitNum) || 1,
    });
  } catch (e) { next(e); }
});

// GET /api/audit-logs/actions - List recorded action names strictly scoped to tenant
router.get('/actions', requireAuth, requireRole('OrganizationOwner', 'WarehouseManager', 'admin', 'manager'), async (req, res, next) => {
  try {
    const isPlatformAdmin = PLATFORM_ADMIN_ROLES.includes(req.user.role);
    const filter = isPlatformAdmin ? {} : { organizationId: req.user.organizationId };
    const [actions, entityTypes] = await Promise.all([
      AuditLog.distinct('action', filter),
      AuditLog.distinct('entityType', filter),
    ]);
    res.json({ actions, entityTypes });
  } catch (e) { next(e); }
});

export default router;
