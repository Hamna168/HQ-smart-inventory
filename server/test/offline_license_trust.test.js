import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import app from '../src/app.js';
import {
  generateOfflineLicenseToken,
  applyOfflineLicenseKey,
} from '../src/services/subscriptionService.js';

describe('Offline License Authority & Organization Trust Boundary', () => {
  let server;
  let baseUrl;
  let vendorKeyPair;

  before(async () => {
    // Generate authoritative vendor RSA key pair for testing
    vendorKeyPair = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });

    process.env.VENDOR_PUBLIC_KEY = vendorKeyPair.publicKey;
    process.env.VENDOR_PRIVATE_KEY = vendorKeyPair.privateKey;

    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const port = server.address().port;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('should verify an authentic vendor RSA-signed license for the designated organization', async () => {
    const orgId = '66fa11112222333344445555';
    const tokenData = generateOfflineLicenseToken({
      organizationId: orgId,
      orgCode: 'TEST-CORP-PK',
      daysValid: 180,
      tier: 'ENTERPRISE_OFFLINE_LOCAL',
      privateKeyPem: vendorKeyPair.privateKey,
    });

    assert.ok(tokenData.licenseKey);
    const decoded = JSON.parse(Buffer.from(tokenData.licenseKey, 'base64').toString('utf-8'));
    assert.strictEqual(decoded.alg, 'RSA-SHA256');
    assert.strictEqual(decoded.orgId, orgId);
  });

  it('should strictly reject cross-organization license reuse', async () => {
    const victimOrgId = '66fa11112222333344445555';
    const attackerOrgId = '66fa99998888777766665555';

    // Vendor issues license strictly for victimOrgId
    const victimToken = generateOfflineLicenseToken({
      organizationId: victimOrgId,
      orgCode: 'LEGIT-ORG',
      daysValid: 365,
      privateKeyPem: vendorKeyPair.privateKey,
    });

    // Attacker organization attempts to apply victim's license key
    await assert.rejects(
      async () => {
        await applyOfflineLicenseKey({
          organizationId: attackerOrgId,
          licenseKey: victimToken.licenseKey,
          performedBy: 'attacker@evil.com',
        });
      },
      /Cross-organization license reuse forbidden/i
    );
  });

  it('should strictly reject expired licenses', async () => {
    const orgId = '66fa11112222333344445555';

    // Issue expired license
    const expiredPayload = {
      v: 2,
      orgId,
      orgCode: 'EXPIRED-CO',
      tier: 'ENTERPRISE_OFFLINE_LOCAL',
      issuedAt: new Date(Date.now() - 400 * 24 * 60 * 60 * 1000).toISOString(),
      licensedUntil: new Date(Date.now() - 35 * 24 * 60 * 60 * 1000).toISOString(),
      maxOfflineDays: 365,
    };

    const signer = crypto.createSign('SHA256');
    signer.update(JSON.stringify(expiredPayload));
    signer.end();
    const sig = signer.sign(vendorKeyPair.privateKey, 'base64');

    const expiredToken = Buffer.from(
      JSON.stringify({ ...expiredPayload, alg: 'RSA-SHA256', sig })
    ).toString('base64');

    await assert.rejects(
      async () => {
        await applyOfflineLicenseKey({
          organizationId: orgId,
          licenseKey: expiredToken,
          performedBy: 'admin@expired.com',
        });
      },
      /This license expired on/i
    );
  });

  it('should strictly reject tampered license payloads', async () => {
    const orgId = '66fa11112222333344445555';
    const legitimate = generateOfflineLicenseToken({
      organizationId: orgId,
      orgCode: 'ORIGINAL-CO',
      daysValid: 30,
      privateKeyPem: vendorKeyPair.privateKey,
    });

    const parsed = JSON.parse(Buffer.from(legitimate.licenseKey, 'base64').toString('utf-8'));
    // Tamper with the expiration date to try extending it 10 years
    parsed.licensedUntil = new Date(Date.now() + 3650 * 24 * 60 * 60 * 1000).toISOString();

    const tamperedKey = Buffer.from(JSON.stringify(parsed)).toString('base64');

    await assert.rejects(
      async () => {
        await applyOfflineLicenseKey({
          organizationId: orgId,
          licenseKey: tamperedKey,
          performedBy: 'admin@tamperer.com',
        });
      },
      /Cryptographic signature verification failed/i
    );
  });

  it('should confirm tenant cannot generate offline licenses via HTTP API (Route Removed)', async () => {
    // Calling POST /api/subscription/generate-offline-license should return 404 (route eliminated)
    const res = await fetch(`${baseUrl}/api/subscription/generate-offline-license`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ daysValid: 365 }),
    });

    assert.strictEqual(res.status, 404, 'Generate license endpoint must not exist in tenant application');
  });
});
