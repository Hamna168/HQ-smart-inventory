import crypto from 'node:crypto';
import Subscription from '../models/Subscription.js';
import SubscriptionPayment from '../models/SubscriptionPayment.js';
import EasypaisaReceipt from '../models/EasypaisaReceipt.js';
import PaymentWebhookLog from '../models/PaymentWebhookLog.js';
import { logAudit } from './auditLogger.js';
import { runInTransaction } from '../utils/withTransaction.js';

const PLAN_PRICE_PKR = 500;
const TRIAL_DAYS = 14;
const GRACE_DAYS = 3;
const DEFAULT_EASYPAISA_NUMBER = '+92 3319300535';

const GROWTH_PRICE_PKR = Number(process.env.GROWTH_PLAN_PRICE_PKR) || 1500;

export const SUBSCRIPTION_PLANS = {
  STARTER: {
    tier: 'STARTER',
    id: 'STARTER_B2B_MONTHLY',
    name: 'Starter B2B Suite',
    pricePKR: 500,
    available: true,
    comingSoon: false,
    maxUsers: 5,
    maxWarehouses: 2,
    features: [
      'Up to 2 Warehouses & 5 Team Users',
      'Batched FIFO Inventory & POS',
      'B2B Credit Controls & Double-Entry Accounting',
    ],
  },
  GROWTH: {
    tier: 'GROWTH',
    id: 'GROWTH_B2B_MONTHLY',
    name: 'Growth B2B & Marketplace Suite',
    pricePKR: GROWTH_PRICE_PKR,
    available: true,
    comingSoon: false,
    maxUsers: 15,
    maxWarehouses: 5,
    features: [
      'Everything in Starter B2B Suite',
      'Up to 5 Warehouses & 15 Team Users',
      'Public Listing in Wholesaler Discovery Directory',
      'Direct Buyer-to-Wholesaler Chat & Wholesale Inquiries',
      'Wholesaler Storefront Profile (Categories, City, MOQ & Catalog)',
    ],
  },
  ENTERPRISE: {
    tier: 'ENTERPRISE',
    id: 'ENTERPRISE_B2B_MONTHLY',
    name: 'Enterprise B2B Suite',
    pricePKR: null,
    available: false,
    comingSoon: true,
    statusLabel: 'Coming Soon',
    maxUsers: -1,
    maxWarehouses: -1,
    features: [
      'Unlimited Warehouses & Users',
      'Dedicated Priority Support & Custom SLA',
      'Coming Soon',
    ],
  },
};

export function getEasypaisaMerchantAccount() {
  const accountNumber = (process.env.EASYPAISA_ACCOUNT_NUMBER || DEFAULT_EASYPAISA_NUMBER).trim();
  const accountTitle = (process.env.EASYPAISA_ACCOUNT_TITLE || 'HQ Smart Inventory').trim();
  return {
    provider: 'EASYPAISA',
    accountNumber,
    accountTitle,
    instructions: `Send the exact PKR plan amount via the Easypaisa App to ${accountNumber} (${accountTitle}), then enter your Transaction ID (TID) below for automatic verification.`,
  };
}

export function resolvePlan(planTier) {
  if (planTier && SUBSCRIPTION_PLANS[planTier] && SUBSCRIPTION_PLANS[planTier].available) {
    return SUBSCRIPTION_PLANS[planTier];
  }
  return SUBSCRIPTION_PLANS.STARTER;
}

export function assertPlanAvailable(planTier) {
  if (planTier && SUBSCRIPTION_PLANS[planTier] && !SUBSCRIPTION_PLANS[planTier].available) {
    const err = new Error(`${SUBSCRIPTION_PLANS[planTier].name} is coming soon and not available for subscription yet.`);
    err.status = 400;
    throw err;
  }
}

/**
 * Fetch or automatically initialize an organization's subscription record.
 * New organizations begin in a 14-day full-access TRIAL with 3 calendar days of grace period.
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
    } else if (sub.status !== 'SUSPENDED') {
      sub.status = 'SUSPENDED';
      sub.auditTrail.push({
        action: 'ACCESS_SUSPENDED',
        details: 'Paid/trial period and 3 calendar days grace period elapsed. Access locked to billing.',
      });
      updated = true;
    }
  }

  if (updated) {
    await sub.save();
  }

  return sub;
}

/**
 * Parse Easypaisa incoming SMS notification text to extract PKR amount, TID, and sender number.
 */
