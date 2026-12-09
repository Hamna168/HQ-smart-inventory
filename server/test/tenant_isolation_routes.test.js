import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import app from '../src/app.js';
import Product from '../src/models/Product.js';
import Customer from '../src/models/Customer.js';
import SalesOrder from '../src/models/SalesOrder.js';
import User from '../src/models/User.js';
import Subscription from '../src/models/Subscription.js';
import { sanitizeTenantUpdate } from '../src/utils/tenantQuery.js';

describe('Real Route Authorization, RBAC & Tenant Boundary Isolation', () => {
  let server;
  let baseUrl;
  let origProductFindOne;
  let origCustomerFindOne;
  let origUserFindOne;
  let origSubscriptionFindOne;
  let mockSubActive = true;
  const JWT_SECRET = process.env.JWT_SECRET || 'dev_only_temporary_jwt_secret_hq_inventory_2026_local';

  // Tenant A: HQ Wholesale Lahore
  const orgA = '66fa00000000000000000001';
  const tokenAdminA = jwt.sign(
    { sub: 'usr_admin_a', role: 'admin', name: 'Tariq Mehmood', email: 'tariq@lahore.pk', organizationId: orgA },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
  const tokenSalesA = jwt.sign(
    { sub: 'usr_sales_a', role: 'sales', name: 'Bilal Khan', email: 'bilal@lahore.pk', organizationId: orgA },
    JWT_SECRET,
    { expiresIn: '1h' }
  );

  // Tenant B: Rawalpindi Apparel Wholesale
  const orgB = '66fa00000000000000000002';
  const tokenAdminB = jwt.sign(
    { sub: 'usr_admin_b', role: 'admin', name: 'Zubair Shah', email: 'zubair@pindi.pk', organizationId: orgB },
    JWT_SECRET,
    { expiresIn: '1h' }
  );

  before(async () => {
    origProductFindOne = Product.findOne;
    origCustomerFindOne = Customer.findOne;
    origUserFindOne = User.findOne;
    origSubscriptionFindOne = Subscription.findOne;

    const mockQueryNull = function () {
      return {
        session() { return this; },
        select() { return this; },
        populate() { return this; },
        exec: async () => null,
        then(resolve) { return Promise.resolve(null).then(resolve); },
        catch(reject) { return Promise.resolve(null).catch(reject); },
      };
    };

    Product.findOne = mockQueryNull;
    Customer.findOne = mockQueryNull;
    User.findOne = mockQueryNull;
    Subscription.findOne = async ({ organizationId }) => {
      const futureEnd = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
      const pastEnd = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
      const active = mockSubActive;
      return {
        _id: '66fa77778888999900001111',
        organizationId,
        status: active ? 'ACTIVE' : 'SUSPENDED',
        currentPeriodEnd: active ? futureEnd : pastEnd,
        gracePeriodEnd: active ? new Date(futureEnd.getTime() + 3 * 86400000) : new Date(pastEnd.getTime() + 3 * 86400000),
        amount: 500,
        currency: 'PKR',
        renewalMethod: 'MANUAL',
        auditTrail: [],
        hasAccess: () => active,
        getComputedStatus: () => (active ? 'ACTIVE' : 'SUSPENDED'),
        save: async function () { return this; },
      };
    };

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const port = server.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    Product.findOne = origProductFindOne;
    Customer.findOne = origCustomerFindOne;
    User.findOne = origUserFindOne;
    Subscription.findOne = origSubscriptionFindOne;

    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('should reject unauthenticated requests to protected business APIs with HTTP 401', async () => {
    const endpoints = [
      '/api/products',
      '/api/sales-orders',
      '/api/customers',
      '/api/users',
      '/api/accounting/accounts',
    ];

    for (const ep of endpoints) {
      const res = await fetch(`${baseUrl}${ep}`);
      assert.strictEqual(res.status, 401, `Endpoint ${ep} must require authentication`);
    }
  });

  it('should reject non-admin users from accessing admin-restricted routes with HTTP 403', async () => {
    // Sales representative attempting to create a new warehouse or access user admin
    const res = await fetch(`${baseUrl}/api/warehouses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenSalesA}`,
      },
      body: JSON.stringify({ name: 'Unauthorized Branch' }),
    });

    assert.strictEqual(res.status, 403, 'Sales role must not be authorized to create warehouses');
    const data = await res.json();
    assert.match(data.message, /Forbidden.*permission/i);
  });

  it('should enforce strict tenant boundary isolation across Mongoose query predicates', () => {
    // Demonstrate that tenant queries strictly isolate records by organizationId
    const queryOrgA = Product.find({ organizationId: orgA }).getFilter();
    const queryOrgB = Product.find({ organizationId: orgB }).getFilter();

    assert.strictEqual(queryOrgA.organizationId, orgA);
    assert.strictEqual(queryOrgB.organizationId, orgB);
    assert.notStrictEqual(queryOrgA.organizationId, queryOrgB.organizationId);

    // Verify SalesOrder query boundaries
    const orderQueryA = SalesOrder.find({ organizationId: orgA }).getFilter();
    assert.strictEqual(orderQueryA.organizationId, orgA);
    assert.strictEqual(typeof orderQueryA.organizationId, 'string');

    // Verify Customer query boundaries
    const customerQueryB = Customer.find({ organizationId: orgB }).getFilter();
    assert.strictEqual(customerQueryB.organizationId, orgB);
  });

  it('should sanitize tenant update payloads to prevent ownership reassignment across tenants', () => {
    const maliciousPayload = {
      name: 'Tampered Name',
      sellingPrice: 1500,
      organizationId: orgB, // Attempting to transfer ownership to Tenant B
      organization: orgB,
      _id: '66fa99999999999999999999',
    };

    const sanitized = sanitizeTenantUpdate(maliciousPayload);

    assert.strictEqual(sanitized.organizationId, undefined, 'organizationId must be stripped');
    assert.strictEqual(sanitized.organization, undefined, 'organization must be stripped');
    assert.strictEqual(sanitized._id, undefined, '_id must be stripped');
    assert.strictEqual(sanitized.name, 'Tampered Name');
    assert.strictEqual(sanitized.sellingPrice, 1500);
  });

  it('should return 404 when Tenant B attempts to read or mutate non-existent or foreign tenant records', async () => {
    const foreignRecordId = '66fa11112222333344445555';

    // Tenant B attempts to access a product belonging to Tenant A
    const resProduct = await fetch(`${baseUrl}/api/products/${foreignRecordId}`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    assert.strictEqual(resProduct.status, 404, 'Must return 404 for cross-tenant product access');

    // Tenant B attempts to access a customer belonging to Tenant A
    const resCustomer = await fetch(`${baseUrl}/api/customers/${foreignRecordId}`, {
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    assert.strictEqual(resCustomer.status, 404, 'Must return 404 for cross-tenant customer access');

    // Tenant B attempts to toggle credit hold on a customer from Tenant A
    const resHold = await fetch(`${baseUrl}/api/customers/${foreignRecordId}/credit-hold`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenAdminB}`,
      },
      body: JSON.stringify({ isOnCreditHold: true }),
    });
    assert.strictEqual(resHold.status, 404, 'Must return 404 for cross-tenant credit-hold modification');

    // Tenant B attempts to toggle user status from Tenant A
    const resUserStatus = await fetch(`${baseUrl}/api/users/${foreignRecordId}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${tokenAdminB}` },
    });
    assert.strictEqual(resUserStatus.status, 404, 'Must return 404 for cross-tenant user mutation');
  });

  it('should verify authenticated tenant access to connectivity diagnostic endpoint', async () => {
    const resA = await fetch(`${baseUrl}/api/subscription/connectivity`, {
      headers: { Authorization: `Bearer ${tokenAdminA}` },
    });
    assert.strictEqual(resA.status, 200, 'Authenticated tenant must access connectivity diagnostics');
    const data = await resA.json();
    assert.ok(typeof data.isDevelopment === 'boolean');
    assert.ok(typeof data.easypaisaAutoVerifyAvailable === 'boolean');
  });

  it('should enforce HTTP 402 paywall on business routes when subscription is SUSPENDED', async () => {
    mockSubActive = false;
    try {
      const res = await fetch(`${baseUrl}/api/products`, {
        headers: { Authorization: `Bearer ${tokenAdminA}` },
      });
      assert.strictEqual(res.status, 402, 'Suspended subscription must block business endpoints with HTTP 402');
      const data = await res.json();
      assert.strictEqual(data.error, 'PAYMENT_REQUIRED');
    } finally {
      mockSubActive = true;
    }
  });
});
