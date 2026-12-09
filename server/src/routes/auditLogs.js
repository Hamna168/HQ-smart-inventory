import { Router } from 'express';
import AuditLog from '../models/AuditLog.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();

// GET /api/audit-logs - Query immutable audit trail (Admin & Manager only)
router.get('/', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  try {
    const { action, entityType, entityId, startDate, endDate, q, page, limit } = req.query;

    const filter = {};

    if (req.user.organizationId) {
      filter.$or = [
        { organization: req.user.organizationId },
        { organization: null },
      ];
    }

    if (action) {
      filter.action = action;
    }

    if (entityType) {
      filter.entityType = entityType;
    }

    if (entityId) {
      filter.entityId = entityId;
    }

    if (startDate || endDate) {
      filter.createdAt = {};
      if (startDate) filter.createdAt.$gte = new Date(startDate.toString());
      if (endDate) {
        const end = new Date(endDate.toString());
        end.setHours(23, 59, 59, 999);
        filter.createdAt.$lte = end;
      }
    }

    if (q) {
      const regex = new RegExp(q.toString().trim(), 'i');
      filter.$or = [
        { summary: regex },
        { userName: regex },
        { userEmail: regex },
      ];
    }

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

// GET /api/audit-logs/actions - List all recorded action names for filter dropdowns
router.get('/actions', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  try {
    const actions = await AuditLog.distinct('action');
    const entityTypes = await AuditLog.distinct('entityType');
    res.json({ actions, entityTypes });
  } catch (e) { next(e); }
});

export default router;
