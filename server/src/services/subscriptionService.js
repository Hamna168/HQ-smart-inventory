import crypto from 'node:crypto';
import Subscription from '../models/Subscription.js';
import SubscriptionPayment from '../models/SubscriptionPayment.js';
import Organization from '../models/Organization.js';
import { logAudit } from './auditLogger.js';

const PLAN_PRICE_PKR = 500;
const PLAN_NAME = 'HQ Starter Wholesale Suite';
const TRIAL_DAYS = 14;
const GRACE_DAYS = 3;
const SAFEPAY_WEBHOOK_SECRET = process.env.SAFEPAY_WEBHOOK_SECRET || 'safepay_dev_secret_pakistan_pk_2026';
const DEFAULT_EASYPAISA_NUMBER = '+92 3319300535';

export function getEasypaisaMerchantAccount() {
  const accountNumber = (process.env.EASYPAISA_ACCOUNT_NUMBER || DEFAULT_EASYPAISA_NUMBER).trim();
  const accountTitle = (process.env.EASYPAISA_ACCOUNT_TITLE || 'HQ Smart Inventory').trim();
  return {
    provider: 'EASYPAISA',
    accountNumber,
    accountTitle,
    instructions: `Send the exact PKR plan amount via Easypaisa App or *786# to ${accountNumber} (${accountTitle}), then submit your Transaction ID (TID) for verification.`,
  };
}

export const SUBSCRIPTION_PLANS = {
  STARTER: {
    tier: 'STARTER',
    id: 'STARTER_WHOLESALE_MONTHLY',
    name: 'HQ Starter Wholesale Suite',
    pricePKR: 500,
    maxUsers: 5,
    maxWarehouses: 2,
    features: ['Up to 2 Warehouses & 5 Team Users', 'Batched FIFO Inventory & POS', 'B2B Credit Controls & Accounting'],
  },
  GROWTH: {
    tier: 'GROWTH',
    id: 'GROWTH_WHOLESALE_MONTHLY',
    name: 'HQ Growth Multi-Warehouse',
    pricePKR: 5000,
    maxUsers: 25,
    maxWarehouses: 10,
    features: ['Up to 10 Warehouses & 25 Team Users', 'Inter-Warehouse Transfers & Bulk CSV Import', 'Automated Overdue Credit Holds'],
  },
  ENTERPRISE: {
    tier: 'ENTERPRISE',
    id: 'ENTERPRISE_WHOLESALE_MONTHLY',
    name: 'HQ Enterprise Wholesale Suite',
    pricePKR: 15000,
    maxUsers: -1,
    maxWarehouses: -1,
    features: ['Unlimited Warehouses & Users', 'Air-Gapped RSA-2048 Offline Licensing', 'Dedicated Priority Support & PITR'],
  },
};

export function resolvePlan(planTier) {
  if (planTier && SUBSCRIPTION_PLANS[planTier]) {
    return SUBSCRIPTION_PLANS[planTier];
  }
  return SUBSCRIPTION_PLANS.STARTER;
}

/**
 * Fetch or automatically initialize an organization's subscription record.
 * New organizations begin in a 14-day full-access TRIAL with 3 calendar days of grace period (SRS §2.8.3).
 */
