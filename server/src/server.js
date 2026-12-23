import './config/bootstrap.js';
import os from 'node:os';
import mongoose from 'mongoose';
import app from './app.js';
import { connectDB } from './db.js';
import { startCreditHoldScheduler, stopCreditHoldScheduler } from './jobs/creditHoldJob.js';
import { startEasypaisaVerificationScheduler, stopEasypaisaVerificationScheduler } from './jobs/easypaisaVerificationJob.js';
import { startSubscriptionLifecycleScheduler, stopSubscriptionLifecycleScheduler } from './jobs/subscriptionLifecycleJob.js';
import { ensurePlatformAdmin } from './config/platformAdmin.js';

const PORT = Number(process.env.PORT) || 5000;
const HOST = process.env.HOST || '0.0.0.0';

// Default to local MongoDB for fully offline / self-hosted environments
const DEFAULT_LOCAL_MONGO = 'mongodb://127.0.0.1:27017/hq_inventory';
const MONGO_URI = process.env.MONGO_URI || DEFAULT_LOCAL_MONGO;

function getLocalIpAddresses() {
  const interfaces = os.networkInterfaces();
  const addresses = [];
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name]) {
      if (iface.family === 'IPv4' && !iface.internal) {
        addresses.push(iface.address);
      }
    }
  }
  return addresses;
}

let server;
let shuttingDown = false;

async function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[Server] Received ${signal}. Starting graceful shutdown...`);
  stopCreditHoldScheduler();
  stopEasypaisaVerificationScheduler();
  stopSubscriptionLifecycleScheduler();

  const forceExitTimer = setTimeout(() => {
    console.error('[Server] Forced exit after shutdown timeout.');
    process.exit(1);
  }, 10000);
  if (forceExitTimer.unref) forceExitTimer.unref();

  try {
    if (server) {
      await new Promise((resolve) => server.close(resolve));
    }
    if (mongoose.connection.readyState !== 0) {
      await mongoose.connection.close();
    }
    console.log('[Server] Shutdown complete.');
    process.exit(0);
  } catch (err) {
    console.error('[Server] Error during shutdown:', err.message);
    process.exit(1);
  }
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

try {
  console.log(`\n======================================================`);
  console.log(`   HQ SMART INVENTORY — ENTERPRISE DEPLOYMENT        `);
  console.log(`======================================================`);
  console.log(`Database Target: ${MONGO_URI.includes('127.0.0.1') || MONGO_URI.includes('localhost') ? 'Local MongoDB (Offline Mode Ready)' : 'Remote MongoDB Cluster'}`);

  await connectDB(MONGO_URI);
  await ensurePlatformAdmin().catch((e) => console.warn('[Bootstrap] Platform admin seed skipped:', e.message));

  server = app.listen(PORT, HOST, () => {
    const localIps = getLocalIpAddresses();
    console.log(`\n✅ HQ Smart Inventory Server is live:`);
    console.log(`   - Localhost:    http://localhost:${PORT}`);
    if (localIps.length > 0) {
      localIps.forEach(ip => {
        console.log(`   - Local LAN:    http://${ip}:${PORT} (Access from warehouse devices on this Wi-Fi/switch)`);
      });
    }
    console.log(`   - Mode:         ${process.env.NODE_ENV || 'development'}`);
    console.log(`======================================================\n`);

    // Start background automated overdue credit-hold, subscription lifecycle & Easypaisa verification jobs
    startCreditHoldScheduler();
    startEasypaisaVerificationScheduler();
    startSubscriptionLifecycleScheduler();
  });

  // Prevent premature 502s behind reverse proxies (Render, Cloudflare, Nginx)
  server.keepAliveTimeout = 65000;
  server.headersTimeout = 66000;
} catch (err) {
  console.error('❌ Failed to connect to MongoDB:', err.message);
  if (MONGO_URI.includes('+srv')) {
    console.log('\n💡 Tip for Offline Setup: When running without internet, install MongoDB locally and set:');
    console.log('   MONGO_URI=mongodb://127.0.0.1:27017/hq_inventory in server/.env\n');
  }
  process.exit(1);
}
