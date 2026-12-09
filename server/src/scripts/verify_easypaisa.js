import '../config/bootstrap.js';
import mongoose from 'mongoose';
import { connectDB } from '../db.js';
import { verifyEasypaisaPayment } from '../services/subscriptionService.js';

const args = process.argv.slice(2);
const refIndex = args.indexOf('--ref');
const trackerIndex = args.indexOf('--tracker');
const transactionReference = refIndex !== -1 ? args[refIndex + 1] : null;
const trackerToken = trackerIndex !== -1 ? args[trackerIndex + 1] : null;

if (!transactionReference && !trackerToken) {
  console.error('Usage: node src/scripts/verify_easypaisa.js --ref <TID> [--tracker <trackerToken>]');
  process.exit(1);
}

try {
  await connectDB();
  const result = await verifyEasypaisaPayment({
    transactionReference,
    trackerToken,
    confirmedBy: 'EASYPAISA_VENDOR_CLI (+92 3319300535)',
  });
  console.log('Easypaisa payment verified:', {
    alreadyProcessed: result.alreadyProcessed,
    status: result.subscription.status,
    currentPeriodEnd: result.subscription.currentPeriodEnd,
  });
} catch (err) {
  console.error('Verification failed:', err.message);
  process.exitCode = 1;
} finally {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.connection.close();
  }
}