export async function getOrCreateSubscription(organizationId) {
  let sub = await Subscription.findOne({ organizationId });
  const now = new Date();

  if (!sub) {
    const trialEnd = new Date(now.getTime() + TRIAL_DAYS * 24 * 60 * 60 * 1000);
    const graceEnd = new Date(trialEnd.getTime() + GRACE_DAYS * 24 * 60 * 60 * 1000);

    sub = await Subscription.create({
      organizationId,
      planTier: 'STARTER',
      planId: SUBSCRIPTION_PLANS.STARTER.id,
      planName: SUBSCRIPTION_PLANS.STARTER.name,
      amount: PLAN_PRICE_PKR,
      currency: 'PKR',
      billingInterval: 'MONTHLY',
      renewalMethod: 'MANUAL',
      autoRenew: false,
      status: 'TRIAL',
      currentPeriodStart: now,
      currentPeriodEnd: trialEnd,
      gracePeriodEnd: graceEnd,
      auditTrail: [{
        action: 'SUBSCRIPTION_TRIAL_STARTED',
        details: `Initialized 14-day full-access trial valid through ${trialEnd.toISOString().split('T')[0]}.`,
      }],
    });
    return sub;
  }

  // Dynamically update status based on calendar time
  let updated = false;

  if (sub.currentPeriodEnd) {
    if (now <= sub.currentPeriodEnd) {
      if (sub.status !== 'ACTIVE' && sub.status !== 'TRIAL') {
        sub.status = 'ACTIVE';
        updated = true;
      }
    } else if (sub.gracePeriodEnd && now <= sub.gracePeriodEnd) {
      if (sub.status !== 'GRACE_PERIOD') {
        sub.status = 'GRACE_PERIOD';
        updated = true;
      }
    } else {
      if (sub.status !== 'SUSPENDED') {
        sub.status = 'SUSPENDED';
        sub.auditTrail.push({
          action: 'ACCESS_SUSPENDED',
          details: 'Paid/trial period and 3 calendar days grace period elapsed. Access locked to billing.',
        });
        updated = true;
      }
    }
  }

  if (updated) {
    await sub.save();
  }

  return sub;
}

/**
 * Create a hosted checkout session with Safepay / PayFast gateway integration.
 * Calls Safepay's /order/v1/init API when live credentials are configured.
 */
