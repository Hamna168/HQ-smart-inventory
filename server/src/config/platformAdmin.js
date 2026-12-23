import bcrypt from 'bcrypt';
import User from '../models/User.js';
import { getDefaultOrganization } from '../services/organizationService.js';

/**
 * Seeds the platform owner (SuperAdmin) account exclusively from environment
 * variables if it does not already exist. Never exposed via public signup.
 */
export async function ensurePlatformAdmin() {
  const email = (process.env.PLATFORM_ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.env.PLATFORM_ADMIN_PASSWORD || '';
  const name = (process.env.PLATFORM_ADMIN_NAME || 'Hamna Qayum').trim();

  if (!email || !password) {
    return null;
  }

  const existing = await User.findOne({ email });
  if (existing) {
    return existing;
  }

  const org = await getDefaultOrganization();
  const passwordHash = await bcrypt.hash(password, 12);
  const admin = await User.create({
    name,
    email,
    passwordHash,
    role: 'SuperAdmin',
    organizationId: org._id,
    isActive: true,
  });

  console.log(`[Bootstrap] Seeded platform SuperAdmin account: ${email}`);
  return admin;
}
