import jwt from 'jsonwebtoken';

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

// Normalizer mapping between canonical SRS roles and lowercase aliases
const ROLE_MAP = {
  admin: ['admin', 'Admin'],
  manager: ['manager', 'WarehouseManager', 'warehousemanager'],
  sales: ['sales', 'SalesRepresentative', 'salesrepresentative'],
  accountant: ['accountant', 'Accountant'],
  Admin: ['admin', 'Admin'],
  WarehouseManager: ['manager', 'WarehouseManager', 'warehousemanager'],
  SalesRepresentative: ['sales', 'SalesRepresentative', 'salesrepresentative'],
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

export default { requireAuth, requireRole };
