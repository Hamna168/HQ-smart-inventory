import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import app from '../src/app.js';

describe('Easypaisa Webhook Verification & Incomplete Payload Rejection', () => {
  let server;
  let baseUrl;
  const WEBHOOK_SECRET = 'easypaisa_production_secret_32_characters_long_12345';

  before(async () => {
    process.env.EASYPAISA_WEBHOOK_SECRET = WEBHOOK_SECRET;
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
      data: { token: 'ep_track_123', ref: 'TID-123', amount: 700, currency: 'PKR' },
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
      data: { token: 'ep_track_123', ref: 'TID-123', amount: 700, currency: 'PKR' },
    });
    const forgedSig = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

    const res = await fetch(`${baseUrl}/api/subscription/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-easypaisa-signature': forgedSig,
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
        ref: 'TID-NO-TRACKER',
        amount: 700,
        currency: 'PKR',
      },
    });

    const sig = signPayload(incompletePayload);
    const res = await fetch(`${baseUrl}/api/subscription/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-easypaisa-signature': sig,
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
        token: 'ep_test_no_amount',
        ref: 'TID-NO-AMOUNT',
        currency: 'PKR',
      },
    });

    const sig = signPayload(incompletePayload);
    const res = await fetch(`${baseUrl}/api/subscription/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-easypaisa-signature': sig,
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
        token: 'ep_test_no_currency',
        ref: 'TID-NO-CURRENCY',
        amount: 700,
      },
    });

    const sig = signPayload(incompletePayload);
    const res = await fetch(`${baseUrl}/api/subscription/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-easypaisa-signature': sig,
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
        token: 'ep_test_no_ref',
        amount: 700,
        currency: 'PKR',
      },
    });

    const sig = signPayload(incompletePayload);
    const res = await fetch(`${baseUrl}/api/subscription/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-easypaisa-signature': sig,
      },
      body: incompletePayload,
    });

    assert.strictEqual(res.status, 400);
    const data = await res.json();
    assert.strictEqual(data.error, 'BAD_REQUEST');
    assert.ok(data.message.includes('missing required transactionReference'));
  });
});
