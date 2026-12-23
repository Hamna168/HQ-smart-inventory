/**
 * Standalone script to wipe all demo/test tenant organizations and their scoped records
 * while strictly preserving Platform Admin / SuperAdmin accounts (and their host organization).
 *
 * Usage:
 *   node scripts/wipe_demo_orgs.js
 *
 * Reads MONGODB_URI or MONGO_URI from server/.env or root .env.
 * NOT exposed as an HTTP route.
 */
const path = require('node:path');
const fs = require('node:fs');

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    let val = line.slice(idx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

(async () => {
  loadEnvFile(path.join(__dirname, '..', 'server', '.env'));
  loadEnvFile(path.join(__dirname, '..', '.env'));

  const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!mongoUri) {
    console.error('Error: MONGODB_URI (or MONGO_URI) is not set in environment or .env');
    process.exit(1);
  }

  const mongoose = (await import('../server/node_modules/mongoose/index.js')).default;
  await mongoose.connect(mongoUri);
  console.log('Connected to MongoDB.');

  const db = mongoose.connection.db;
  const usersCol = db.collection('users');
  const orgsCol = db.collection('organizations');

  const platformEmail = (process.env.PLATFORM_ADMIN_EMAIL || '').trim().toLowerCase();
  const protectedRoles = ['Admin', 'SuperAdmin', 'PlatformAdmin', 'admin', 'superadmin', 'platformadmin'];

  const adminFilter = {
    $or: [
      { role: { $in: protectedRoles } },
      ...(platformEmail ? [{ email: platformEmail }] : []),
    ],
  };

  const preservedAdmins = await usersCol.find(adminFilter).toArray();
  const preservedAdminIds = preservedAdmins.map((u) => u._id);
  const preservedOrgIds = preservedAdmins
    .map((u) => u.organizationId)
    .filter(Boolean)
    .map((id) => new mongoose.Types.ObjectId(id));

  console.log(`Preserving ${preservedAdmins.length} Platform Admin user(s):`);
  preservedAdmins.forEach((u) => console.log(`  - ${u.email} (role: ${u.role})`));

  const orgsToDelete = await orgsCol.find({
    _id: { $nin: preservedOrgIds },
  }).toArray();
  const targetOrgIds = orgsToDelete.map((o) => o._id);

  console.log(`\nFound ${targetOrgIds.length} demo/tenant organization(s) to delete:`);
  orgsToDelete.forEach((o) => console.log(`  - ${o.name} (${o._id})`));

  if (targetOrgIds.length === 0) {
    console.log('\nNothing to delete. Database is already clean.');
    await mongoose.disconnect();
    process.exit(0);
  }

  const orgMatch = { $or: [{ organizationId: { $in: targetOrgIds } }, { organization: { $in: targetOrgIds } }] };
  const orgIdMatch = { organizationId: { $in: targetOrgIds } };

  // Collect conversation IDs so linked messages can be wiped too
  const convDocs = await db.collection('conversations').find(orgIdMatch, { projection: { _id: 1 } }).toArray();
  const convIds = convDocs.map((c) => c._id);

  const report = {};
  const del = async (label, colName, filter) => {
    try {
      const res = await db.collection(colName).deleteMany(filter);
      report[label] = res.deletedCount;
    } catch {
      report[label] = 0;
    }
  };

  await del('Message', 'messages', convIds.length > 0 ? { conversationId: { $in: convIds } } : { _id: null });
  await del('Conversation', 'conversations', orgIdMatch);
  await del('User', 'users', { organizationId: { $in: targetOrgIds }, _id: { $nin: preservedAdminIds } });
  await del('Subscription', 'subscriptions', orgIdMatch);
  await del('SubscriptionPayment', 'subscriptionpayments', orgIdMatch);
  await del('PaymentWebhookLog', 'paymentwebhooklogs', orgIdMatch);
  await del('Warehouse', 'warehouses', orgIdMatch);
  await del('Product', 'products', orgIdMatch);
  await del('Category', 'categories', orgIdMatch);
  await del('Inventory', 'inventories', orgIdMatch);
  await del('InventoryLedger', 'inventoryledgers', orgIdMatch);
  await del('StockMovement', 'stockmovements', orgIdMatch);
  await del('StockTransfer', 'stocktransfers', orgIdMatch);
  await del('Customer', 'customers', orgMatch);
  await del('Supplier', 'suppliers', orgIdMatch);
  await del('SupplierPayment', 'supplierpayments', orgIdMatch);
  await del('SupplierReturn', 'supplierreturns', orgIdMatch);
  await del('PurchaseOrder', 'purchaseorders', orgIdMatch);
  await del('GoodsReceived', 'goodsreceiveds', orgIdMatch);
  await del('SalesOrder', 'salesorders', orgIdMatch);
  await del('Sale', 'sales', orgIdMatch);
  await del('Invoice', 'invoices', orgIdMatch);
  await del('PaymentRecord', 'paymentrecords', orgIdMatch);
  await del('RMA', 'rmas', orgIdMatch);
  await del('Account', 'accounts', orgIdMatch);
  await del('JournalEntry', 'journalentries', orgIdMatch);
  await del('AuditLog', 'auditlogs', orgMatch);
  await del('Organization', 'organizations', { _id: { $in: targetOrgIds } });

  console.log('\n--- Deleted Document Counts ---');
  for (const [col, count] of Object.entries(report)) {
    console.log(`  ${col.padEnd(22)}: ${count}`);
  }
  console.log('-------------------------------');
  console.log('Cleanup complete.');

  await mongoose.disconnect();
  process.exit(0);
})().catch((err) => {
  console.error('Cleanup failed:', err);
  process.exit(1);
});
