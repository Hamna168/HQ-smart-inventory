import Subscription from '../models/Subscription.js';
import { logAudit } from '../services/auditLogger.js';

let timer = null;

/**
 * Pure state-transition evaluator used by both the scheduled background job
 * and automated unit/integration tests.
 */
export function evaluateSubscriptionTransition(sub, now = new Date()) {
  if (!sub || !sub.currentPeriodEnd) return null;

  const periodEnd = new Date(sub.currentPeriodEnd);
  const graceEnd = sub.gracePeriodEnd ? new Date(sub.gracePeriodEnd) : new Date(periodEnd.getTime() + 3 * 24 * 60 * 60 * 1000);

  if (['ACTIVE', 'TRIAL'].includes(sub.status) && now > periodEnd && now <= graceEnd) {
    return {
      nextStatus: 'GRACE_PERIOD',
      reason: `Period ended on ${periodEnd.toISOString().split('T')[0]}. Entered 3-day grace period until ${graceEnd.toISOString().split('T')[0]}.`,
    };
  }

  if (['ACTIVE', 'TRIAL', 'GRACE_PERIOD'].includes(sub.status) && now > graceEnd) {
    return {
      nextStatus: 'SUSPENDED',
      reason: `Grace period elapsed on ${graceEnd.toISOString().split('T')[0]}. Account moved to non-destructive paywall (zero data deleted).`,
    };
  }

  return null;
}

/**
 * Scans all subscriptions and transitions expired records through:
 * ACTIVE / TRIAL -> GRACE_PERIOD (3 calendar days) -> SUSPENDED (paywall, zero data deletion).
 */
export async function runSubscriptionLifecycleAuditCycle(now = new Date()) {
  const results = {
    checked: 0,
    movedToGracePeriod: 0,
    movedToSuspended: 0,
  };

  try {
    const subs = await Subscription.find({
      status: { $in: ['ACTIVE', 'TRIAL', 'GRACE_PERIOD'] },
    });
    results.checked = subs.length;

    for (const sub of subs) {
      const transition = evaluateSubscriptionTransition(sub, now);
      if (!transition) continue;

      const prevStatus = sub.status;
      sub.status = transition.nextStatus;
      sub.auditTrail.push({
        date: now,
        action: transition.nextStatus === 'GRACE_PERIOD' ? 'ENTERED_GRACE_PERIOD' : 'ACCESS_SUSPENDED',
        details: transition.reason,
        performedBy: 'SUBSCRIPTION_LIFECYCLE_CRON',
      });
      await sub.save();

      await logAudit({
        organizationId: sub.organizationId,
        userName: 'Subscription Lifecycle Monitor',
        userEmail: 'system@platform',
        action: transition.nextStatus === 'GRACE_PERIOD' ? 'SUBSCRIPTION_GRACE_PERIOD' : 'SUBSCRIPTION_SUSPENDED',
        entityType: 'Subscription',
        entityId: sub._id,
        summary: transition.reason,
        changes: {
          before: { status: prevStatus },
          after: { status: transition.nextStatus },
        },
      });

      if (transition.nextStatus === 'GRACE_PERIOD') results.movedToGracePeriod++;
      if (transition.nextStatus === 'SUSPENDED') results.movedToSuspended++;
    }

    if (results.movedToGracePeriod > 0 || results.movedToSuspended > 0) {
      console.log(
        `[Subscription Lifecycle Job] Checked ${results.checked}: ${results.movedToGracePeriod} -> GRACE_PERIOD, ${results.movedToSuspended} -> SUSPENDED.`
      );
    }
  } catch (err) {
    console.error('[Subscription Lifecycle Job Error]:', err.message);
  }

  return results;
}

export function startSubscriptionLifecycleScheduler(intervalMs = 60 * 60 * 1000) {
  if (timer) clearInterval(timer);

  setTimeout(() => {
    runSubscriptionLifecycleAuditCycle().catch(() => {});
  }, 15000);

  timer = setInterval(() => {
    runSubscriptionLifecycleAuditCycle().catch(() => {});
  }, intervalMs);

  if (timer.unref) timer.unref();
  return timer;
}

export function stopSubscriptionLifecycleScheduler() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
