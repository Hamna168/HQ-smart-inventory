import dns from 'node:dns';
import dotenv from 'dotenv';
dns.setServers(['8.8.8.8', '1.1.1.1']);
dotenv.config();

import mongoose from 'mongoose';
import Warehouse from '../src/models/Warehouse.js';

try {
  await mongoose.connect(process.env.MONGO_URI);
  const existing = await Warehouse.findOne({ code: 'WH-MAIN' });
  if (!existing) {
    await Warehouse.create({ name: 'Central Warehouse', code: 'WH-MAIN', address: 'Headquarters', isMain: true });
    await Warehouse.create({ name: 'Retail Store Branch', code: 'WH-STORE-01', address: 'Downtown Branch', isMain: false });
    console.log('Default warehouses created successfully');
  } else {
    console.log('Warehouses already exist');
  }
} catch (err) {
  console.error(err.message);
} finally {
  await mongoose.disconnect();
}