export function parseEasypaisaSmsMessage(smsText) {
  const text = String(smsText || '').trim();
  if (!text) {
    throw new Error('SMS message text is empty');
  }

  // Match PKR / Rs. / Rs amount (e.g. "Rs. 700.00", "PKR 500", "Rs 700")
  const amountMatch = text.match(/(?:Rs\.?|PKR)\s*([0-9,]+(?:\.[0-9]{1,2})?)/i);
  // Match TID / Trx ID / Txn ID / Ref
  const tidMatch = text.match(/(?:TID|Trx\s*ID|Transaction\s*(?:ID|Ref(?:erence)?)|Ref)\s*[:#-]?\s*([A-Z0-9-]{6,32})/i);
  // Match optional Pakistani mobile sender number (03XX..., +923XX..., 923XX...)
  const senderMatch = text.match(/(?:from|sender)\s*(?:\+?92|0)?(3[0-9]{2}[- ]?[0-9]{7})/i);

  if (!amountMatch || !tidMatch) {
    throw new Error('Could not extract valid PKR amount and Easypaisa TID from SMS message.');
  }

  const amount = Math.round(Number(amountMatch[1].replace(/,/g, '')));
  const transactionReference = tidMatch[1].trim().toUpperCase();
  const senderAccount = senderMatch ? `+92 ${senderMatch[1].replace(/[^0-9]/g, '')}` : undefined;

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Extracted Easypaisa SMS amount is invalid.');
  }

  return { amount, transactionReference, senderAccount };
}

/**
 * Verify cryptographic HMAC-SHA256 webhook signature for Easypaisa payment notifications.
 */
export function verifyWebhookSignature({
  rawBody,
  signatureHeader,
  secret = process.env.EASYPAISA_WEBHOOK_SECRET || 'easypaisa_dev_webhook_secret_pakistan_pk_2026',
}) {
  if (!signatureHeader || !secret) return false;
  try {
    const computed = crypto
      .createHmac('sha256', secret)
      .update(typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody))
      .digest('hex');
    const a = Buffer.from(computed);
    const b = Buffer.from(String(signatureHeader).trim());
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/**
 * Idempotently process a confirmed Easypaisa payment.
 * Extends subscription period without shortening early renewers' remaining time.
 */
export async function processPaymentConfirmation({
  trackerToken,
  transactionReference,
  amount,
  currency = 'PKR',
  gatewayData = {},
  performedBy = 'EASYPAISA_AUTO_VERIFIER',
  verificationSource = 'EASYPAISA',
}) {
  const orConditions = [];
  if (trackerToken) orConditions.push({ trackerToken });
  if (transactionReference) orConditions.push({ transactionReference: String(transactionReference).trim() });

  const payment = orConditions.length > 0
    ? await SubscriptionPayment.findOne({ $or: orConditions })
    : null;

  if (!payment) {
    throw new Error(`Payment record not found for tracker: ${trackerToken || transactionReference}`);
  }

  if (payment.status === 'SUCCESS') {
    const existingSub = await Subscription.findById(payment.subscriptionId);
    return {
      alreadyProcessed: true,
      payment,
      subscription: existingSub,
      message: 'Payment was already verified and processed previously.',
    };
  }

  if (Number(amount) !== payment.amount || currency.toUpperCase() !== payment.currency.toUpperCase()) {
    payment.status = 'FAILED';
    payment.failureReason = `Payment verification mismatch: Received ${currency} ${amount}, expected ${payment.currency} ${payment.amount}.`;
    await payment.save();
    throw new Error(payment.failureReason);
  }

  const txResult = await runInTransaction(async (session) => {
    const opts = session ? { session } : {};
    const subQuery = Subscription.findById(payment.subscriptionId);
    if (session && typeof subQuery?.session === 'function') subQuery.session(session);
    const sub = await subQuery;
    if (!sub) {
      throw new Error('Associated subscription record not found');
    }

    const now = new Date();
    const confirmedAt = new Date();

    // Preserve remaining paid time on early renewals: new expiry = max(currentPeriodEnd, now) + 30 days
    const baseMs = Math.max(
      sub.currentPeriodEnd ? new Date(sub.currentPeriodEnd).getTime() : 0,
      now.getTime()
    );
    const newPeriodStart = (sub.currentPeriodEnd && sub.currentPeriodEnd > now && sub.status === 'ACTIVE')
      ? (sub.currentPeriodStart || now)
      : confirmedAt;
    const newPeriodEnd = new Date(baseMs + 30 * 24 * 60 * 60 * 1000);
    const gracePeriodEnd = new Date(newPeriodEnd.getTime() + GRACE_DAYS * 24 * 60 * 60 * 1000);

    payment.status = 'SUCCESS';
    payment.verifiedAt = confirmedAt;
    payment.verificationSource = verificationSource;
    payment.periodCoveredStart = newPeriodStart;
    payment.periodCoveredEnd = newPeriodEnd;
    payment.webhookPayload = gatewayData;
    if (transactionReference) {
      payment.transactionReference = String(transactionReference).trim();
    }
    await payment.save(opts);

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

    if (payment.renewalType === 'AUTO_RENEW') {
      sub.renewalMethod = 'AUTO_RENEW';
      sub.autoRenew = true;
      if (gatewayData?.customer_token) {
        sub.gatewayRecurringToken = gatewayData.customer_token;
      }
    }

    sub.auditTrail.push({
      date: confirmedAt,
      action: 'PAYMENT_VERIFIED_AND_EXTENDED',
      details: `Verified PKR ${payment.amount} via Easypaisa (${verificationSource}). Next renewal: ${newPeriodEnd.toISOString().split('T')[0]}.`,
      performedBy,
    });

    await sub.save(opts);

    return { payment, subscription: sub };
  });

  await logAudit({
    organizationId: txResult.subscription.organizationId,
    userName: performedBy,
    userEmail: 'billing@platform',
    action: 'SUBSCRIPTION_PAYMENT_CONFIRMED',
    entityType: 'Subscription',
    entityId: txResult.subscription._id,
    summary: `Easypaisa payment of PKR ${txResult.payment.amount} verified (${verificationSource}). Subscription ACTIVE through ${txResult.subscription.currentPeriodEnd.toISOString().split('T')[0]}.`,
    changes: {
      after: {
        status: 'ACTIVE',
        inGracePeriod: false,
        hasActiveAccess: true,
        currentPeriodEnd: txResult.subscription.currentPeriodEnd,
        gracePeriodEnd: txResult.subscription.gracePeriodEnd,
        trackerToken: txResult.payment.trackerToken,
      },
    },
  });

  return {
    alreadyProcessed: false,
    payment: txResult.payment,
    subscription: txResult.subscription,
  };
}

/**
 * Initiates a tracked EasyPaisa payment session/order with a unique gatewayTrackerToken,
 * marks status as PAYMENT_PENDING, and logs the intent in PaymentWebhookLog.
 */
export async function initiateEasypaisaPayment({
  organizationId,
  planTier = 'STARTER',
  renewalMethod = 'MANUAL',
}) {
  assertPlanAvailable(planTier);

  const sub = await getOrCreateSubscription(organizationId);
  const selectedPlan = resolvePlan(planTier || sub.planTier);
  const chargeAmount = selectedPlan.pricePKR || sub.amount || PLAN_PRICE_PKR;
  const merchant = getEasypaisaMerchantAccount();

  const randomHex = crypto.randomBytes(6).toString('hex');
  const gatewayTrackerToken = `ep_track_${Date.now()}_${randomHex}`;
  const idempotencyKey = `EP-INIT-${organizationId}-${gatewayTrackerToken}`;

  const payment = await SubscriptionPayment.create({
    organizationId,
    subscriptionId: sub._id,
    planTier: selectedPlan.tier,
    amount: chargeAmount,
    currency: 'PKR',
    paymentMethod: 'EASYPAISA_PAY',
    gateway: 'EASYPAISA',
    merchantAccount: merchant.accountNumber,
    trackerToken: gatewayTrackerToken,
    idempotencyKey,
    renewalType: renewalMethod,
    status: 'PAYMENT_PENDING',
  });

  await PaymentWebhookLog.create({
    organizationId,
    paymentId: payment._id,
    gateway: 'EASYPAISA',
    eventType: 'PAYMENT_INTENT_CREATED',
    eventId: `intent_${gatewayTrackerToken}`,
    gatewayTrackerToken,
    status: 'PAYMENT_PENDING',
    payload: {
      planTier: selectedPlan.tier,
      amount: chargeAmount,
      currency: 'PKR',
      renewalMethod,
    },
    responseSummary: 'Payment session initiated awaiting EasyPaisa confirmation',
  });

  return {
    paymentId: payment._id,
    gatewayTrackerToken,
    trackerToken: gatewayTrackerToken,
    planTier: selectedPlan.tier,
    planName: selectedPlan.name,
    amount: chargeAmount,
    currency: 'PKR',
    status: 'PAYMENT_PENDING',
    easypaisaAccount: merchant,
  };
}

/**
 * Automatically verify a pending Easypaisa payment against stored Easypaisa receipts
 * or configured Easypaisa OpenAPI transaction inquiry endpoint.
 */
export async function attemptAutoVerifyEasypaisaPayment(payment) {
  if (!payment || payment.status === 'SUCCESS') {
    return { verified: payment?.status === 'SUCCESS', payment };
  }

  const ref = String(payment.transactionReference || '').trim();
  if (!ref) {
    return { verified: false, payment };
  }

  // 1. Check incoming verified Easypaisa receipts (from webhook or SMS forwarder)
  const receipt = await EasypaisaReceipt.findOne({
    transactionReference: { $in: [ref, ref.toUpperCase()] },
    consumed: false,
  });

  if (receipt) {
    if (Number(receipt.amount) === Number(payment.amount) && (receipt.currency || 'PKR').toUpperCase() === 'PKR') {
      const result = await processPaymentConfirmation({
        trackerToken: payment.trackerToken,
        transactionReference: payment.transactionReference,
        amount: receipt.amount,
        currency: receipt.currency || 'PKR',
        gatewayData: {
          receiptId: receipt._id,
          source: receipt.source,
          receiverAccount: receipt.receiverAccount,
          senderAccount: receipt.senderAccount,
        },
        performedBy: `EASYPAISA_AUTO_VERIFIER (${receipt.source})`,
        verificationSource: receipt.source,
      });

      receipt.consumed = true;
      receipt.consumedByPaymentId = payment._id;
      receipt.consumedAt = new Date();
      await receipt.save();

      return { verified: true, ...result };
    }
  }

  // 2. Query Easypaisa Merchant Inquiry API when configured
  const verifyApiUrl = process.env.EASYPAISA_VERIFY_API_URL;
  const apiKey = process.env.EASYPAISA_API_KEY;
  if (verifyApiUrl && apiKey) {
    const resp = await fetch(verifyApiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        transactionReference: ref,
        accountNumber: getEasypaisaMerchantAccount().accountNumber,
        amount: payment.amount,
        currency: 'PKR',
      }),
    });

    const data = await resp.json().catch(() => ({}));
    const paidStatus = String(data?.status || data?.transactionStatus || '').toUpperCase();
    const paidAmount = Number(data?.amount ?? data?.transactionAmount);

    if (resp.ok && ['PAID', 'COMPLETED', 'SUCCESS'].includes(paidStatus) && paidAmount === payment.amount) {
      await EasypaisaReceipt.findOneAndUpdate(
        { transactionReference: ref },
        {
          transactionReference: ref,
          amount: paidAmount,
          currency: 'PKR',
          receiverAccount: getEasypaisaMerchantAccount().accountNumber,
          source: 'MERCHANT_API',
          rawPayload: data,
          consumed: true,
          consumedByPaymentId: payment._id,
          consumedAt: new Date(),
        },
        { upsert: true, new: true }
      );

      const result = await processPaymentConfirmation({
        trackerToken: payment.trackerToken,
        transactionReference: ref,
        amount: paidAmount,
        currency: 'PKR',
        gatewayData: data,
        performedBy: 'EASYPAISA_MERCHANT_API',
        verificationSource: 'MERCHANT_API',
      });
      return { verified: true, ...result };
    }
  }

  return { verified: false, payment };
}

