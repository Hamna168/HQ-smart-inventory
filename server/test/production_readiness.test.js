import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import app from '../src/app.js';
import Subscription from '../src/models/Subscription.js';
import SubscriptionPayment from '../src/models/SubscriptionPayment.js';
import EasypaisaReceipt from '../src/models/EasypaisaReceipt.js';
import {
  SUBSCRIPTION_PLANS,
  getEasypaisaMerchantAccount,
  submitEasypaisaPayment,
  verifyEasypaisaPayment,
  ingestEasypaisaReceipt,
  resolvePlan,
} from '../src/services/subscriptionService.js';
import { sanitizeInput } from '../src/middleware/sanitize.js';

describe('Production Deployment Readiness: Plans, Easypaisa Auto-Verification & Security', () => {
  const originalReadyState = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
  let server;

  afterEach(async () => {
    if (originalReadyState) {
      Object.defineProperty(mongoose.connection, 'readyState', originalReadyState);
    }
    if (server) {
      await new Promise((resolve) => server.close(resolve));
      server = null;
    }
  });

  it('should compute TRIAL access, 3-day GRACE_PERIOD, and SUSPENDED state accurately', () => {
    const now = Date.now();
    const activeTrial = new Subscription({
      organizationId: new mongoose.Types.ObjectId(),
      status: 'TRIAL',
      currentPeriodStart: new Date(now - 2 * 86400000),
      currentPeriodEnd: new Date(now + 12 * 86400000),
      gracePeriodEnd: new Date(now + 15 * 86400000),
    });
    assert.strictEqual(activeTrial.hasAccess(), true);
    assert.strictEqual(activeTrial.getComputedStatus(), 'TRIAL');

    const graceTrial = new Subscription({
      organizationId: new mongoose.Types.ObjectId(),
      status: 'TRIAL',
      currentPeriodStart: new Date(now - 15 * 86400000),
      currentPeriodEnd: new Date(now - 1 * 86400000),
      gracePeriodEnd: new Date(now + 2 * 86400000),
    });
    assert.strictEqual(graceTrial.hasAccess(), true);
    assert.strictEqual(graceTrial.getComputedStatus(), 'GRACE_PERIOD');

    const expiredTrial = new Subscription({
      organizationId: new mongoose.Types.ObjectId(),
      status: 'TRIAL',
      currentPeriodStart: new Date(now - 20 * 86400000),
      currentPeriodEnd: new Date(now - 6 * 86400000),
      gracePeriodEnd: new Date(now - 3 * 86400000),
    });
    assert.strictEqual(expiredTrial.hasAccess(), false);
    assert.strictEqual(expiredTrial.getComputedStatus(), 'SUSPENDED');
  });

  it('should enforce Starter PKR 500 and mark Growth (PKR 700) and Enterprise as Coming Soon', async () => {
    assert.strictEqual(SUBSCRIPTION_PLANS.STARTER.pricePKR, 500);
    assert.strictEqual(SUBSCRIPTION_PLANS.STARTER.available, true);

    assert.strictEqual(SUBSCRIPTION_PLANS.GROWTH.pricePKR, 700);
    assert.strictEqual(SUBSCRIPTION_PLANS.GROWTH.available, false);
    assert.strictEqual(SUBSCRIPTION_PLANS.GROWTH.comingSoon, true);

    assert.strictEqual(SUBSCRIPTION_PLANS.ENTERPRISE.available, false);
    assert.strictEqual(SUBSCRIPTION_PLANS.ENTERPRISE.comingSoon, true);

    assert.strictEqual(resolvePlan('STARTER').id, 'STARTER_WHOLESALE_MONTHLY');
    assert.strictEqual(resolvePlan('GROWTH').tier, 'STARTER');
    assert.strictEqual(resolvePlan('ENTERPRISE').tier, 'STARTER');
    assert.strictEqual(resolvePlan('UNKNOWN_TIER').tier, 'STARTER');

    await assert.rejects(
      () => submitEasypaisaPayment({
        organizationId: new mongoose.Types.ObjectId(),
        planTier: 'GROWTH',
        transactionReference: 'EP-GRW-123456',
      }),
      /coming soon/i
    );

    await assert.rejects(
      () => submitEasypaisaPayment({
        organizationId: new mongoose.Types.ObjectId(),
        planTier: 'ENTERPRISE',
        transactionReference: 'EP-ENT-123456',
      }),
      /coming soon/i
    );
  });

  it('should report HTTP 503 on /api/health when MongoDB is disconnected and HTTP 200 when connected', async () => {
    await new Promise((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    const port = server.address().port;

    Object.defineProperty(mongoose.connection, 'readyState', { value: 0, configurable: true });
    const resDown = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.strictEqual(resDown.status, 503);
    const downBody = await resDown.json();
    assert.strictEqual(downBody.ok, false);
    assert.strictEqual(downBody.database, 'disconnected');

    Object.defineProperty(mongoose.connection, 'readyState', { value: 1, configurable: true });
    const resUp = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.strictEqual(resUp.status, 200);
    const upBody = await resUp.json();
    assert.strictEqual(upBody.ok, true);
    assert.strictEqual(upBody.database, 'connected');
  });

  it('should configure Easypaisa Pay to +92 3319300535 and automatically verify Starter PKR 500 payments', async () => {
    const merchant = getEasypaisaMerchantAccount();
    assert.strictEqual(merchant.provider, 'EASYPAISA');
    assert.strictEqual(merchant.accountNumber, '+92 3319300535');

    const origSubFindOne = Subscription.findOne;
    const origSubFindById = Subscription.findById;
    const origPayFindOne = SubscriptionPayment.findOne;
    const origPayCreate = SubscriptionPayment.create;
    const origReceiptFindOne = EasypaisaReceipt.findOne;

    const orgId = new mongoose.Types.ObjectId();
    const subId = new mongoose.Types.ObjectId();
    let createdDoc = null;
    let savedSub = null;
    let receiptSaved = false;

    const mockSub = {
      _id: subId,
      organizationId: orgId,
      planTier: 'STARTER',
      status: 'TRIAL',
      amount: 500,
      currentPeriodEnd: new Date(Date.now() + 86400000),
      gracePeriodEnd: new Date(Date.now() + 4 * 86400000),
      auditTrail: [],
      save: async function () { savedSub = this; return this; },
    };

    const mockReceipt = {
      _id: new mongoose.Types.ObjectId(),
      transactionReference: 'EP-TID-500-AUTO',
      amount: 500,
      currency: 'PKR',
      receiverAccount: '+92 3319300535',
      senderAccount: '+92 3001234567',
      source: 'SMS_FORWARDER',
      consumed: false,
      save: async function () { receiptSaved = true; return this; },
    };

    Subscription.findOne = async () => mockSub;
    Subscription.findById = async () => mockSub;
    SubscriptionPayment.findOne = async (q) => {
      if (q?.$or && createdDoc) return createdDoc;
      return null;
    };
    SubscriptionPayment.create = async (doc) => {
      createdDoc = {
        _id: new mongoose.Types.ObjectId(),
        ...doc,
        save: async function () { return this; },
      };
      return createdDoc;
    };
    EasypaisaReceipt.findOne = async () => mockReceipt;

    try {
      const result = await submitEasypaisaPayment({
        organizationId: orgId,
        planTier: 'STARTER',
        transactionReference: 'EP-TID-500-AUTO',
        senderAccount: '+92 300 1234567',
      });

      assert.strictEqual(result.amount, 500);
      assert.strictEqual(result.easypaisaAccount.accountNumber, '+92 3319300535');
      assert.strictEqual(result.autoVerified, true);
      assert.strictEqual(result.status, 'SUCCESS');
      assert.strictEqual(receiptSaved, true);
      assert.strictEqual(mockReceipt.consumed, true);
      assert.strictEqual(savedSub.status, 'ACTIVE');
      assert.strictEqual(savedSub.amount, 500);

      // Verify operator fallback & ingest helper exports remain functional
      assert.strictEqual(typeof verifyEasypaisaPayment, 'function');
      assert.strictEqual(typeof ingestEasypaisaReceipt, 'function');
    } finally {
      Subscription.findOne = origSubFindOne;
      Subscription.findById = origSubFindById;
      SubscriptionPayment.findOne = origPayFindOne;
      SubscriptionPayment.create = origPayCreate;
      EasypaisaReceipt.findOne = origReceiptFindOne;
    }
  });

  it('should persist sanitized req.query keys on Express 5 getter-backed requests', () => {
    const fakeReq = {
      body: { name: 'Valid', $where: 'malicious' },
      params: { id: '123' },
    };
    Object.defineProperty(fakeReq, 'query', {
      get() {
        return { search: 'shirt', $ne: '1', 'nested.key': 'bad' };
      },
      configurable: true,
    });

    let nextCalled = false;
    sanitizeInput(fakeReq, {}, () => { nextCalled = true; });

    assert.strictEqual(nextCalled, true);
    assert.strictEqual(fakeReq.body.$where, undefined);
    assert.strictEqual(fakeReq.query.search, 'shirt');
    assert.strictEqual(fakeReq.query.$ne, undefined);
    assert.strictEqual(fakeReq.query['nested.key'], undefined);
  });
});
