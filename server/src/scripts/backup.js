import '../config/bootstrap.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';

const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/hq_inventory';
const BACKUP_DIR = path.join(__dirname, '../../../backups');

async function runBackup() {
  console.log('\n======================================================');
  console.log('   HQ SMART INVENTORY — LOCAL DATABASE BACKUP        ');
  console.log('======================================================\n');

  try {
    if (!fs.existsSync(BACKUP_DIR)) {
      fs.mkdirSync(BACKUP_DIR, { recursive: true });
    }

    console.log(`Connecting to: ${MONGO_URI.includes('127.0.0.1') ? 'Local MongoDB' : 'Target MongoDB'}`);
    await mongoose.connect(MONGO_URI, { family: 4, serverSelectionTimeoutMS: 5000 });
    const db = mongoose.connection.db;

    const collections = await db.listCollections().toArray();
    console.log(`Found ${collections.length} database collections to export.`);

    const backupData = {
      version: '2.1.0',
      system: 'HQ Smart Inventory Platform',
      createdAt: new Date().toISOString(),
      databaseName: db.databaseName,
      collections: {},
      summary: {},
    };

    let totalDocs = 0;
    for (const col of collections) {
      const colName = col.name;
      // Skip system indexes and ephemeral collections
      if (colName.startsWith('system.')) continue;

      const docs = await db.collection(colName).find({}).toArray();
      backupData.collections[colName] = docs;
      backupData.summary[colName] = docs.length;
      totalDocs += docs.length;
      console.log(`  ✓ Exported ${colName.padEnd(25)} : ${docs.length} records`);
    }

    const jsonString = JSON.stringify(backupData, null, 2);
    const checksum = crypto.createHash('sha256').update(jsonString).digest('hex');
    backupData.checksum = checksum;

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const fileName = `hq_backup_${timestamp}.json`;
    const filePath = path.join(BACKUP_DIR, fileName);

    fs.writeFileSync(filePath, JSON.stringify(backupData, null, 2), 'utf-8');
    const stats = fs.statSync(filePath);
    const sizeKb = (stats.size / 1024).toFixed(1);

    console.log('\n------------------------------------------------------');
    console.log(`✅ Backup successfully created!`);
    console.log(`   File:      ${filePath}`);
    console.log(`   Size:      ${sizeKb} KB`);
    console.log(`   Total:     ${totalDocs} documents across ${Object.keys(backupData.collections).length} collections`);
    console.log(`   Checksum:  SHA-256 (${checksum.slice(0, 16)}...)`);
    console.log('------------------------------------------------------');
    console.log(`💡 To restore this backup on any machine:`);
    console.log(`   npm --prefix server run restore "${filePath}"`);
    console.log('======================================================\n');

    await mongoose.disconnect();
    process.exit(0);
  } catch (err) {
    console.error('❌ Backup failed:', err.message);
    process.exit(1);
  }
}

runBackup();
