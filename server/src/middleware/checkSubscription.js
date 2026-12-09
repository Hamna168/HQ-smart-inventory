import { getOrCreateSubscription } from '../services/subscriptionService.js';

/**
 * Server-side Subscription Verification Middleware.
 * 
 * Rules:
 * 1. Checks if the organization has an active paid period.
 * 2. Allows 3 calendar days of grace period past the renewal date.
 * 3. After the grace period, blocks access to business routes with HTTP 402 Payment Required.
 * 4. Never blocks auth, user profile, billing/subscription, or health check routes.
 * 5. Customer data is strictly preserved; only operational mutations/reads are gated.
 */
export async function requireSubscription(req, res, next) {
  // If not authenticated, let requireAuth handle it
  if (!req.user || !req.user.organizationId) {
    return next();
  }

  try {
    const sub = await getOrCreateSubscription(req.user.organizationId);
    req.subscription = sub;

    // Check if subscription has active access (current period or 3-day grace period)
    const hasAccess = sub.hasAccess();

    if (hasAccess) {
      const now = new Date();
      if (sub.currentPeriodEnd && now > sub.currentPeriodEnd && now <= sub.gracePeriodEnd) {
        // In Grace Period: add header warning so client UI can inform the user
        res.setHeader('X-Subscription-Grace-Period', 'true');
        res.setHeader('X-Subscription-Grace-Ends', sub.gracePeriodEnd.toISOString());
      }
      return next();
    }

    // Access expired or pending payment -> Block business APIs with 402
    return res.status(402).json({
      error: 'PAYMENT_REQUIRED',
      code: 'SUBSCRIPTION_EXPIRED',
      message: 'Subscription expired or unpaid. Your business data is safely preserved. Please complete payment to resume operations.',
      status: sub.getComputedStatus(),
      currentPeriodEnd: sub.currentPeriodEnd,
      gracePeriodEnd: sub.gracePeriodEnd,
      planPrice: sub.amount || 500,
      currency: sub.currency || 'PKR',
      renewalMethod: sub.renewalMethod || 'MANUAL',
    });
  } catch (err) {
    console.error('[Subscription Security Error]: Verification failure:', err.message);
    // FAIL-CLOSED SECURITY POLICY:
    // Never allow unverified requests to access protected operational data during verification failures
    return res.status(503).json({
      error: 'SERVICE_UNAVAILABLE',
      code: 'SUBSCRIPTION_VERIFICATION_FAILED',
      message: 'Unable to verify organization subscription access at this time. Please retry momentarily.',
    });
  }
}