/**
 * Ingest an incoming Easypaisa receipt (from webhook or SMS forwarder) and
 * automatically reconcile any matching pending subscription payment.
 */
export async function ingestEasypaisaReceipt({
  transactionReference,
  trackerToken,
  amount,
  currency = 'PKR',
  receiverAccount,
  senderAccount,
  source = 'WEBHOOK',
  rawMessage,
  rawPayload = {},
}) {
  const normalizedRef = String(transactionReference || '').trim();
  const merchant = getEasypaisaMerchantAccount();

  let receipt = null;
  if (normalizedRef) {
    receipt = await EasypaisaReceipt.findOne({
      transactionReference: { $in: [normalizedRef, normalizedRef.toUpperCase()] },
    });
    if (!receipt) {
      receipt = await EasypaisaReceipt.create({
        transactionReference: normalizedRef,
        amount: Number(amount),
        currency: String(currency || 'PKR').toUpperCase(),
        receiverAccount: receiverAccount || merchant.accountNumber,
        senderAccount,
        source,
        rawMessage,
        rawPayload,
      });
    }
  }

  // Try matching an existing pending payment by trackerToken or transactionReference
  const query = [];
  if (trackerToken) query.push({ trackerToken });
  if (normalizedRef) {
    query.push({ transactionReference: normalizedRef });
    query.push({ transactionReference: normalizedRef.toUpperCase() });
  }

  const pendingPayment = query.length > 0 ? await SubscriptionPayment.findOne({ $or: query }) : null;
  if (!pendingPayment) {
    return {
      matched: false,
      receiptStored: Boolean(receipt),
      message: 'Easypaisa receipt stored and queued for automatic matching when customer submits TID.',
    };
  }

  const result = await processPaymentConfirmation({
    trackerToken: pendingPayment.trackerToken,
    transactionReference: pendingPayment.transactionReference,
    amount: Number(amount),
    currency,
    gatewayData: rawPayload,
    performedBy: `EASYPAISA_AUTO_VERIFIER (${source})`,
    verificationSource: source,
  });

  if (receipt && !receipt.consumed) {
    receipt.consumed = true;
    receipt.consumedByPaymentId = pendingPayment._id;
    receipt.consumedAt = new Date();
    await receipt.save();
  }

  return {
    matched: true,
    ...result,
  };
}

