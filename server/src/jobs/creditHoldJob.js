import Organization from '../models/Organization.js';
import { evaluateCustomerOverdueCreditHolds } from '../services/creditHoldService.js';

/**
 * Enterprise Scheduled Background Job for Automated Overdue Credit Holds
 *
 * Implements SRS FR-1.3 & FR-5.1:
 * "Accounts exceeding thresholds or passing Net 30/Net X due dates automatically enter credit hold."
 *
 * Runs automatically on server startup and at recurring intervals (default: 1 hour)
 * to scan all tenant organizations and flag past-due customer accounts without requiring user interaction.
 */

let timer = null;

export async function runCreditHoldAuditCycle() {
  try {
    const orgs = await Organization.find({ isActive: true }).select('_id name');
    let totalHoldsApplied = 0;
    let totalHoldsReleased = 0;

    for (const org of orgs) {
      const results = await evaluateCustomerOverdueCreditHolds(org._id).catch(() => []);
      for (const r of results) {
        if (r.action === 'HOLD_APPLIED') totalHoldsApplied++;
        if (r.action === 'HOLD_RELEASED') totalHoldsReleased++;
      }
    }

    if (totalHoldsApplied > 0 || totalHoldsReleased > 0) {
      console.log(
        `[Credit Hold Scheduler] Cycle complete: ${totalHoldsApplied} hold(s) applied, ${totalHoldsReleased} hold(s) released across ${orgs.length} organization(s).`
      );
    }
  } catch (err) {
    console.error('[Credit Hold Scheduler Error]:', err.message);
  }
}

export function startCreditHoldScheduler(intervalMs = 60 * 60 * 1000) {
  if (timer) clearInterval(timer);

  // Run initial pass after 10 seconds of server boot
  setTimeout(() => {
    runCreditHoldAuditCycle().catch(() => {});
  }, 10000);

  // Recurring background interval
  timer = setInterval(() => {
    runCreditHoldAuditCycle().catch(() => {});
  }, intervalMs);

  // Unref timer so it doesn't prevent Node process from clean shutdown
  if (timer.unref) timer.unref();

  return timer;
}

export function stopCreditHoldScheduler() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
