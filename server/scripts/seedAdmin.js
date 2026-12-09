import dns from 'node:dns';
import dotenv from 'dotenv';

// Route DNS queries through Google DNS for the script
dns.setServers(['8.8.8.8', '1.1.1.1']);
dotenv.config();

import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import User from '../src/models/User.js';

const email = process.argv[2];
const password = process.argv[3];

if (!email || !password) {
  console.error('Usage: node scripts/seedAdmin.js <email> <password>');
  process.exit(1);
}

try {
  await mongoose.connect(process.env.MONGO_URI);
  const passwordHash = await bcrypt.hash(password, 12);
  await User.create({ name: 'Admin', email, passwordHash, role: 'admin' });
  console.log('Admin user created successfully');
} catch (err) {
  console.error('Error creating admin:', err.message);
} finally {
  await mongoose.disconnect();
}