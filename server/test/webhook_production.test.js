import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import app from '../src/app.js';

describe('Payment Gateway Webhook Verification & Incomplete Payload Rejection', () => {
  let server;
  let baseUrl;
  const WEBHOOK_SECRET = 'safepay_production_secret_32_characters_long_12345';

  before(async () => {
    process.env.SAFEPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;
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

  function signPayload(bodyString, secret = WEBHOOK_SECRET) {
    return crypto.createHmac('sha256', secret).update(bodyString).digest('hex');
  }

  it('should reject unsigned webhook requests with HTTP 401 Unauthorized', async () => {
    const payload = JSON.stringify({
      data: { token: 'track_test_123', ref: 'TXN-123', amount: 500, currency: 'PKR' },
    });

    const res = await fetch(`${baseUrl}/api/subscription/webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
    });

    assert.strictEqual(res.status, 401);
    const data = await res.json();
    assert.strictEqual(data.error, 'UNAUTHORIZED');
  });

  it('should reject forged/invalid HMAC signatures with HTTP 401 Unauthorized', async () => {
    const payload = JSON.stringify({
      data: { token: 'track_test_123', ref: 'TXN-123', amount: 500, currency: 'PKR' },
    });
    const forgedSig = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

    const res = await fetch(`${baseUrl}/api/subscription/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-sfpy-signature': forgedSig,
      },
      body: payload,
    });

    assert.strictEqual(res.status, 401);
    const data = await res.json();
    assert.strictEqual(data.error, 'INVALID_SIGNATURE');
  });

  it('should reject incomplete payload missing trackerToken with HTTP 400 Bad Request', async () => {
    const incompletePayload = JSON.stringify({
      data: {
        // missing token / trackerToken
        ref: 'TXN-NO-TRACKER',
        amount: 500,
        currency: 'PKR',
      },
    });

    const sig = signPayload(incompletePayload);
    const res = await fetch(`${baseUrl}/api/subscription/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-sfpy-signature': sig,
      },
      body: incompletePayload,
    });

    assert.strictEqual(res.status, 400);
    const data = await res.json();
    assert.strictEqual(data.error, 'BAD_REQUEST');
    assert.ok(data.message.includes('missing required trackerToken'));
  });

  it('should reject incomplete payload missing amount with HTTP 400 Bad Request', async () => {
    const incompletePayload = JSON.stringify({
      data: {
        token: 'track_test_no_amount',
        ref: 'TXN-NO-AMOUNT',
        // missing amount
        currency: 'PKR',
      },
    });

    const sig = signPayload(incompletePayload);
    const res = await fetch(`${baseUrl}/api/subscription/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-sfpy-signature': sig,
      },
      body: incompletePayload,
    });

    assert.strictEqual(res.status, 400);
    const data = await res.json();
    assert.strictEqual(data.error, 'BAD_REQUEST');
    assert.ok(data.message.includes('missing or invalid amount'));
  });

  it('should reject incomplete payload missing currency with HTTP 400 Bad Request', async () => {
    const incompletePayload = JSON.stringify({
      data: {
        token: 'track_test_no_currency',
        ref: 'TXN-NO-CURRENCY',
        amount: 500,
        // missing currency
      },
    });

    const sig = signPayload(incompletePayload);
    const res = await fetch(`${baseUrl}/api/subscription/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-sfpy-signature': sig,
      },
      body: incompletePayload,
    });

    assert.strictEqual(res.status, 400);
    const data = await res.json();
    assert.strictEqual(data.error, 'BAD_REQUEST');
    assert.ok(data.message.includes('missing required currency'));
  });

  it('should reject incomplete payload missing transactionReference with HTTP 400 Bad Request', async () => {
    const incompletePayload = JSON.stringify({
      data: {
        token: 'track_test_no_ref',
        // missing ref
        amount: 500,
        currency: 'PKR',
      },
    });

    const sig = signPayload(incompletePayload);
    const res = await fetch(`${baseUrl}/api/subscription/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-sfpy-signature': sig,
      },
      body: incompletePayload,
    });

    assert.strictEqual(res.status, 400);
    const data = await res.json();
    assert.strictEqual(data.error, 'BAD_REQUEST');
    assert.ok(data.message.includes('missing required transactionReference'));
  });
});