export async function createCheckoutSession({ organizationId, user, renewalMethod = 'MANUAL', planTier }) {
  const sub = await getOrCreateSubscription(organizationId);
  const selectedPlan = resolvePlan(planTier || sub.planTier);
  const chargeAmount = selectedPlan.pricePKR || sub.amount || PLAN_PRICE_PKR;

  const randomHex = crypto.randomBytes(8).toString('hex');
  const transactionReference = `TXN-PKR-${Date.now()}-${randomHex.slice(0, 4).toUpperCase()}`;
  const idempotencyKey = `IDEMP-${organizationId}-${Date.now()}-${randomHex}`;

  const isProduction = process.env.NODE_ENV === 'production';
  const isSafepayProd = isProduction || process.env.SAFEPAY_ENV === 'production';
  const safepayApiBase = process.env.SAFEPAY_API_URL || (isSafepayProd ? 'https://api.getsafepay.com' : 'https://sandbox.api.getsafepay.com');
  const safepayCheckoutBase = process.env.SAFEPAY_CHECKOUT_URL || (isSafepayProd ? 'https://getsafepay.com/checkout/pay' : 'https://sandbox.api.getsafepay.com/checkout/pay');
  const safepayApiKey = process.env.SAFEPAY_API_KEY;
  const clientOrigin = (process.env.CLIENT_ORIGIN || 'http://localhost:5173').split(',')[0].trim();

  let trackerToken;
  let checkoutUrl;

  if (safepayApiKey && process.env.MOCK_PAYMENT_GATEWAY !== 'true') {
    const resp = await fetch(`${safepayApiBase}/order/v1/init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client: safepayApiKey,
        amount: chargeAmount,
        currency: 'PKR',
        environment: isSafepayProd ? 'production' : 'sandbox',
      }),
    });

    const data = await resp.json().catch(() => ({}));
    trackerToken = data?.data?.token;
    if (!resp.ok || !trackerToken) {
      throw new Error(data?.status?.message || data?.message || `Safepay session initialization failed (HTTP ${resp.status})`);
    }

    const params = new URLSearchParams({
      beacon: trackerToken,
      source: 'custom',
      order_id: transactionReference,
      redirect_url: `${clientOrigin}/?payment=success&ref=${transactionReference}`,
      cancel_url: `${clientOrigin}/?payment=cancelled`,
    });
    if (!isSafepayProd) {
      params.set('env', 'sandbox');
    }
    checkoutUrl = `${safepayCheckoutBase}?${params.toString()}`;
  } else if (isProduction && process.env.OFFLINE_MODE !== 'true' && process.env.MOCK_PAYMENT_GATEWAY !== 'true') {
    throw new Error('SAFEPAY_API_KEY is required in production to initiate hosted checkout sessions.');
  } else {
    trackerToken = `track_sp_${Date.now()}_${randomHex}`;
    checkoutUrl = `${safepayCheckoutBase}?beacon=${trackerToken}&env=sandbox`;
  }

  const payment = await SubscriptionPayment.create({
    organizationId,
    subscriptionId: sub._id,
    planTier: selectedPlan.tier,
    amount: chargeAmount,
    currency: 'PKR',
    paymentMethod: 'SAFEPAY_CHECKOUT',
    gateway: 'SAFEPAY',
    trackerToken,
    transactionReference,
    idempotencyKey,
    renewalType: renewalMethod,
    status: 'PENDING',
    checkoutUrl,
  });

  return {
    trackerToken,
    transactionReference,
    planTier: selectedPlan.tier,
    planName: selectedPlan.name,
    amount: chargeAmount,
    currency: 'PKR',
    checkoutUrl,
    renewalMethod,
    paymentId: payment._id,
  };
}

/**
 * Record an Easypaisa direct mobile-account transfer to the configured Pakistani merchant number (+92 3319300535).
 * Stays PENDING until confirmed by webhook or verified by the merchant/vendor operator.
 */
export async function submitEasypaisaPayment({
  organizationId,
  planTier,
  transactionReference,
  senderAccount = '',
  renewalMethod = 'MANUAL',
}) {
  const normalizedRef = String(transactionReference || '').trim();
  if (normalizedRef.length < 6) {
    throw new Error('A valid Easypaisa Transaction ID (TID / Reference) of at least 6 characters is required.');
  }

  const duplicate = await SubscriptionPayment.findOne({ transactionReference: normalizedRef });
  if (duplicate) {
    throw new Error(`Easypaisa Transaction ID '${normalizedRef}' has already been submitted.`);
  }

  const sub = await getOrCreateSubscription(organizationId);
  const selectedPlan = resolvePlan(planTier || sub.planTier);
  const chargeAmount = selectedPlan.pricePKR || sub.amount || PLAN_PRICE_PKR;
  const merchant = getEasypaisaMerchantAccount();

  const randomHex = crypto.randomBytes(6).toString('hex');
  const trackerToken = `ep_track_${Date.now()}_${randomHex}`;
  const idempotencyKey = `EP-${organizationId}-${normalizedRef}`;

  const payment = await SubscriptionPayment.create({
    organizationId,
    subscriptionId: sub._id,
    planTier: selectedPlan.tier,
    amount: chargeAmount,
    currency: 'PKR',
    paymentMethod: 'EASYPAISA_DIRECT',
    gateway: 'EASYPAISA',
    merchantAccount: merchant.accountNumber,
    senderAccount: String(senderAccount || '').trim() || undefined,
    trackerToken,
    transactionReference: normalizedRef,
    idempotencyKey,
    renewalType: renewalMethod,
    status: 'PENDING',
  });

  return {
    paymentId: payment._id,
    trackerToken,
    transactionReference: normalizedRef,
    planTier: selectedPlan.tier,
    planName: selectedPlan.name,
    amount: chargeAmount,
    currency: 'PKR',
    status: payment.status,
    easypaisaAccount: merchant,
  };
}

/**
 * Confirm a pending Easypaisa direct transfer after verifying receipt on +92 3319300535.
 */
export async function verifyEasypaisaPayment({
  transactionReference,
  trackerToken,
  confirmedBy = 'EASYPAISA_MERCHANT_VERIFIED',
}) {
  const query = trackerToken
    ? { trackerToken }
    : { transactionReference: String(transactionReference || '').trim() };

  const payment = await SubscriptionPayment.findOne(query);
  if (!payment) {
    throw new Error(`Easypaisa payment record not found for ${trackerToken || transactionReference}`);
  }

  return processPaymentConfirmation({
    trackerToken: payment.trackerToken,
    transactionReference: payment.transactionReference,
    amount: payment.amount,
    currency: payment.currency || 'PKR',
    organizationId: payment.organizationId,
    gatewayData: {
      provider: 'EASYPAISA',
      merchantAccount: payment.merchantAccount || getEasypaisaMerchantAccount().accountNumber,
      senderAccount: payment.senderAccount || null,
      verifiedBy: confirmedBy,
    },
    performedBy: confirmedBy,
  });
}

/**
 * Verify cryptographic webhook signature from Safepay / PayFast.
 */
export function verifyWebhookSignature({
  rawBody,
  signatureHeader,
  secret = process.env.SAFEPAY_WEBHOOK_SECRET || SAFEPAY_WEBHOOK_SECRET,
}) {
  if (!signatureHeader) return false;
  try {
    const computed = crypto
      .createHmac('sha256', secret)
      .update(typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody))
      .digest('hex');
    return crypto.timingSafeEqual(Buffer.from(computed), Buffer.from(signatureHeader));
  } catch {
    return false;
  }
}

/**
 * Idempotently process confirmed payment from payment gateway.
 * Extends the subscription period without shortening early renewers' time.
 */
export async function processPaymentConfirmation({
  trackerToken,
  transactionReference,
  amount,
  currency = 'PKR',
  organizationId,
  gatewayData = {},
  performedBy = 'GATEWAY_WEBHOOK',
}) {
  const payment = await SubscriptionPayment.findOne({
    $or: [
      { trackerToken },
      { transactionReference },
    ],
  });

  if (!payment) {
    throw new Error(`Payment record not found for tracker: ${trackerToken || transactionReference}`);
  }

  // IDEMPOTENCY GUARD: Do not process twice or grant duplicate time
  if (payment.status === 'SUCCESS') {
    const existingSub = await Subscription.findById(payment.subscriptionId);
    return {
      alreadyProcessed: true,
      payment,
      subscription: existingSub,
      message: 'Payment was already processed and verified previously.',
    };
  }

  // Strict validation of received amount and currency against recorded payment order
  if (Number(amount) !== payment.amount || currency.toUpperCase() !== payment.currency.toUpperCase()) {
    payment.status = 'FAILED';
    payment.failureReason = `Payment verification mismatch: Received ${currency} ${amount}, expected ${payment.currency} ${payment.amount}.`;
    await payment.save();
    throw new Error(payment.failureReason);
  }

  const sub = await Subscription.findById(payment.subscriptionId);
  if (!sub) {
    throw new Error('Associated subscription record not found');
  }

  const now = new Date();
  const confirmedAt = new Date();

  // "Base the next paid period on the confirmed payment date, so renewing early doesn't shorten the customer's time."
  // If subscription is currently ACTIVE and has remaining time, append 30 days to the existing periodEnd.
  // Otherwise, start 30 days from confirmed payment date.
  let newPeriodStart;
  let newPeriodEnd;

  if (sub.status === 'ACTIVE' && sub.currentPeriodEnd && sub.currentPeriodEnd > now) {
    newPeriodStart = sub.currentPeriodStart || now;
    newPeriodEnd = new Date(sub.currentPeriodEnd.getTime() + 30 * 24 * 60 * 60 * 1000);
  } else {
    newPeriodStart = confirmedAt;
    newPeriodEnd = new Date(confirmedAt.getTime() + 30 * 24 * 60 * 60 * 1000);
  }

  // Strictly 3 calendar days of grace after periodEnd
  const gracePeriodEnd = new Date(newPeriodEnd.getTime() + 3 * 24 * 60 * 60 * 1000);

  // Update Payment record
  payment.status = 'SUCCESS';
  payment.verifiedAt = confirmedAt;
  payment.periodCoveredStart = newPeriodStart;
  payment.periodCoveredEnd = newPeriodEnd;
  payment.webhookPayload = gatewayData;
  if (transactionReference) {
    payment.transactionReference = transactionReference;
  }
  await payment.save();

  // Update Subscription record
  const confirmedPlan = resolvePlan(payment.planTier || sub.planTier);
  sub.status = 'ACTIVE';
  sub.planTier = confirmedPlan.tier;
  sub.planId = confirmedPlan.id;
  sub.planName = confirmedPlan.name;
  sub.amount = payment.amount;
  sub.currentPeriodStart = newPeriodStart;
  sub.currentPeriodEnd = newPeriodEnd;
  sub.gracePeriodEnd = gracePeriodEnd;
  sub.lastPaymentDate = confirmedAt;
  sub.lastPaymentAmount = payment.amount;
  sub.lastPaymentReference = payment.transactionReference;
  sub.autoChargeFailedAt = null;
  sub.autoChargeFailureReason = null;

  // If customer opted into auto-renew during this payment
  if (payment.renewalType === 'AUTO_RENEW') {
    sub.renewalMethod = 'AUTO_RENEW';
    sub.autoRenew = true;
    if (gatewayData.customer_token) {
      sub.gatewayRecurringToken = gatewayData.customer_token;
    }
  }

  sub.auditTrail.push({
    date: confirmedAt,
    action: 'PAYMENT_VERIFIED_AND_EXTENDED',
    details: `Confirmed PKR ${payment.amount} via ${payment.gateway}. Next renewal: ${newPeriodEnd.toISOString().split('T')[0]}. Grace through: ${gracePeriodEnd.toISOString().split('T')[0]}.`,
    performedBy,
  });

  await sub.save();

  return {
    alreadyProcessed: false,
    payment,
    subscription: sub,
  };
}

/**
 * Update Renewal Preferences (Manual vs. Auto-Renew).
 * Customers can toggle auto-renew off at any time without losing paid period access.
 */
export async function updateRenewalPreferences(organizationId, { renewalMethod, autoRenew }) {
  const sub = await getOrCreateSubscription(organizationId);

  if (autoRenew !== undefined) {
    sub.autoRenew = Boolean(autoRenew);
    sub.renewalMethod = sub.autoRenew ? 'AUTO_RENEW' : 'MANUAL';
  } else if (renewalMethod) {
    sub.renewalMethod = renewalMethod;
    sub.autoRenew = renewalMethod === 'AUTO_RENEW';
  }

  sub.auditTrail.push({
    action: 'RENEWAL_PREFERENCE_UPDATED',
    details: `Renewal method set to ${sub.renewalMethod} (Auto-Renew: ${sub.autoRenew}).`,
    performedBy: 'USER',
  });

  await sub.save();
  return sub;
}

/**
 * Execute Recurring Auto-Charge Job (Cron or Scheduled Trigger).
 * "Make sure a manual payment prevents a duplicate automatic charge."
 * Initiates real tokenized debit with payment gateway in production.
 */
export async function runAutomatedRenewalJob(organizationId = null) {
  const now = new Date();
  const dueThreshold = new Date(now.getTime() + 24 * 60 * 60 * 1000); // due within 24h

  const filter = {
    autoRenew: true,
    status: { $in: ['ACTIVE', 'GRACE_PERIOD'] },
    currentPeriodEnd: { $lte: dueThreshold },
  };
  if (organizationId) {
    filter.organizationId = organizationId;
  }

  const dueSubscriptions = await Subscription.find(filter);

  const results = [];

  for (const sub of dueSubscriptions) {
    // DUPLICATE GUARD: If a manual payment was made and periodEnd is far in the future, SKIP
    if (sub.currentPeriodEnd > dueThreshold) {
      results.push({ subscriptionId: sub._id, status: 'SKIPPED_ALREADY_PAID' });
      continue;
    }

    const activePlan = resolvePlan(sub.planTier);
    const renewalAmount = sub.amount || activePlan.pricePKR || PLAN_PRICE_PKR;
    const txnRef = `REC-PKR-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const trackerToken = `rec_track_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

    // Tokenized Recurring Debit Guard: Cannot auto-charge without saved provider token
    if (!sub.gatewayRecurringToken) {
      const failureReason = 'No saved recurring payment token on file for automatic debit. Customer manual checkout required.';
      sub.autoChargeFailedAt = now;
      sub.autoChargeFailureReason = failureReason;
      if (now > sub.currentPeriodEnd) {
        sub.status = now <= sub.gracePeriodEnd ? 'GRACE_PERIOD' : 'PAST_DUE';
      }
      sub.auditTrail.push({
        action: 'AUTORENEW_NO_TOKEN',
        details: failureReason,
        performedBy: 'SYSTEM_AUTORENEW_JOB',
      });
      await sub.save();
      results.push({ subscriptionId: sub._id, status: 'FAILED_NO_PAYMENT_METHOD', reason: failureReason });
      continue;
    }

    const payment = await SubscriptionPayment.create({
      organizationId: sub.organizationId,
      subscriptionId: sub._id,
      planTier: activePlan.tier,
      amount: renewalAmount,
      currency: 'PKR',
      paymentMethod: 'DIRECT_DEBIT_RECURRING',
      gateway: 'SAFEPAY',
      trackerToken,
      transactionReference: txnRef,
      renewalType: 'AUTO_RENEW',
      status: 'PENDING',
    });

    try {
      const isProduction = process.env.NODE_ENV === 'production';
      const safepayBase = process.env.SAFEPAY_API_URL || (isProduction ? 'https://api.getsafepay.com' : 'https://sandbox.api.getsafepay.com');
      const safepaySecret = process.env.SAFEPAY_SECRET_KEY;

      if (safepaySecret && !process.env.MOCK_PAYMENT_GATEWAY) {
        // Direct Provider Token Charge (HTTP call to Safepay)
        const resp = await fetch(`${safepayBase}/order/v1/token/charge`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-SFPY-MERCHANT-SECRET': safepaySecret,
          },
          body: JSON.stringify({
            customer_token: sub.gatewayRecurringToken,
            amount: renewalAmount,
            currency: 'PKR',
            reference: txnRef,
          }),
        });

        const body = await resp.json().catch(() => ({}));
        if (!resp.ok || body.status !== 'PAID') {
          throw new Error(body.message || `Payment provider returned HTTP ${resp.status}`);
        }

        await processPaymentConfirmation({
          trackerToken,
          transactionReference: body.data?.ref || txnRef,
          amount: renewalAmount,
          currency: 'PKR',
          organizationId: sub.organizationId,
          gatewayData: body,
          performedBy: 'PROVIDER_TOKEN_CHARGE',
        });

        results.push({ subscriptionId: sub._id, status: 'RENEWED', txnRef });
      } else if (process.env.MOCK_PAYMENT_GATEWAY === 'true' || !isProduction) {
        // Development / Test Harness Mock Path
        await processPaymentConfirmation({
          trackerToken: payment.trackerToken,
          transactionReference: txnRef,
          amount: renewalAmount,
          currency: 'PKR',
          organizationId: sub.organizationId,
          gatewayData: { recurring: true, sandboxHarness: true },
          performedBy: 'SYSTEM_AUTORENEW_JOB_MOCK',
        });

        results.push({ subscriptionId: sub._id, status: 'RENEWED', txnRef });
      } else {
        throw new Error('SAFEPAY_SECRET_KEY is required in production to process automated recurring charges.');
      }
    } catch (err) {
      payment.status = 'FAILED';
      payment.failureReason = err.message || 'Payment provider declined recurring debit';
      await payment.save();

      sub.autoChargeFailedAt = new Date();
      sub.autoChargeFailureReason = payment.failureReason;
      if (now > sub.currentPeriodEnd) {
        sub.status = now <= sub.gracePeriodEnd ? 'GRACE_PERIOD' : 'PAST_DUE';
      }
      sub.auditTrail.push({
        action: 'AUTORENEW_CHARGE_FAILED',
        details: `Recurring charge failed: ${sub.autoChargeFailureReason}. 3-day grace period active.`,
        performedBy: 'SYSTEM_AUTORENEW_JOB',
      });
      await sub.save();

      results.push({ subscriptionId: sub._id, status: 'FAILED', reason: err.message });
    }
  }

  return results;
}

function getLicenseSecret() {
  const isProduction = process.env.NODE_ENV === 'production';
  const secret = process.env.LICENSE_SECRET;
  if (isProduction && (!secret || secret.length < 32)) {
    throw new Error('SECURITY BLOCKER: LICENSE_SECRET must be configured via environment variables in production (minimum 32 characters).');
  }
  return secret || 'hq_inventory_offline_dev_secret_pakistan_2026';
}

/**
 * Generate a cryptographically signed offline license token.
 * Trust boundary: Restricted to vendor authority; uses RSA asymmetric signing or HMAC fallback.
 */
export function generateOfflineLicenseToken({
  organizationId,
  orgCode = 'ARG-PK',
  daysValid = 365,
  tier = 'ENTERPRISE_OFFLINE_LOCAL',
  privateKeyPem = process.env.VENDOR_PRIVATE_KEY,
  secret = process.env.LICENSE_SECRET,
}) {
  const issuedAt = new Date();
  const licensedUntil = new Date(issuedAt.getTime() + daysValid * 24 * 60 * 60 * 1000);

  const payload = {
    v: 2,
    orgId: String(organizationId),
    orgCode,
    tier,
    issuedAt: issuedAt.toISOString(),
    licensedUntil: licensedUntil.toISOString(),
    maxOfflineDays: daysValid,
  };

  const payloadJson = JSON.stringify(payload);
  let signature;
  let algorithm;

  if (privateKeyPem) {
    const normalizedPriv = privateKeyPem.replace(/\\n/g, '\n');
    const signer = crypto.createSign('SHA256');
    signer.update(payloadJson);
    signer.end();
    signature = signer.sign(normalizedPriv, 'base64');
    algorithm = 'RSA-SHA256';
  } else {
    const hmacSecret = secret || getLicenseSecret();
    signature = crypto.createHmac('sha256', hmacSecret).update(payloadJson).digest('hex');
    algorithm = 'HMAC-SHA256';
  }

  const licensePayload = {
    ...payload,
    alg: algorithm,
    sig: signature,
  };

  return {
    licenseKey: Buffer.from(JSON.stringify(licensePayload)).toString('base64'),
    licensedUntil,
    daysValid,
    tier,
    orgId: String(organizationId),
  };
}

/**
 * Verify and apply an offline cryptographic license key.
 * Enforces organization binding, signature verification, and expiration date.
 */
export async function applyOfflineLicenseKey({ organizationId, licenseKey, performedBy = 'OFFLINE_ADMIN' }) {
  if (!licenseKey || typeof licenseKey !== 'string') {
    throw new Error('Please provide a valid offline license key string.');
  }

  let data;
  try {
    const raw = Buffer.from(licenseKey.trim(), 'base64').toString('utf-8');
    data = JSON.parse(raw);
  } catch {
    throw new Error('Invalid license format. License key must be a valid Base64 signed token.');
  }

  const { sig, alg, ...payload } = data;
  if (!sig || !payload.licensedUntil) {
    throw new Error('Malformed license payload: Missing signature or expiration date.');
  }

  // 1. Strict Organization Binding Guard (Release Blocker #3)
  if (payload.orgId && String(payload.orgId) !== String(organizationId)) {
    throw new Error(
      `Cross-organization license reuse forbidden: This license was issued for organization '${payload.orgId}' (${payload.orgCode || 'Unknown'}), not for your organization '${organizationId}'.`
    );
  }

  // 2. Cryptographic Signature Verification
  const payloadJson = JSON.stringify(payload);
  let isValid = false;

  const vendorPublicKey = process.env.VENDOR_PUBLIC_KEY?.replace(/\\n/g, '\n');
  if (vendorPublicKey && alg === 'RSA-SHA256') {
    try {
      const verifier = crypto.createVerify('SHA256');
      verifier.update(payloadJson);
      verifier.end();
      isValid = verifier.verify(vendorPublicKey, sig, 'base64');
    } catch {
      isValid = false;
    }
  } else {
    // HMAC signature verification
    const secret = getLicenseSecret();
    const expectedSig = crypto
      .createHmac('sha256', secret)
      .update(payloadJson)
      .digest('hex');

    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    isValid = sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
  }

  if (!isValid) {
    throw new Error('Cryptographic signature verification failed: Tampered or invalid license key.');
  }

  // 3. Expiration Check
  const now = new Date();
  const licensedUntil = new Date(payload.licensedUntil);
  if (licensedUntil <= now) {
    throw new Error(`This license expired on ${licensedUntil.toLocaleDateString()}. Please request a renewed offline license.`);
  }

  const sub = await getOrCreateSubscription(organizationId);

  // Extend subscription with verified offline lease
  const gracePeriodEnd = new Date(licensedUntil.getTime() + 14 * 24 * 60 * 60 * 1000); // 14 days grace for offline enterprise

  sub.status = 'ACTIVE';
  sub.deploymentMode = 'OFFLINE_LOCAL';
  sub.currentPeriodStart = new Date(payload.issuedAt || now);
  sub.currentPeriodEnd = licensedUntil;
  sub.gracePeriodEnd = gracePeriodEnd;
  sub.offlineLicense = {
    licenseKey: licenseKey.slice(0, 32) + '...',
    licensedUntil,
    issuedAt: new Date(payload.issuedAt || now),
    maxOfflineDays: payload.maxOfflineDays || 365,
    licenseTier: payload.tier || 'ENTERPRISE_OFFLINE_LOCAL',
    signature: sig,
  };

  sub.auditTrail.push({
    date: now,
    action: 'OFFLINE_LICENSE_ACTIVATED',
    details: `Activated cryptographic offline license tier '${payload.tier}'. Valid through ${licensedUntil.toISOString().split('T')[0]} without internet.`,
    performedBy,
  });

  await sub.save();

  return {
    ok: true,
    message: `Offline License successfully activated! Full business access verified until ${licensedUntil.toLocaleDateString()}. Zero internet connection required.`,
    subscription: sub,
  };
}

/**
 * Return current server connectivity and deployment profile.
 */
export function getDeploymentConnectivity() {
  const isExplicitOffline = process.env.OFFLINE_MODE === 'true';
  const mongoUri = process.env.MONGO_URI || '';
  const isLocalDb = mongoUri.includes('127.0.0.1') || mongoUri.includes('localhost') || !mongoUri;

  return {
    isOfflineMode: isExplicitOffline || isLocalDb,
    deploymentType: isLocalDb ? 'LOCAL_ON_PREMISE' : 'CLOUD_HYBRID',
    databaseTarget: isLocalDb ? 'Localhost MongoDB (127.0.0.1)' : 'Remote MongoDB Cluster',
    safepayAvailable: !isExplicitOffline && Boolean(process.env.SAFEPAY_API_KEY),
    smtpAvailable: !isExplicitOffline && Boolean(process.env.SMTP_USER),
  };
}
