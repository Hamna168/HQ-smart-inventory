import mongoose from 'mongoose';

/**
 * Runs a callback inside a MongoDB ACID transaction using session.withTransaction().
 * Falls back gracefully to a non-transactional execution only when connected to a
 * standalone MongoDB server (where replica-set transactions are unsupported).
 */
export async function runInTransaction(work) {
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.client) {
    return work(null);
  }
  let session;
  try {
    session = await mongoose.startSession();
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } catch (err) {
    const msg = String(err?.message || '');
    const isUnsupportedStandalone =
      err?.code === 20 ||
      err?.codeName === 'IllegalOperation' ||
      msg.includes('Transaction numbers are only allowed on a replica set') ||
      msg.includes('does not support retryable writes');

    if (isUnsupportedStandalone) {
      return work(null);
    }
    throw err;
  } finally {
    if (session) {
      await session.endSession().catch(() => {});
    }
  }
}
