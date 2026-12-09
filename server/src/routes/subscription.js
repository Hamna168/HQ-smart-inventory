import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import Subscription from '../models/Subscription.js';
import SubscriptionPayment from '../models/SubscriptionPayment.js';
import {
  SUBSCRIPTION_PLANS,
  getEasypaisaMerchantAccount,
  getOrCreateSubscription,
  createCheckoutSession,
  submitEasypaisaPayment,
  verifyEasypaisaPayment,
  verifyWebhookSignature,
  processPaymentConfirmation,
  updateRenewalPreferences,
  runAutomatedRenewalJob,
  generateOfflineLicenseToken,
  applyOfflineLicenseKey,
  getDeploymentConnectivity,
} from '../services/subscriptionService.js';
import { logAudit } from '../services/auditLogger.js';

const router = Router();

function isValidVendorAdminKey(providedKey) {
  const expectedKey = process.env.VENDOR_ADMIN_KEY || process.env.LICENSE_SECRET;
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
      deploymentMode: sub.deploymentMode || 'HYBRID',
      offlineLicense: sub.offlineLicense,
      connectivity: getDeploymentConnectivity(),
      easypaisaAccount: getEasypaisaMerchantAccount(),
      plans: Object.values(SUBSCRIPTION_PLANS),
    });
  } catch (e) {
    next(e);
  }
});

// POST /api/subscription/checkout - Initiate hosted payment session
router.post('/checkout', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const schema = z.object({
      renewalMethod: z.enum(['MANUAL', 'AUTO_RENEW']).default('MANUAL'),
      planTier: z.enum(['STARTER', 'GROWTH', 'ENTERPRISE']).optional(),
    });
    const { renewalMethod, planTier } = schema.parse(req.body);

    const session = await createCheckoutSession({
      organizationId: req.user.organizationId,
      user: req.user,
      renewalMethod,
      planTier,
    });

    await logAudit({
      req,
      organizationId: req.user.organizationId,
      action: 'SUBSCRIPTION_CHECKOUT_INITIATED',
      entityType: 'SubscriptionPayment',
      entityId: session.paymentId,
      summary: `Initiated checkout for PKR ${session.amount} (${renewalMethod})`,
    });

    res.json(session);
  } catch (e) {
    next(e);
  }
});

// POST /api/subscription/webhook - Safepay / PayFast server-to-server confirmation
// Cryptographically verified, idempotent, updates subscription access
router.post('/webhook', async (req, res) => {
  try {
    const signature = req.headers['x-sfpy-signature'] || req.headers['x-sfp-signature'] || req.headers['x-signature'];
    const payload = req.body;

    // Strict signature enforcement (OWASP ASVS 13.2)
    if (!signature) {
      console.warn('[Webhook Security Alert]: Received unsigned webhook request. Dropping.');
      return res.status(401).json({ error: 'UNAUTHORIZED', message: 'Missing required cryptographic webhook signature header' });
    }

    const rawBody = req.rawBody || (typeof req.body === 'string' ? req.body : JSON.stringify(req.body));
    const isValid = verifyWebhookSignature({
      rawBody,
      signatureHeader: signature,
    });

    if (!isValid) {
      console.warn('[Webhook Security Alert]: Invalid cryptographic signature received. Dropping.');
      return res.status(401).json({ error: 'INVALID_SIGNATURE', message: 'Cryptographic webhook signature verification failed' });
    }

    // Safepay / generic merchant webhook payload structure:
    // payload.data.token / payload.data.tracker / payload.trackerToken
    const trackerToken = payload?.data?.token || payload?.trackerToken;
    const transactionReference = payload?.data?.ref || payload?.transactionReference;
    const amount = payload?.data?.amount !== undefined ? payload?.data?.amount : payload?.amount;
    const currency = payload?.data?.currency || payload?.currency;

    // Reject incomplete payment events without default assumptions (OWASP ASVS 13.1)
    if (!trackerToken || typeof trackerToken !== 'string') {
      return res.status(400).json({ error: 'BAD_REQUEST', message: 'Incomplete webhook payload: missing required trackerToken' });
    }

    if (amount === undefined || amount === null || typeof amount !== 'number' || isNaN(amount)) {
      return res.status(400).json({ error: 'BAD_REQUEST', message: 'Incomplete webhook payload: missing or invalid amount' });
    }

    if (!currency || typeof currency !== 'string') {
      return res.status(400).json({ error: 'BAD_REQUEST', message: 'Incomplete webhook payload: missing required currency' });
    }

    if (!transactionReference || typeof transactionReference !== 'string') {
      return res.status(400).json({ error: 'BAD_REQUEST', message: 'Incomplete webhook payload: missing required transactionReference' });
    }

    const result = await processPaymentConfirmation({
      trackerToken,
      transactionReference,
      amount,
      currency,
      gatewayData: payload,
      performedBy: 'SAFEPAY_WEBHOOK',
    });

    res.json({
      ok: true,
      received: true,
      alreadyProcessed: result.alreadyProcessed,
      subscriptionStatus: result.subscription.status,
      nextRenewalDate: result.subscription.currentPeriodEnd,
    });
  } catch (e) {
    console.error('[Subscription Webhook Error]:', e.message);
    res.status(400).json({ error: 'PAYMENT_VERIFICATION_FAILED', message: e.message });
  }
});

