import '../config/bootstrap.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';

const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/hq_inventory';
const BACKUP_DIR = path.join(__dirname, '../../../backups');

async function runRestore() {
  console.log('\n======================================================');
  console.log('   HQ SMART INVENTORY — LOCAL DATABASE RESTORE        ');
  console.log('======================================================\n');

  let targetFilePath = process.argv[2];

  // If no file path is specified, find the newest backup in the backups/ folder
  if (!targetFilePath) {
    if (!fs.existsSync(BACKUP_DIR)) {
      console.error(`❌ Backup directory not found at: ${BACKUP_DIR}`);
      process.exit(1);
    }

    const files = fs.readdirSync(BACKUP_DIR)
      .filter(f => f.endsWith('.json'))
      .map(f => ({ name: f, time: fs.statSync(path.join(BACKUP_DIR, f)).mtime.getTime() }))
      .sort((a, b) => b.time - a.time);

    if (files.length === 0) {
      console.error(`❌ No backup files (.json) found in: ${BACKUP_DIR}`);
      console.log('   Please run: npm --prefix server run backup first.');
      process.exit(1);
    }

    targetFilePath = path.join(BACKUP_DIR, files[0].name);
    console.log(`ℹ️ Auto-selected newest backup: ${files[0].name}`);
  }

  if (!fs.existsSync(targetFilePath)) {
    console.error(`❌ Backup file does not exist: ${targetFilePath}`);
    process.exit(1);
  }

  try {
    console.log(`Reading backup file: ${targetFilePath}`);
    const rawContent = fs.readFileSync(targetFilePath, 'utf-8');
    const backupData = JSON.parse(rawContent);

    if (!backupData.collections || typeof backupData.collections !== 'object') {
      throw new Error('Invalid backup structure: missing collections object.');
    }

    console.log(`Connecting to: ${MONGO_URI.includes('127.0.0.1') ? 'Local MongoDB' : 'Target MongoDB'}`);
    await mongoose.connect(MONGO_URI, { family: 4, serverSelectionTimeoutMS: 5000 });
    const db = mongoose.connection.db;

    console.log('\nRestoring collections:');
    let totalRestored = 0;

    for (const [colName, docs] of Object.entries(backupData.collections)) {
      if (!Array.isArray(docs)) continue;

      const col = db.collection(colName);
      // Clean existing records in target collection before restoration
      await col.deleteMany({});

      if (docs.length > 0) {
        // Re-hydrate ObjectIds and Dates
        const cleanDocs = docs.map(d => {
          if (d._id && typeof d._id === 'string' && d._id.length === 24) {
            try {
              d._id = new mongoose.Types.ObjectId(d._id);
            } catch {}
          }
          return d;
        });

        await col.insertMany(cleanDocs);
      }

      console.log(`  ✓ Restored ${colName.padEnd(25)} : ${docs.length} records`);
      totalRestored += docs.length;
    }

    console.log('\n------------------------------------------------------');
    console.log(`✅ Database successfully restored!`);
    console.log(`   Source:    ${targetFilePath}`);
    console.log(`   Database:  ${db.databaseName}`);
    console.log(`   Records:   ${totalRestored} documents restored across ${Object.keys(backupData.collections).length} collections`);
    console.log('------------------------------------------------------');
    console.log('🎉 Your local inventory and financial data is ready to use.');
    console.log('======================================================\n');

    await mongoose.disconnect();
    process.exit(0);
  } catch (err) {
    console.error('❌ Restore failed:', err.message);
    process.exit(1);
  }
}

runRestore();
