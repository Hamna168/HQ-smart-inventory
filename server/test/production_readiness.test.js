import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import app from '../src/app.js';
import Subscription from '../src/models/Subscription.js';
import {
  SUBSCRIPTION_PLANS,
  getEasypaisaMerchantAccount,
  submitEasypaisaPayment,
  verifyEasypaisaPayment,
  resolvePlan,
  createCheckoutSession,
} from '../src/services/subscriptionService.js';
import SubscriptionPayment from '../src/models/SubscriptionPayment.js';
import { sanitizeInput } from '../src/middleware/sanitize.js';

describe('Production Deployment Readiness: Trial Lifecycle, Plans, Health & Checkout', () => {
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

  it('should resolve multi-tier PKR pricing plans accurately', () => {
    assert.strictEqual(SUBSCRIPTION_PLANS.STARTER.pricePKR, 500);
    assert.strictEqual(SUBSCRIPTION_PLANS.GROWTH.pricePKR, 5000);
    assert.strictEqual(SUBSCRIPTION_PLANS.ENTERPRISE.pricePKR, 15000);

    assert.strictEqual(resolvePlan('GROWTH').id, 'GROWTH_WHOLESALE_MONTHLY');
    assert.strictEqual(resolvePlan('UNKNOWN_TIER').tier, 'STARTER');
  });

  it('should fail closed on production checkout if SAFEPAY_API_KEY is missing', async () => {
    const origNodeEnv = process.env.NODE_ENV;
    const origApiKey = process.env.SAFEPAY_API_KEY;
    const origOffline = process.env.OFFLINE_MODE;
    const origMock = process.env.MOCK_PAYMENT_GATEWAY;
    const origFindOne = Subscription.findOne;

    process.env.NODE_ENV = 'production';
    delete process.env.SAFEPAY_API_KEY;
    delete process.env.OFFLINE_MODE;
    delete process.env.MOCK_PAYMENT_GATEWAY;

    Subscription.findOne = async ({ organizationId }) => ({
      _id: new mongoose.Types.ObjectId(),
      organizationId,
      planTier: 'STARTER',
      status: 'TRIAL',
      amount: 500,
      currentPeriodEnd: new Date(Date.now() + 86400000),
      gracePeriodEnd: new Date(Date.now() + 4 * 86400000),
      auditTrail: [],
      save: async function () { return this; },
    });

    try {
      await assert.rejects(
        () => createCheckoutSession({ organizationId: new mongoose.Types.ObjectId(), renewalMethod: 'MANUAL' }),
        /SAFEPAY_API_KEY is required in production/i
      );
    } finally {
      process.env.NODE_ENV = origNodeEnv;
      if (origApiKey !== undefined) process.env.SAFEPAY_API_KEY = origApiKey;
      if (origOffline !== undefined) process.env.OFFLINE_MODE = origOffline;
      if (origMock !== undefined) process.env.MOCK_PAYMENT_GATEWAY = origMock;
      Subscription.findOne = origFindOne;
    }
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

  it('should configure Easypaisa subscription merchant account to +92 3319300535 and support TID submission', async () => {
    const merchant = getEasypaisaMerchantAccount();
    assert.strictEqual(merchant.provider, 'EASYPAISA');
    assert.strictEqual(merchant.accountNumber, '+92 3319300535');

    const origSubFindOne = Subscription.findOne;
    const origPayFindOne = SubscriptionPayment.findOne;
    const origPayCreate = SubscriptionPayment.create;

    const orgId = new mongoose.Types.ObjectId();
    const subId = new mongoose.Types.ObjectId();
    let createdDoc = null;

    Subscription.findOne = async () => ({
      _id: subId,
      organizationId: orgId,
      planTier: 'GROWTH',
      status: 'TRIAL',
      amount: 5000,
      currentPeriodEnd: new Date(Date.now() + 86400000),
      gracePeriodEnd: new Date(Date.now() + 4 * 86400000),
      auditTrail: [],
      save: async function () { return this; },
    });
    SubscriptionPayment.findOne = async () => null;
    SubscriptionPayment.create = async (doc) => {
      createdDoc = { _id: new mongoose.Types.ObjectId(), ...doc };
      return createdDoc;
    };

    try {
      const result = await submitEasypaisaPayment({
        organizationId: orgId,
        planTier: 'GROWTH',
        transactionReference: 'EP-TID-99887766',
        senderAccount: '+92 300 1234567',
      });
      assert.strictEqual(result.amount, 5000);
      assert.strictEqual(result.easypaisaAccount.accountNumber, '+92 3319300535');
      assert.strictEqual(createdDoc.paymentMethod, 'EASYPAISA_DIRECT');
      assert.strictEqual(createdDoc.merchantAccount, '+92 3319300535');
      assert.strictEqual(createdDoc.status, 'PENDING');

      const origSubFindById = Subscription.findById;
      let savedSub = null;
      const mockPayment = {
        ...createdDoc,
        save: async function () { return this; },
      };
      SubscriptionPayment.findOne = async () => mockPayment;
      Subscription.findById = async () => ({
        _id: subId,
        organizationId: orgId,
        planTier: 'GROWTH',
        status: 'TRIAL',
        amount: 5000,
        currentPeriodEnd: new Date(Date.now() + 86400000),
        gracePeriodEnd: new Date(Date.now() + 4 * 86400000),
        auditTrail: [],
        save: async function () { savedSub = this; return this; },
      });

      try {
        const verified = await verifyEasypaisaPayment({ transactionReference: 'EP-TID-99887766' });
        assert.strictEqual(verified.alreadyProcessed, false);
        assert.strictEqual(mockPayment.status, 'SUCCESS');
        assert.strictEqual(savedSub.status, 'ACTIVE');
        assert.strictEqual(savedSub.amount, 5000);
      } finally {
        Subscription.findById = origSubFindById;
      }
    } finally {
      Subscription.findOne = origSubFindOne;
      SubscriptionPayment.findOne = origPayFindOne;
      SubscriptionPayment.create = origPayCreate;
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
