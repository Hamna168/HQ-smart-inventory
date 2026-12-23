import jwt from 'jsonwebtoken';

// Tenant-assignable roles (Platform Admin / SuperAdmin is strictly reserved for the platform owner)
export const TENANT_ROLES = [
  'OrganizationOwner',
  'WarehouseManager',
  'SalesRepresentative',
  'Accountant',
];

export const PLATFORM_ADMIN_ROLES = ['SuperAdmin', 'Admin', 'admin'];

export function requireAuth(req, res, next) {
  try {
    const authHeader = req.headers.authorization || req.headers.Authorization;
    const bearerToken = authHeader && typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
      ? authHeader.slice(7).trim()
      : null;
    const token = req.cookies?.token || bearerToken;
    if (!token) {
      return res.status(401).json({ message: 'Not authenticated' });
    }

    const payload = jwt.verify(token, process.env.JWT_SECRET);
    req.user = {
      id: payload.sub,
      role: payload.role,
      name: payload.name,
      email: payload.email,
      organizationId: payload.organizationId,
    };
    next();
  } catch {
    res.status(401).json({ message: 'Not authenticated or token expired' });
  }
}

// Normalizer mapping between canonical SRS roles, tenant roles, and legacy lowercase aliases
const ROLE_MAP = {
  admin: ['admin', 'Admin', 'SuperAdmin', 'OrganizationOwner'],
  Admin: ['admin', 'Admin', 'SuperAdmin', 'OrganizationOwner'],
  SuperAdmin: ['SuperAdmin'],
  OrganizationOwner: ['OrganizationOwner', 'SuperAdmin', 'Admin', 'admin'],
  manager: ['manager', 'WarehouseManager', 'warehousemanager'],
  WarehouseManager: ['manager', 'WarehouseManager', 'warehousemanager'],
  sales: ['sales', 'SalesRepresentative', 'salesrepresentative'],
  SalesRepresentative: ['sales', 'SalesRepresentative', 'salesrepresentative'],
  accountant: ['accountant', 'Accountant'],
  Accountant: ['accountant', 'Accountant'],
};

export const requireRole = (...roles) => (req, res, next) => {
  if (!req.user || !req.user.role) {
    return res.status(401).json({ message: 'Not authenticated' });
  }

  const userRole = req.user.role;
  const isAllowed = roles.some((r) => {
    if (r === userRole) return true;
    const aliases = ROLE_MAP[r] || [r];
    return aliases.includes(userRole);
  });

  if (isAllowed) {
    return next();
  }

  return res.status(403).json({ message: 'Forbidden: Insufficient role permissions' });
};

/**
 * Strictly restricts access to the platform owner (SuperAdmin / legacy Admin).
 * Tenant OrganizationOwner accounts are explicitly denied.
 */
export function requirePlatformAdmin(req, res, next) {
  if (!req.user || !req.user.role) {
    return res.status(401).json({ message: 'Not authenticated' });
  }
  if (PLATFORM_ADMIN_ROLES.includes(req.user.role)) {
    return next();
  }
  return res.status(403).json({ message: 'Forbidden: Platform SuperAdmin privileges required' });
}

export default {
  requireAuth,
  requireRole,
  requirePlatformAdmin,
  TENANT_ROLES,
  PLATFORM_ADMIN_ROLES,
};
