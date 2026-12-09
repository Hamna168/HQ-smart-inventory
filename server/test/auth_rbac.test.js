import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';

describe('Authentication & Role-Based Access Control (RBAC)', () => {
  const JWT_SECRET = 'test_jwt_secret_key_minimum_32_characters_long_12345';

  it('should securely hash passwords and verify matching credentials', async () => {
    const rawPassword = 'WholesaleManager2026!';
    const hash = await bcrypt.hash(rawPassword, 10);

    assert.ok(hash !== rawPassword, 'Password must be hashed');
    assert.ok(hash.startsWith('$2b$') || hash.startsWith('$2a$'), 'Must use bcrypt format');

    const isValid = await bcrypt.compare(rawPassword, hash);
    assert.strictEqual(isValid, true, 'Valid password must compare successfully');

    const isInvalid = await bcrypt.compare('WrongPassword!', hash);
    assert.strictEqual(isInvalid, false, 'Invalid password must be rejected');
  });

  it('should sign and verify JWT tokens containing user identity and organizationId', () => {
    const userPayload = {
      sub: '66fa1234567890abcdef1234',
      role: 'admin',
      name: 'Muhammad Haris',
      email: 'admin@hq.com',
      organizationId: '66fa9876543210fedcba4321',
    };

    const token = jwt.sign(userPayload, JWT_SECRET, { expiresIn: '1h' });
    assert.ok(typeof token === 'string', 'Token must be a string');

    const decoded = jwt.verify(token, JWT_SECRET);
    assert.strictEqual(decoded.sub, userPayload.sub);
    assert.strictEqual(decoded.role, 'admin');
    assert.strictEqual(decoded.organizationId, userPayload.organizationId);
  });

  it('should enforce role normalization between aliases and canonical roles', () => {
    const ROLE_MAP = {
      admin: ['admin', 'Admin'],
      manager: ['manager', 'WarehouseManager', 'warehousemanager'],
      sales: ['sales', 'SalesRepresentative', 'salesrepresentative'],
      accountant: ['accountant', 'Accountant'],
    };

    function isRoleAllowed(userRole, allowedRoles) {
      return allowedRoles.some((r) => {
        if (r === userRole) return true;
        const aliases = ROLE_MAP[r] || [r];
        return aliases.includes(userRole);
      });
    }

    assert.strictEqual(isRoleAllowed('admin', ['admin']), true);
    assert.strictEqual(isRoleAllowed('WarehouseManager', ['manager']), true);
    assert.strictEqual(isRoleAllowed('salesrepresentative', ['sales']), true);
    assert.strictEqual(isRoleAllowed('sales', ['admin']), false, 'Sales rep cannot access admin routes');
  });
});