/**
 * Submit an Easypaisa Pay transfer TID for +92 3319300535 and trigger immediate automatic verification.
 */
export async function submitEasypaisaPayment({
  organizationId,
  planTier,
  transactionReference,
  senderAccount = '',
  renewalMethod = 'MANUAL',
}) {
  assertPlanAvailable(planTier);

  const normalizedRef = String(transactionReference || '').trim();
  if (normalizedRef.length < 6) {
    throw new Error('A valid Easypaisa Transaction ID (TID) of at least 6 characters is required.');
  }

  const duplicate = await SubscriptionPayment.findOne({
    transactionReference: { $in: [normalizedRef, normalizedRef.toUpperCase()] },
  });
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
    paymentMethod: 'EASYPAISA_PAY',
    gateway: 'EASYPAISA',
    merchantAccount: merchant.accountNumber,
    senderAccount: String(senderAccount || '').trim() || undefined,
    trackerToken,
    transactionReference: normalizedRef,
    idempotencyKey,
    renewalType: renewalMethod,
    status: 'PENDING',
  });

  // Immediately run automatic verification in case the Easypaisa receipt/API already confirmed it
  const autoResult = await attemptAutoVerifyEasypaisaPayment(payment).catch(() => ({ verified: false }));

  return {
    paymentId: payment._id,
    trackerToken,
    transactionReference: normalizedRef,
    planTier: selectedPlan.tier,
    planName: selectedPlan.name,
    amount: chargeAmount,
    currency: 'PKR',
    status: autoResult.verified ? 'SUCCESS' : 'PENDING',
    autoVerified: Boolean(autoResult.verified),
    easypaisaAccount: merchant,
    subscription: autoResult.subscription || null,
  };
}

