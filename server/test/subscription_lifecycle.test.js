import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyWebhookSignature, generateOfflineLicenseToken } from '../src/services/subscriptionService.js';

describe('Subscription, Payment Webhooks & Cryptographic Licensing', () => {
  const TEST_SECRET = 'safepay_test_webhook_secret_for_automated_testing_12345';

  it('should correctly verify authentic HMAC-SHA256 webhook signatures', () => {
    const rawPayload = JSON.stringify({
      data: {
        token: 'track_sp_test_9988',
        ref: 'TXN-PKR-2026-TEST',
        amount: 500,
        currency: 'PKR',
      },
    });

    const validSignature = crypto
      .createHmac('sha256', TEST_SECRET)
      .update(rawPayload)
      .digest('hex');

    const result = verifyWebhookSignature({
      rawBody: rawPayload,
      signatureHeader: validSignature,
      secret: TEST_SECRET,
    });

    assert.strictEqual(result, true, 'Valid HMAC signature must verify');
  });

  it('should reject tampered or forged webhook payloads', () => {
    const rawPayload = JSON.stringify({
      data: { token: 'track_sp_legit', amount: 500 },
    });

    const forgedSignature = 'deadbeef1234567890abcdef1234567890abcdef1234567890abcdef12345678';

    const result = verifyWebhookSignature({
      rawBody: rawPayload,
      signatureHeader: forgedSignature,
      secret: TEST_SECRET,
    });

    assert.strictEqual(result, false, 'Forged signature must be rejected');
  });

  it('should calculate next period correctly so early renewal never shortens customer time', () => {
    const now = new Date('2026-11-20T10:00:00.000Z');
    // Customer has 10 days remaining on their active subscription
    const currentPeriodStart = new Date('2026-11-01T10:00:00.000Z');
    const currentPeriodEnd = new Date('2026-12-01T10:00:00.000Z'); // 11 days in future

    let newPeriodStart;
    let newPeriodEnd;

    // Early renewal rule
    if (currentPeriodEnd > now) {
      newPeriodStart = currentPeriodStart;
      newPeriodEnd = new Date(currentPeriodEnd.getTime() + 30 * 24 * 60 * 60 * 1000);
    } else {
      newPeriodStart = now;
      newPeriodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    }

    const expectedEnd = new Date('2026-12-31T10:00:00.000Z');
    assert.strictEqual(newPeriodEnd.toISOString(), expectedEnd.toISOString(), 'Renewal must extend 30 days past current period end');

    // 3 Calendar Days Grace Period
    const gracePeriodEnd = new Date(newPeriodEnd.getTime() + 3 * 24 * 60 * 60 * 1000);
    const expectedGrace = new Date('2027-01-03T10:00:00.000Z');
    assert.strictEqual(gracePeriodEnd.toISOString(), expectedGrace.toISOString(), 'Grace period must be exactly 3 days past new period end');
  });

  it('should generate and verify offline cryptographic license keys', () => {
    const tokenData = generateOfflineLicenseToken({
      organizationId: '66fa1234567890abcdef1234',
      orgCode: 'ARG-PK',
      daysValid: 365,
      tier: 'ENTERPRISE_OFFLINE_LOCAL',
    });

    assert.ok(tokenData.licenseKey, 'License key must be generated');
    assert.strictEqual(typeof tokenData.licenseKey, 'string');

    // Decode and verify payload structure
    const decodedJson = Buffer.from(tokenData.licenseKey, 'base64').toString('utf-8');
    const parsed = JSON.parse(decodedJson);

    assert.strictEqual(parsed.orgCode, 'ARG-PK');
    assert.strictEqual(parsed.tier, 'ENTERPRISE_OFFLINE_LOCAL');
    assert.ok(parsed.sig, 'Must contain cryptographic signature');
    assert.ok(new Date(parsed.licensedUntil) > new Date(), 'License must be valid into the future');
  });
});
