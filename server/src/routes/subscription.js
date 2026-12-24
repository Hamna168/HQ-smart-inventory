import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import SubscriptionPayment from '../models/SubscriptionPayment.js';
import PaymentWebhookLog from '../models/PaymentWebhookLog.js';
import {
  SUBSCRIPTION_PLANS,
  getEasypaisaMerchantAccount,
  getOrCreateSubscription,
  initiateEasypaisaPayment,
  submitEasypaisaPayment,
  attemptAutoVerifyEasypaisaPayment,
  ingestEasypaisaReceipt,
  parseEasypaisaSmsMessage,
  verifyEasypaisaPayment,
  verifyWebhookSignature,
  processPaymentConfirmation,
  updateRenewalPreferences,
  runAutomatedRenewalJob,
  getDeploymentConnectivity,
} from '../services/subscriptionService.js';
import { logAudit } from '../services/auditLogger.js';

const router = Router();

function isValidVendorAdminKey(providedKey) {
  const expectedKey = process.env.VENDOR_ADMIN_KEY;
  if (!expectedKey || !providedKey || typeof providedKey !== 'string') return false;
  const a = Buffer.from(providedKey.trim());
  const b = Buffer.from(expectedKey.trim());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// GET /api/subscription/status - Check organization subscription & billing health
router.get('/status', requireAuth, async (req, res, next) => {
  try {
    const sub = await getOrCreateSubscription(req.user.organizationId);
    const now = new Date();

    const currentPeriodEnd = sub.currentPeriodEnd ? new Date(sub.currentPeriodEnd) : null;
    const gracePeriodEnd = sub.gracePeriodEnd ? new Date(sub.gracePeriodEnd) : null;

    let daysRemaining = 0;
    if (currentPeriodEnd && currentPeriodEnd > now) {
      daysRemaining = Math.ceil((currentPeriodEnd - now) / (1000 * 60 * 60 * 24));
    }

    let graceDaysRemaining = 0;
    const inGracePeriod = Boolean(currentPeriodEnd && now > currentPeriodEnd && gracePeriodEnd && now <= gracePeriodEnd);
    if (inGracePeriod && gracePeriodEnd) {
      graceDaysRemaining = Math.max(0, Math.ceil((gracePeriodEnd - now) / (1000 * 60 * 60 * 24)));
    }

    res.json({
      id: sub._id,
      organizationId: sub.organizationId,
      planTier: sub.planTier || 'STARTER',
      planId: sub.planId,
      planName: sub.planName,
      amount: sub.amount,
      currency: sub.currency,
      billingInterval: sub.billingInterval,
      renewalMethod: sub.renewalMethod,
      autoRenew: sub.autoRenew,
      status: sub.getComputedStatus(),
      currentPeriodStart: sub.currentPeriodStart,
      currentPeriodEnd: sub.currentPeriodEnd,
      gracePeriodEnd: sub.gracePeriodEnd,
      daysRemaining,
      inGracePeriod,
      graceDaysRemaining,
      hasActiveAccess: sub.hasAccess(),
      lastPaymentDate: sub.lastPaymentDate,
      lastPaymentReference: sub.lastPaymentReference,
      lastPaymentAmount: sub.lastPaymentAmount,
      autoChargeFailedAt: sub.autoChargeFailedAt,
      autoChargeFailureReason: sub.autoChargeFailureReason,
      connectivity: getDeploymentConnectivity(),
      easypaisaAccount: getEasypaisaMerchantAccount(),
      plans: Object.values(SUBSCRIPTION_PLANS),
    });
  } catch (e) {
    next(e);
  }
});

// POST /api/subscription/easypaisa-initiate - Create tracked PAYMENT_PENDING EasyPaisa session
router.post('/easypaisa-initiate', requireAuth, requireRole('OrganizationOwner', 'admin'), async (req, res, next) => {
  try {
    const schema = z.object({
      planTier: z.enum(['STARTER', 'GROWTH', 'ENTERPRISE']).optional(),
      renewalMethod: z.enum(['MANUAL', 'AUTO_RENEW']).default('MANUAL'),
    });
    const data = schema.parse(req.body || {});
    const session = await initiateEasypaisaPayment({
      organizationId: req.user.organizationId,
      planTier: data.planTier,
      renewalMethod: data.renewalMethod,
    });

    await logAudit({
      req,
      organizationId: req.user.organizationId,
      action: 'SUBSCRIPTION_EASYPAISA_INITIATED',
      entityType: 'SubscriptionPayment',
      entityId: session.paymentId,
      summary: `Initiated EasyPaisa payment session ${session.gatewayTrackerToken} for PKR ${session.amount} (PAYMENT_PENDING)`,
    });

    res.status(201).json({
      ok: true,
      message: `EasyPaisa payment session created (${session.gatewayTrackerToken}). Awaiting confirmation.`,
      ...session,
    });
  } catch (e) {
    if (e.status === 400) return res.status(400).json({ message: e.message });
    next(e);
  }
});

// POST /api/subscription/easypaisa-submit - Submit Easypaisa transfer TID for +92 3319300535
router.post('/easypaisa-submit', requireAuth, requireRole('OrganizationOwner', 'admin'), async (req, res, next) => {
  try {
    const schema = z.object({
      planTier: z.enum(['STARTER', 'GROWTH', 'ENTERPRISE']).optional(),
      transactionReference: z.string().trim().min(6, 'Easypaisa Transaction ID (TID) must be at least 6 characters'),
      senderAccount: z.string().trim().max(25).optional(),
      renewalMethod: z.enum(['MANUAL', 'AUTO_RENEW']).default('MANUAL'),
    });
    const data = schema.parse(req.body);

    const submitted = await submitEasypaisaPayment({
      organizationId: req.user.organizationId,
      planTier: data.planTier,
      transactionReference: data.transactionReference,
      senderAccount: data.senderAccount,
      renewalMethod: data.renewalMethod,
    });

    await logAudit({
      req,
      organizationId: req.user.organizationId,
      action: submitted.autoVerified ? 'SUBSCRIPTION_EASYPAISA_AUTO_VERIFIED' : 'SUBSCRIPTION_EASYPAISA_SUBMITTED',
      entityType: 'SubscriptionPayment',
      entityId: submitted.paymentId,
      summary: submitted.autoVerified
        ? `Easypaisa TID ${submitted.transactionReference} automatically verified for PKR ${submitted.amount}`
        : `Submitted Easypaisa TID ${submitted.transactionReference} for PKR ${submitted.amount} to ${submitted.easypaisaAccount.accountNumber}`,
    });

    res.status(201).json({
      ok: true,
      message: submitted.autoVerified
        ? `Easypaisa payment ${submitted.transactionReference} verified automatically! Your subscription is now active.`
        : `Easypaisa TID ${submitted.transactionReference} submitted to ${submitted.easypaisaAccount.accountNumber}. Automatic verification is in progress.`,
      ...submitted,
    });
  } catch (e) {
    if (e.status === 400 || e.message?.includes('already been submitted') || e.message?.includes('Transaction ID')) {
      return res.status(400).json({ message: e.message });
    }
    next(e);
  }
});

// GET /api/subscription/payment-status/:tid - Check status of a specific EasyPaisa TID / tracker token
router.get('/payment-status/:tid', requireAuth, async (req, res, next) => {
  try {
    const tid = String(req.params.tid || '').trim();
    if (!tid) {
      return res.status(400).json({ message: 'Transaction ID (TID) is required.' });
    }

    const payment = await SubscriptionPayment.findOne({
      organizationId: req.user.organizationId,
      $or: [
        { transactionReference: tid },
        { transactionReference: tid.toUpperCase() },
        { trackerToken: tid },
      ],
    }).sort({ createdAt: -1 });

    if (!payment) {
      return res.status(404).json({ message: `No payment record found for TID "${tid}".` });
    }

    // Attempt automatic verification if still pending
    if (['PENDING', 'PAYMENT_PENDING'].includes(payment.status)) {
      await attemptAutoVerifyEasypaisaPayment(payment).catch(() => {});
    }

    const refreshedPayment = await SubscriptionPayment.findById(payment._id);
    const sub = await getOrCreateSubscription(req.user.organizationId);

    const normalizedStatus =
      refreshedPayment.status === 'SUCCESS' ? 'APPROVED' :
      refreshedPayment.status === 'FAILED' || refreshedPayment.status === 'CANCELLED' ? 'REJECTED' :
      'PENDING';

    res.json({
      ok: true,
      tid,
      paymentId: refreshedPayment._id,
      status: normalizedStatus,
      rawStatus: refreshedPayment.status,
      amount: refreshedPayment.amount,
      planTier: refreshedPayment.planTier,
      subscriptionStatus: sub.getComputedStatus(),
      hasActiveAccess: sub.hasAccess(),
      currentPeriodEnd: sub.currentPeriodEnd,
      failureReason: refreshedPayment.failureReason || null,
    });
  } catch (e) {
    next(e);
  }
});

// GET /api/subscription/admin/pending - List pending EasyPaisa payments for Platform Admin review
router.get('/admin/pending', requireAuth, async (req, res, next) => {
  try {
    const role = String(req.user.role || '').replace(/[\s_-]+/g, '').toLowerCase();
    if (!['admin', 'superadmin', 'platformadmin'].includes(role)) {
      return res.status(403).json({ message: 'Forbidden: Platform Admin privileges required.' });
    }

    const pending = await SubscriptionPayment.find({
      status: { $in: ['PENDING', 'PAYMENT_PENDING'] },
    })
      .populate('organizationId', 'name code')
      .sort({ createdAt: -1 })
      .limit(100);

    res.json(pending);
  } catch (e) {
    next(e);
  }
});

// POST /api/subscription/admin/payments/:paymentId/decision - One-click Approve / Reject for Platform Admin
router.post('/admin/payments/:paymentId/decision', requireAuth, async (req, res, next) => {
  try {
    const role = String(req.user.role || '').replace(/[\s_-]+/g, '').toLowerCase();
    if (!['admin', 'superadmin', 'platformadmin'].includes(role)) {
      return res.status(403).json({ message: 'Forbidden: Platform Admin privileges required.' });
    }

    const schema = z.object({
      decision: z.enum(['APPROVE', 'REJECT']),
      reason: z.string().trim().max(300).optional().default(''),
    });
    const { decision, reason } = schema.parse(req.body || {});

    const payment = await SubscriptionPayment.findById(req.params.paymentId);
    if (!payment) {
      return res.status(404).json({ message: 'Payment record not found.' });
    }

    if (decision === 'REJECT') {
      payment.status = 'FAILED';
      payment.failureReason = reason || 'Rejected by Platform Admin after verification.';
      await payment.save();

      await logAudit({
        req,
        organizationId: payment.organizationId,
        action: 'SUBSCRIPTION_PAYMENT_REJECTED',
        entityType: 'SubscriptionPayment',
        entityId: payment._id,
        summary: `Platform Admin rejected EasyPaisa TID ${payment.transactionReference || payment.trackerToken}: ${payment.failureReason}`,
      });

      return res.json({
        ok: true,
        status: 'REJECTED',
        message: 'Payment rejected.',
        payment,
      });
    }

    const result = await processPaymentConfirmation({
      trackerToken: payment.trackerToken,
      transactionReference: payment.transactionReference || `ADMIN-APPR-${Date.now()}`,
      amount: payment.amount,
      currency: payment.currency || 'PKR',
      gatewayData: { approvedBy: req.user.email, decision: 'APPROVE' },
      performedBy: `PLATFORM_ADMIN (${req.user.name || req.user.email})`,
      verificationSource: 'PLATFORM_ADMIN_APPROVAL',
    });

    await logAudit({
      req,
      organizationId: payment.organizationId,
      action: 'SUBSCRIPTION_PAYMENT_APPROVED',
      entityType: 'SubscriptionPayment',
      entityId: payment._id,
      summary: `Platform Admin approved EasyPaisa TID ${payment.transactionReference || payment.trackerToken} (PKR ${payment.amount}). Subscription ACTIVE through ${result.subscription.currentPeriodEnd.toISOString().split('T')[0]}.`,
    });

    res.json({
      ok: true,
      status: 'APPROVED',
      message: `Payment approved! Subscription is now ACTIVE (${result.subscription.planTier}).`,
      alreadyProcessed: result.alreadyProcessed,
      subscriptionStatus: result.subscription.status,
      hasActiveAccess: result.subscription.hasAccess(),
      currentPeriodEnd: result.subscription.currentPeriodEnd,
    });
  } catch (e) {
    next(e);
  }
});

// POST /api/subscription/easypaisa-check - Trigger immediate automatic verification check for pending payment
router.post('/easypaisa-check', requireAuth, async (req, res, next) => {
  try {
    const pending = await SubscriptionPayment.findOne({
      organizationId: req.user.organizationId,
      gateway: 'EASYPAISA',
      status: { $in: ['PENDING', 'PAYMENT_PENDING'] },
    }).sort({ createdAt: -1 });

    if (!pending) {
      return res.json({ ok: true, verified: false, hasPending: false });
    }

    const result = await attemptAutoVerifyEasypaisaPayment(pending);
    res.json({
      ok: true,
      hasPending: !result.verified,
      verified: Boolean(result.verified),
      subscriptionStatus: result.subscription?.status || null,
    });
  } catch (e) {
    next(e);
  }
});

// POST /api/subscription/webhook & /easypaisa-webhook - Cryptographically verified Easypaisa IPN webhook
async function handleEasypaisaWebhook(req, res) {
  try {
    const signature = req.headers['x-easypaisa-signature'] || req.headers['x-signature'];
    const payload = req.body;

    if (!signature) {
      return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Missing required cryptographic webhook signature header' });
    }

    const rawBody = req.rawBody || (typeof req.body === 'string' ? req.body : JSON.stringify(req.body));
    const isValid = verifyWebhookSignature({
      rawBody,
      signatureHeader: signature,
    });

    if (!isValid) {
      await PaymentWebhookLog.create({
        gateway: 'EASYPAISA',
        eventType: 'WEBHOOK_RECEIVED',
        gatewayTrackerToken: payload?.data?.token || payload?.trackerToken || undefined,
        transactionReference: payload?.data?.ref || payload?.transactionReference || undefined,
        signatureValid: false,
        status: 'REJECTED_INVALID_SIGNATURE',
        payload: payload || {},
        responseSummary: 'HMAC-SHA256 signature verification failed',
      }).catch(() => {});
      return res.status(401).json({ error: 'INVALID_SIGNATURE', message: 'Cryptographic webhook signature verification failed' });
    }

    const trackerToken = payload?.data?.token || payload?.trackerToken;
    const transactionReference = payload?.data?.ref || payload?.transactionReference || payload?.tid;
    const amount = payload?.data?.amount !== undefined ? payload?.data?.amount : payload?.amount;
    const currency = payload?.data?.currency || payload?.currency;
    const senderAccount = payload?.data?.senderAccount || payload?.senderAccount;
    const eventId = payload?.eventId || `wh_${trackerToken || ''}_${transactionReference || ''}`;

    if (!trackerToken || typeof trackerToken !== 'string') {
      return res.status(400).json({ error: 'BAD_REQUEST', message: 'Incomplete webhook payload: missing required trackerToken' });
    }

    if (amount === undefined || amount === null || typeof amount !== 'number' || Number.isNaN(amount)) {
      return res.status(400).json({ error: 'BAD_REQUEST', message: 'Incomplete webhook payload: missing or invalid amount' });
    }

    if (!currency || typeof currency !== 'string') {
      return res.status(400).json({ error: 'BAD_REQUEST', message: 'Incomplete webhook payload: missing required currency' });
    }

    if (!transactionReference || typeof transactionReference !== 'string') {
      return res.status(400).json({ error: 'BAD_REQUEST', message: 'Incomplete webhook payload: missing required transactionReference' });
    }

    // Replay attack / idempotency guard
    const priorEvent = await PaymentWebhookLog.findOne({
      eventId,
      status: 'PROCESSED',
    }).catch(() => null);
    if (priorEvent) {
      return res.json({
        ok: true,
        received: true,
        alreadyProcessed: true,
        message: 'Duplicate webhook event ignored (idempotent).',
      });
    }

    const result = await ingestEasypaisaReceipt({
      trackerToken,
      transactionReference,
      amount,
      currency,
      senderAccount,
      source: 'WEBHOOK',
      rawPayload: payload,
    });

    if (!result.matched) {
      await PaymentWebhookLog.create({
        gateway: 'EASYPAISA',
        eventType: 'WEBHOOK_RECEIVED',
        gatewayTrackerToken: trackerToken,
        transactionReference,
        signatureValid: true,
        status: 'FAILED',
        payload,
        responseSummary: 'No matching payment record found',
      }).catch(() => {});
      return res.status(400).json({ error: 'PAYMENT_VERIFICATION_FAILED', message: `Payment record not found for tracker: ${trackerToken || transactionReference}` });
    }

    await PaymentWebhookLog.findOneAndUpdate(
      { eventId },
      {
        organizationId: result.payment?.organizationId,
        paymentId: result.payment?._id,
        gateway: 'EASYPAISA',
        eventType: 'WEBHOOK_RECEIVED',
        eventId,
        gatewayTrackerToken: trackerToken,
        transactionReference,
        signatureValid: true,
        status: result.alreadyProcessed ? 'DUPLICATE_IGNORED' : 'PROCESSED',
        payload,
        responseSummary: result.alreadyProcessed ? 'Already processed' : 'Subscription activated/extended',
        processedAt: new Date(),
      },
      { upsert: true, new: true }
    ).catch(() => {});

    res.json({
      ok: true,
      received: true,
      alreadyProcessed: result.alreadyProcessed,
      inGracePeriod: false,
      hasActiveAccess: result.subscription.hasAccess(),
      subscriptionStatus: result.subscription.status,
      nextRenewalDate: result.subscription.currentPeriodEnd,
    });
  } catch (e) {
    console.error('[Easypaisa Webhook Error]:', e.message);
    res.status(400).json({ error: 'PAYMENT_VERIFICATION_FAILED', message: e.message });
  }
}

router.post('/webhook', handleEasypaisaWebhook);
router.post('/easypaisa-webhook', handleEasypaisaWebhook);

// POST /api/subscription/easypaisa-sms-webhook - Automated SMS/notification forwarder for +92 3319300535
router.post('/easypaisa-sms-webhook', async (req, res, next) => {
  try {
    const signature = req.headers['x-easypaisa-signature'] || req.headers['x-signature'];
    const rawBody = req.rawBody || (typeof req.body === 'string' ? req.body : JSON.stringify(req.body));
    const hasValidSig = signature ? verifyWebhookSignature({ rawBody, signatureHeader: signature }) : false;
    const hasValidKey = isValidVendorAdminKey(req.headers['x-vendor-admin-key']);

    if (!hasValidSig && !hasValidKey) {
      return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Valid Easypaisa signature or vendor admin key is required.' });
    }

    const schema = z.object({
      smsText: z.string().optional(),
      transactionReference: z.string().trim().optional(),
      amount: z.number().positive().optional(),
      senderAccount: z.string().trim().optional(),
      receiverAccount: z.string().trim().optional(),
    });
    const body = schema.parse(req.body);

    let parsed = {
      transactionReference: body.transactionReference,
      amount: body.amount,
      senderAccount: body.senderAccount,
    };

    if (body.smsText) {
      const fromSms = parseEasypaisaSmsMessage(body.smsText);
      parsed = {
        transactionReference: body.transactionReference || fromSms.transactionReference,
        amount: body.amount || fromSms.amount,
        senderAccount: body.senderAccount || fromSms.senderAccount,
      };
    }

    if (!parsed.transactionReference || !parsed.amount) {
      return res.status(400).json({ error: 'BAD_REQUEST', message: 'transactionReference and amount (or parseable smsText) are required.' });
    }

    const result = await ingestEasypaisaReceipt({
      transactionReference: parsed.transactionReference,
      amount: parsed.amount,
      currency: 'PKR',
      receiverAccount: body.receiverAccount || getEasypaisaMerchantAccount().accountNumber,
      senderAccount: parsed.senderAccount,
      source: 'SMS_FORWARDER',
      rawMessage: body.smsText,
      rawPayload: body,
    });

    res.json({
      ok: true,
      ...result,
    });
  } catch (e) {
    if (e.message?.includes('Could not extract')) {
      return res.status(400).json({ error: 'BAD_REQUEST', message: e.message });
    }
    next(e);
  }
});

// POST /api/subscription/easypaisa-verify - Operator fallback verification for +92 3319300535
router.post('/easypaisa-verify', async (req, res, next) => {
  try {
    const providedKey = req.headers['x-vendor-admin-key'];
    if (!isValidVendorAdminKey(providedKey)) {
      return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Valid vendor admin key is required to verify Easypaisa transfers.' });
    }

    const schema = z.object({
      transactionReference: z.string().trim().optional(),
      trackerToken: z.string().trim().optional(),
      confirmedBy: z.string().trim().optional(),
    }).refine(d => Boolean(d.transactionReference || d.trackerToken), {
      message: 'transactionReference or trackerToken is required',
    });

    const data = schema.parse(req.body);
    const result = await verifyEasypaisaPayment(data);

    res.json({
      ok: true,
      alreadyProcessed: result.alreadyProcessed,
      subscriptionStatus: result.subscription.status,
      nextRenewalDate: result.subscription.currentPeriodEnd,
    });
  } catch (e) {
    if (e.message?.includes('not found')) {
      return res.status(404).json({ message: e.message });
    }
    next(e);
  }
});

// POST /api/subscription/easypaisa-mock-webhook - Strictly non-production sandbox webhook trigger
router.post('/easypaisa-mock-webhook', requireAuth, requireRole('OrganizationOwner', 'admin'), async (req, res, next) => {
  try {
    if (process.env.NODE_ENV === 'production') {
      return res.status(403).json({
        error: 'FORBIDDEN_IN_PRODUCTION',
        message: 'Mock webhook endpoint is strictly disabled in production.',
      });
    }

    const schema = z.object({
      gatewayTrackerToken: z.string().min(1).optional(),
      trackerToken: z.string().min(1).optional(),
    }).refine(d => Boolean(d.gatewayTrackerToken || d.trackerToken), {
      message: 'gatewayTrackerToken or trackerToken is required',
    });
    const parsed = schema.parse(req.body);
    const token = parsed.gatewayTrackerToken || parsed.trackerToken;

    const payment = await SubscriptionPayment.findOne({
      trackerToken: token,
      organizationId: req.user.organizationId,
    });
    if (!payment) {
      return res.status(404).json({ message: `Payment session not found for tracker ${token}` });
    }

    const tid = payment.transactionReference || `MOCK-EP-${Date.now()}`;
    const result = await processPaymentConfirmation({
      trackerToken: token,
      transactionReference: tid,
      amount: payment.amount,
      currency: payment.currency || 'PKR',
      gatewayData: { mockWebhook: true, triggeredBy: req.user.email },
      performedBy: `EASYPAISA_MOCK_WEBHOOK (${req.user.name})`,
      verificationSource: 'MOCK_WEBHOOK',
    });

    await PaymentWebhookLog.create({
      organizationId: req.user.organizationId,
      paymentId: payment._id,
      gateway: 'EASYPAISA',
      eventType: 'MOCK_WEBHOOK_TRIGGERED',
      eventId: `mock_${token}_${Date.now()}`,
      gatewayTrackerToken: token,
      transactionReference: tid,
      signatureValid: true,
      status: result.alreadyProcessed ? 'DUPLICATE_IGNORED' : 'PROCESSED',
      payload: { token, tid, amount: payment.amount, currency: 'PKR' },
      responseSummary: 'Sandbox mock webhook activated subscription',
      processedAt: new Date(),
    }).catch(() => {});

    res.json({
      ok: true,
      message: 'EasyPaisa sandbox webhook processed! Subscription is now ACTIVE.',
      alreadyProcessed: result.alreadyProcessed,
      inGracePeriod: false,
      hasActiveAccess: result.subscription.hasAccess(),
      subscriptionStatus: result.subscription.status,
      nextRenewalDate: result.subscription.currentPeriodEnd,
      gracePeriodEnd: result.subscription.gracePeriodEnd,
    });
  } catch (e) {
    next(e);
  }
});

// POST /api/subscription/simulate-confirmation - Non-production sandbox test helper only
router.post('/simulate-confirmation', requireAuth, requireRole('OrganizationOwner', 'admin'), async (req, res, next) => {
  try {
    if (process.env.NODE_ENV === 'production') {
      return res.status(403).json({
        error: 'FORBIDDEN_IN_PRODUCTION',
        message: 'Payment simulation is disabled in production. Easypaisa verification is handled automatically.',
      });
    }

    const schema = z.object({
      trackerToken: z.string().min(1),
    });
    const { trackerToken } = schema.parse(req.body);
    const pendingPayment = await SubscriptionPayment.findOne({ trackerToken, organizationId: req.user.organizationId });
    const simAmount = pendingPayment?.amount || 500;

    const result = await processPaymentConfirmation({
      trackerToken,
      transactionReference: pendingPayment?.transactionReference || `SIM-EP-${Date.now()}`,
      amount: simAmount,
      currency: 'PKR',
      gatewayData: { simulator: true, confirmedBy: req.user.email },
      performedBy: `SANDBOX_SIMULATION (${req.user.name})`,
      verificationSource: 'SANDBOX_SIMULATOR',
    });

    await logAudit({
      req,
      organizationId: req.user.organizationId,
      action: 'SUBSCRIPTION_PAYMENT_SIMULATED',
      entityType: 'Subscription',
      entityId: result.subscription._id,
      summary: `Verified sandbox Easypaisa payment of PKR ${simAmount}. Subscription extended to ${result.subscription.currentPeriodEnd?.toISOString().split('T')[0]}`,
    });

    res.json({
      ok: true,
      message: 'Easypaisa payment confirmed! Subscription access is now active.',
      alreadyProcessed: result.alreadyProcessed,
      subscription: {
        status: result.subscription.status,
        currentPeriodStart: result.subscription.currentPeriodStart,
        currentPeriodEnd: result.subscription.currentPeriodEnd,
        gracePeriodEnd: result.subscription.gracePeriodEnd,
        renewalMethod: result.subscription.renewalMethod,
        autoRenew: result.subscription.autoRenew,
      },
    });
  } catch (e) {
    next(e);
  }
});

// PUT /api/subscription/renewal-preferences - Toggle Auto-Renew / Manual
router.put('/renewal-preferences', requireAuth, requireRole('OrganizationOwner', 'admin'), async (req, res, next) => {
  try {
    const schema = z.object({
      renewalMethod: z.enum(['MANUAL', 'AUTO_RENEW']).optional(),
      autoRenew: z.boolean().optional(),
    });
    const data = schema.parse(req.body);

    const sub = await updateRenewalPreferences(req.user.organizationId, data);

    await logAudit({
      req,
      organizationId: req.user.organizationId,
      action: 'SUBSCRIPTION_RENEWAL_PREFERENCE_CHANGED',
      entityType: 'Subscription',
      entityId: sub._id,
      summary: `Changed renewal preference to ${sub.renewalMethod} (autoRenew: ${sub.autoRenew})`,
    });

    res.json({
      ok: true,
      renewalMethod: sub.renewalMethod,
      autoRenew: sub.autoRenew,
      message: sub.autoRenew
        ? `Automatic renewal enabled for PKR ${sub.amount || 500} per cycle.`
        : 'Automatic renewal disabled. Access continues through your paid period and 3-day grace period.',
    });
  } catch (e) {
    next(e);
  }
});

// GET /api/subscription/payments - Billing history & invoices
router.get('/payments', requireAuth, async (req, res, next) => {
  try {
    const payments = await SubscriptionPayment.find({
      organizationId: req.user.organizationId,
    }).sort({ createdAt: -1 });

    res.json(payments);
  } catch (e) {
    next(e);
  }
});

// POST /api/subscription/run-auto-renew - Trigger recurring renewal job (Platform Cron global; Tenant Admin org-scoped)
router.post('/run-auto-renew', async (req, res, next) => {
  try {
    if (isValidVendorAdminKey(req.headers['x-vendor-admin-key'])) {
      const results = await runAutomatedRenewalJob();
      return res.json({ ok: true, scope: 'global', processed: results.length, results });
    }

    return requireAuth(req, res, () => requireRole('OrganizationOwner', 'admin')(req, res, async () => {
      try {
        const results = await runAutomatedRenewalJob(req.user.organizationId);
        res.json({ ok: true, scope: 'organization', processed: results.length, results });
      } catch (err) {
        next(err);
      }
    }));
  } catch (e) {
    next(e);
  }
});

// GET /api/subscription/connectivity - Check deployment target and Easypaisa auto-verify status
router.get('/connectivity', requireAuth, (req, res) => {
  res.json(getDeploymentConnectivity());
});

export default router;