// POST /api/subscription/easypaisa-submit - Submit Easypaisa transfer TID for +92 3319300535
router.post('/easypaisa-submit', requireAuth, requireRole('admin'), async (req, res, next) => {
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
      action: 'SUBSCRIPTION_EASYPAISA_SUBMITTED',
      entityType: 'SubscriptionPayment',
      entityId: submitted.paymentId,
      summary: `Submitted Easypaisa TID ${submitted.transactionReference} for PKR ${submitted.amount} to ${submitted.easypaisaAccount.accountNumber}`,
    });

    res.status(201).json({
      ok: true,
      message: `Easypaisa transfer reference ${submitted.transactionReference} submitted for verification on ${submitted.easypaisaAccount.accountNumber}.`,
      ...submitted,
    });
  } catch (e) {
    if (e.message?.includes('already been submitted') || e.message?.includes('Transaction ID')) {
      return res.status(400).json({ message: e.message });
    }
    next(e);
  }
});

// POST /api/subscription/easypaisa-verify - Platform/Vendor verification after confirming receipt on +92 3319300535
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

// POST /api/subscription/simulate-confirmation - Sandbox Test Simulator for Demo / Staging Only
router.post('/simulate-confirmation', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    // Release Blocker Guard: Never permit simulation in production
    if (process.env.NODE_ENV === 'production') {
      return res.status(403).json({
        error: 'FORBIDDEN_IN_PRODUCTION',
        message: 'Payment simulation is strictly disabled in production. Payments must be confirmed via authentic merchant gateway webhooks.',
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
      transactionReference: `SIM-PKR-${Date.now()}`,
      amount: simAmount,
      currency: 'PKR',
      organizationId: req.user.organizationId,
      gatewayData: { simulator: true, confirmedBy: req.user.email },
      performedBy: `USER_SIMULATION (${req.user.name})`,
    });

    await logAudit({
      req,
      organizationId: req.user.organizationId,
      action: 'SUBSCRIPTION_PAYMENT_SIMULATED',
      entityType: 'Subscription',
      entityId: result.subscription._id,
      summary: `Verified test payment of PKR ${simAmount}. Subscription extended to ${result.subscription.currentPeriodEnd?.toISOString().split('T')[0]}`,
    });

    res.json({
      ok: true,
      message: 'Payment confirmed and verified. Subscription access is now active!',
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
router.put('/renewal-preferences', requireAuth, requireRole('admin'), async (req, res, next) => {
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
        ? `Automatic renewal enabled. Your account will automatically renew for PKR ${sub.amount || 500} on renewal date.`
        : 'Automatic renewal disabled. Access will continue through your paid period and 3-day grace period.',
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

// POST /api/subscription/run-auto-renew - Trigger recurring renewal job (Platform Cron runs globally; Tenant Admin scoped to own org)
router.post('/run-auto-renew', async (req, res, next) => {
  try {
    if (isValidVendorAdminKey(req.headers['x-vendor-admin-key'])) {
      const results = await runAutomatedRenewalJob();
      return res.json({ ok: true, scope: 'global', processed: results.length, results });
    }

    return requireAuth(req, res, () => requireRole('admin')(req, res, async () => {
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

// GET /api/subscription/connectivity - Check offline/online network and database target
router.get('/connectivity', requireAuth, (req, res) => {
  res.json(getDeploymentConnectivity());
});

// POST /api/subscription/activate-offline-license - Activate local cryptographic lease
// Strict Trust Boundary: Accepts authentic offline licenses issued by the vendor authority.
router.post('/activate-offline-license', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const schema = z.object({
      licenseKey: z.string().min(10, 'A valid Base64 signed offline license key string is required'),
    });
    const { licenseKey } = schema.parse(req.body);

    const result = await applyOfflineLicenseKey({
      organizationId: req.user.organizationId,
      licenseKey: licenseKey.trim(),
      performedBy: req.user.email,
    });

    await logAudit({
      req,
      organizationId: req.user.organizationId,
      action: 'OFFLINE_LICENSE_ACTIVATED',
      entityType: 'Subscription',
      entityId: result.subscription._id,
      summary: `Activated vendor-issued offline license valid through ${result.subscription.offlineLicense?.licensedUntil?.toISOString().split('T')[0]}`,
    });

    res.json({
      ok: true,
      message: result.message,
      licenseKey,
      subscription: {
        status: result.subscription.status,
        currentPeriodEnd: result.subscription.currentPeriodEnd,
        gracePeriodEnd: result.subscription.gracePeriodEnd,
        deploymentMode: result.subscription.deploymentMode,
        offlineLicense: result.subscription.offlineLicense,
      },
    });
  } catch (e) {
    next(e);
  }
});

export default router;
