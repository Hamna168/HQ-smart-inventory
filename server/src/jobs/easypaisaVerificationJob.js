import { runEasypaisaAutoVerificationJob } from '../services/subscriptionService.js';

let timer = null;

export async function runEasypaisaVerificationCycle() {
  try {
    const result = await runEasypaisaAutoVerificationJob();
    if (result.verified > 0) {
      console.log(`[Easypaisa Auto-Verify] Automatically verified ${result.verified} of ${result.checked} pending payment(s).`);
    }
  } catch (err) {
    console.error('[Easypaisa Auto-Verify Error]:', err.message);
  }
}

export function startEasypaisaVerificationScheduler(intervalMs = 60 * 1000) {
  if (timer) clearInterval(timer);

  timer = setInterval(() => {
    runEasypaisaVerificationCycle().catch(() => {});
  }, intervalMs);

  if (timer.unref) timer.unref();
  return timer;
}

export function stopEasypaisaVerificationScheduler() {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
}
