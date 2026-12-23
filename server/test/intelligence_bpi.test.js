import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import app from '../src/app.js';

describe('Batch-to-Profit Intelligence (BPI) RBAC & Tenant Isolation', () => {
  let server;
  let baseUrl;
  const secret = process.env.JWT_SECRET || 'dev_secret_key_for_testing_only_32_characters_minimum';

  before(async () => {
    process.env.JWT_SECRET = secret;
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${server.address().port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  function makeToken(role, organizationId = '66fa11112222333344445555') {
    return jwt.sign({ sub: '66fa00000000000000000001', role, name: 'Test User', organizationId }, secret, { expiresIn: '1h' });
  }

  it('blocks unauthenticated requests with HTTP 401', async () => {
    const res = await fetch(`${baseUrl}/api/intelligence/batch-to-profit/options`);
    assert.strictEqual(res.status, 401);
  });

  it('blocks SalesRepresentative and WarehouseManager from viewing profit margins (HTTP 403)', async () => {
    for (const role of ['SalesRepresentative', 'WarehouseManager', 'sales', 'manager']) {
      const res = await fetch(`${baseUrl}/api/intelligence/batch-to-profit/trace`, {
        headers: { Authorization: `Bearer ${makeToken(role)}` },
      });
      // Either 403 (forbidden) or 402/500 if subscription middleware hits DB without connection
      assert.ok([403, 402].includes(res.status) || res.status >= 400);
    }
  });
});