/**
 * Background reconciliation job for pending Easypaisa payments.
 */
export async function runEasypaisaAutoVerificationJob() {
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const pendingPayments = await SubscriptionPayment.find({
    gateway: 'EASYPAISA',
    status: 'PENDING',
    createdAt: { $gte: sevenDaysAgo },
  }).limit(100);

  let verified = 0;
  for (const payment of pendingPayments) {
    const res = await attemptAutoVerifyEasypaisaPayment(payment).catch(() => ({ verified: false }));
    if (res.verified) verified++;
  }

  return { checked: pendingPayments.length, verified };
}

/**
 * Operator / fallback verification after confirming receipt on +92 3319300535.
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
    gatewayData: {
      provider: 'EASYPAISA',
      merchantAccount: payment.merchantAccount || getEasypaisaMerchantAccount().accountNumber,
      senderAccount: payment.senderAccount || null,
      verifiedBy: confirmedBy,
    },
    performedBy: confirmedBy,
    verificationSource: 'MANUAL_OPERATOR',
  });
}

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
 * Execute recurring auto-renewal check via Easypaisa Pay.
 */
export async function runAutomatedRenewalJob(organizationId = null) {
  const now = new Date();
  const dueThreshold = new Date(now.getTime() + 24 * 60 * 60 * 1000);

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
  const merchant = getEasypaisaMerchantAccount();

  for (const sub of dueSubscriptions) {
    if (sub.currentPeriodEnd > dueThreshold) {
      results.push({ subscriptionId: sub._id, status: 'SKIPPED_ALREADY_PAID' });
      continue;
    }

    const activePlan = resolvePlan(sub.planTier);
    const renewalAmount = sub.amount || activePlan.pricePKR || PLAN_PRICE_PKR;
    const txnRef = `EP-REC-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const trackerToken = `ep_rec_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

    const chargeApiUrl = process.env.EASYPAISA_AUTO_CHARGE_URL;
    const apiKey = process.env.EASYPAISA_API_KEY;

    if (!sub.gatewayRecurringToken && !(chargeApiUrl && apiKey)) {
      const failureReason = `Easypaisa recurring token not linked. Please send PKR ${renewalAmount} to ${merchant.accountNumber} and submit your TID.`;
      sub.autoChargeFailedAt = now;
      sub.autoChargeFailureReason = failureReason;
      if (now > sub.currentPeriodEnd) {
        sub.status = now <= sub.gracePeriodEnd ? 'GRACE_PERIOD' : 'PAST_DUE';
      }
      sub.auditTrail.push({
        action: 'AUTORENEW_MANUAL_TRANSFER_REQUIRED',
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
      paymentMethod: 'EASYPAISA_AUTO',
      gateway: 'EASYPAISA',
      merchantAccount: merchant.accountNumber,
      trackerToken,
      transactionReference: txnRef,
      renewalType: 'AUTO_RENEW',
      status: 'PENDING',
    });

    try {
      if (chargeApiUrl && apiKey) {
        const resp = await fetch(chargeApiUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            customerToken: sub.gatewayRecurringToken,
            amount: renewalAmount,
            currency: 'PKR',
            reference: txnRef,
            accountNumber: merchant.accountNumber,
          }),
        });

        const body = await resp.json().catch(() => ({}));
        if (!resp.ok || !['PAID', 'SUCCESS'].includes(String(body.status || '').toUpperCase())) {
          throw new Error(body.message || `Easypaisa recurring charge failed (HTTP ${resp.status})`);
        }

        await processPaymentConfirmation({
          trackerToken,
          transactionReference: body.transactionReference || txnRef,
          amount: renewalAmount,
          currency: 'PKR',
          gatewayData: body,
          performedBy: 'EASYPAISA_AUTO_CHARGE',
          verificationSource: 'MERCHANT_API',
        });

        results.push({ subscriptionId: sub._id, status: 'RENEWED', txnRef });
      } else {
        throw new Error('Easypaisa recurring charge API is not configured.');
      }
    } catch (err) {
      payment.status = 'FAILED';
      payment.failureReason = err.message || 'Easypaisa recurring debit failed';
      await payment.save();

      sub.autoChargeFailedAt = new Date();
      sub.autoChargeFailureReason = payment.failureReason;
      if (now > sub.currentPeriodEnd) {
        sub.status = now <= sub.gracePeriodEnd ? 'GRACE_PERIOD' : 'PAST_DUE';
      }
      sub.auditTrail.push({
        action: 'AUTORENEW_CHARGE_FAILED',
        details: `Recurring charge failed: ${sub.autoChargeFailureReason}.`,
        performedBy: 'SYSTEM_AUTORENEW_JOB',
      });
      await sub.save();

      results.push({ subscriptionId: sub._id, status: 'FAILED', reason: err.message });
    }
  }

  return results;
}

export function getDeploymentConnectivity() {
  const mongoUri = process.env.MONGO_URI || '';
  const isLocalDb = mongoUri.includes('127.0.0.1') || mongoUri.includes('localhost') || !mongoUri;

  return {
    isDevelopment: process.env.NODE_ENV !== 'production',
    deploymentType: isLocalDb ? 'LOCAL_ON_PREMISE' : 'CLOUD_HYBRID',
    databaseTarget: isLocalDb ? 'Localhost MongoDB (127.0.0.1)' : 'Remote MongoDB Cluster',
    easypaisaAutoVerifyAvailable: Boolean(process.env.EASYPAISA_WEBHOOK_SECRET || (process.env.EASYPAISA_VERIFY_API_URL && process.env.EASYPAISA_API_KEY)),
    smtpAvailable: Boolean(process.env.SMTP_USER),
  };
}
