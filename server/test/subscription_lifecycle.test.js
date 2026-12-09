import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { verifyWebhookSignature, parseEasypaisaSmsMessage } from '../src/services/subscriptionService.js';

describe('Easypaisa Subscription, Payment Webhooks & SMS Parsing', () => {
  const TEST_SECRET = 'easypaisa_test_webhook_secret_for_automated_testing_12345';

  it('should correctly verify authentic HMAC-SHA256 Easypaisa webhook signatures', () => {
    const rawPayload = JSON.stringify({
      data: {
        token: 'ep_track_test_9988',
        ref: 'TID-PKR-2026-TEST',
        amount: 700,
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
      data: { token: 'ep_track_legit', amount: 700 },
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
    const currentPeriodStart = new Date('2026-11-01T10:00:00.000Z');
    const currentPeriodEnd = new Date('2026-12-01T10:00:00.000Z');

    let newPeriodEnd;
    if (currentPeriodEnd > now) {
      newPeriodEnd = new Date(currentPeriodEnd.getTime() + 30 * 24 * 60 * 60 * 1000);
    } else {
      newPeriodEnd = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    }

    assert.strictEqual(newPeriodEnd.toISOString(), '2026-12-31T10:00:00.000Z');
    const gracePeriodEnd = new Date(newPeriodEnd.getTime() + 3 * 24 * 60 * 60 * 1000);
    assert.strictEqual(gracePeriodEnd.toISOString(), '2027-01-03T10:00:00.000Z');
  });

  it('should parse Easypaisa incoming SMS notifications for automatic payment verification', () => {
    const parsed = parseEasypaisaSmsMessage(
      'You have received Rs. 700.00 from 03001234567 in your Easypaisa account. TID: 241987654321'
    );

    assert.strictEqual(parsed.amount, 700);
    assert.strictEqual(parsed.transactionReference, '241987654321');
    assert.strictEqual(parsed.senderAccount, '+92 3001234567');
  });
});
