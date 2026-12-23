import { Router } from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import User from '../models/User.js';
import Warehouse from '../models/Warehouse.js';
import { requireAuth } from '../middleware/auth.js';

import { logAudit } from '../services/auditLogger.js';
import { getDefaultOrganization } from '../services/organizationService.js';
import Organization from '../models/Organization.js';
import Subscription from '../models/Subscription.js';
import { getOrCreateSubscription } from '../services/subscriptionService.js';
import { ensureDefaultAccounts } from '../services/accountingService.js';
import { sendPasswordResetEmail } from '../services/mailer.js';
import { runInTransaction } from '../utils/withTransaction.js';

const router = Router();
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20 });
const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1) });

router.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const { email, password } = loginSchema.parse(req.body);
    const user = await User.findOne({ email }).select('+passwordHash');
    const ok = user && user.isActive && (await bcrypt.compare(password, user.passwordHash));
    if (!ok) {
      await logAudit({
        req,
        userEmail: email,
        action: 'AUTH_FAILED_LOGIN',
        entityType: 'User',
        entityId: user ? user.id : null,
        summary: `Failed login attempt for email: ${email}`,
      });
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    // Ensure ERP users (not Marketplace Buyers) are tied to an organization
    if (!user.organizationId && user.role !== 'Buyer') {
      const defaultOrg = await getDefaultOrganization();
      user.organizationId = defaultOrg._id;
      await user.save();
    }

    const token = jwt.sign(
      {
        sub: user.id,
        role: user.role,
        name: user.name,
        email: user.email,
        organizationId: user.organizationId || null,
      },
      process.env.JWT_SECRET,
      { expiresIn: '8h' }
    );

    res.cookie('token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 8 * 60 * 60 * 1000,
    });

    await logAudit({
      req,
      organizationId: user.organizationId || null,
      performedBy: user.id,
      userName: user.name,
      userEmail: user.email,
      action: 'AUTH_LOGIN',
      entityType: 'User',
      entityId: user.id,
      summary: `User ${user.name} logged in successfully`,
    });

    const org = user.organizationId ? await Organization.findById(user.organizationId) : null;

    res.json({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      organizationId: user.organizationId || null,
      organizationName: org?.name || '',
      phone: user.phone || '',
      city: user.city || '',
      businessName: user.businessName || '',
      savedWholesalers: user.savedWholesalers || [],
      organization: org ? {
        _id: org._id,
        name: org.name,
        code: org.code,
        currency: org.currency,
        taxRate: org.taxRate,
        ntn: org.ntn,
        strn: org.strn,
        contactEmail: org.contactEmail,
        phone: org.phone,
        logoUrl: org.logoUrl,
        address: org.address,
        marketplaceProfile: org.marketplaceProfile,
      } : null,
    });
  } catch (e) { next(e); }
});

// POST /api/auth/register-buyer - Public signup for Marketplace Buyers (no ERP organization created)
const registerBuyerSchema = z.object({
  name: z.string().trim().min(2, 'Full name must be at least 2 characters'),
  email: z.string().trim().email('Please enter a valid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  phone: z.string().trim().max(30).optional().default(''),
  city: z.string().trim().max(60).optional().default(''),
  businessName: z.string().trim().max(100).optional().default(''),
});

router.post('/register-buyer', loginLimiter, async (req, res, next) => {
  try {
    const { name, email, password, phone, city, businessName } = registerBuyerSchema.parse(req.body);
    const normalizedEmail = email.toLowerCase();

    const existingUser = await User.findOne({ email: normalizedEmail });
    if (existingUser) {
      return res.status(409).json({ message: 'An account with this email already exists.' });
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const user = await User.create({
      name,
      email: normalizedEmail,
      passwordHash,
      role: 'Buyer',
      organizationId: null,
      phone,
      city,
      businessName,
      isActive: true,
    });

    const token = jwt.sign(
      {
        sub: user.id,
        role: user.role,
        name: user.name,
        email: user.email,
        organizationId: null,
      },
      process.env.JWT_SECRET,
      { expiresIn: '8h' }
    );

    res.cookie('token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 8 * 60 * 60 * 1000,
    });

    res.status(201).json({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      organizationId: null,
      phone: user.phone || '',
      city: user.city || '',
      businessName: user.businessName || '',
      savedWholesalers: user.savedWholesalers || [],
    });
  } catch (e) {
    if (e?.code === 11000) {
      return res.status(409).json({ message: 'An account with this email already exists.' });
    }
    next(e);
  }
});

// PUT /api/auth/profile - Update current user's buyer profile
router.put('/profile', requireAuth, async (req, res, next) => {
  try {
    const schema = z.object({
      name: z.string().trim().min(2).optional(),
      phone: z.string().trim().max(30).optional(),
      city: z.string().trim().max(60).optional(),
      businessName: z.string().trim().max(100).optional(),
      toggleSavedWholesalerId: z.string().optional(),
    });
    const data = schema.parse(req.body || {});
    const user = await User.findById(req.user.id);
    if (!user) return res.status(404).json({ message: 'User not found' });

    if (data.name !== undefined) user.name = data.name;
    if (data.phone !== undefined) user.phone = data.phone;
    if (data.city !== undefined) user.city = data.city;
    if (data.businessName !== undefined) user.businessName = data.businessName;

    if (data.toggleSavedWholesalerId) {
      const targetId = String(data.toggleSavedWholesalerId);
      const current = (user.savedWholesalers || []).map(String);
      if (current.includes(targetId)) {
        user.savedWholesalers = user.savedWholesalers.filter(id => String(id) !== targetId);
      } else {
        user.savedWholesalers = [...(user.savedWholesalers || []), targetId];
      }
    }

    await user.save();

    res.json({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      phone: user.phone || '',
      city: user.city || '',
      businessName: user.businessName || '',
      savedWholesalers: user.savedWholesalers || [],
    });
  } catch (e) { next(e); }
});

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Full name must be at least 2 characters'),
  email: z.string().trim().email('Please enter a valid business email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  organizationName: z.string().trim().min(2, 'Company / Organization name must be at least 2 characters'),
});

router.post('/register', loginLimiter, async (req, res, next) => {
  try {
    const { name, email, password, organizationName } = registerSchema.parse(req.body);
    const normalizedEmail = email.toLowerCase();

    const existingUser = await User.findOne({ email: normalizedEmail });
    if (existingUser) {
      return res.status(409).json({ message: 'An account with this email already exists.' });
    }

    // Generate unique organization code and org-scoped warehouse code (avoids global Warehouse.code collision)
    const baseCode = organizationName.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase() || 'ORG';
    const uniqueSuffix = crypto.randomBytes(3).toString('hex').toUpperCase();
    const orgCode = `${baseCode}-${uniqueSuffix}`;
    const warehouseCode = `WH-${orgCode}`;
    const passwordHash = await bcrypt.hash(password, 12);

    const now = new Date();
    const trialEnd = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000);
    const graceEnd = new Date(trialEnd.getTime() + 3 * 24 * 60 * 60 * 1000);

    const { org, user, sub } = await runInTransaction(async (session) => {
      const saveOpts = session ? { session } : {};

      const [createdOrg] = await Organization.create([{
        name: organizationName,
        code: orgCode,
        currency: 'PKR',
        isActive: true,
      }], saveOpts);

      // Bootstrap Chart of Accounts & Primary Warehouse so new tenants are operational on day 1
      await ensureDefaultAccounts(createdOrg._id, session);

      const [defaultWh] = await Warehouse.create([{
        organizationId: createdOrg._id,
        name: 'Main Warehouse',
        code: warehouseCode,
        warehouseCode,
        isMain: true,
      }], saveOpts);

      const [createdUser] = await User.create([{
        name,
        email: normalizedEmail,
        passwordHash,
        role: 'OrganizationOwner',
        organizationId: createdOrg._id,
        assignedWarehouseId: defaultWh._id,
        isActive: true,
      }], saveOpts);

      // Initialize 14-day full-access TRIAL Subscription with 3-day grace period
      const [createdSub] = await Subscription.create([{
        organizationId: createdOrg._id,
        planTier: 'STARTER',
        planId: 'STARTER_B2B_MONTHLY',
        planName: 'Starter B2B Suite',
        amount: 500,
        currency: 'PKR',
        billingInterval: 'MONTHLY',
        renewalMethod: 'MANUAL',
        autoRenew: false,
        status: 'TRIAL',
        currentPeriodStart: now,
        currentPeriodEnd: trialEnd,
        gracePeriodEnd: graceEnd,
        auditTrail: [{
          action: 'SUBSCRIPTION_TRIAL_STARTED',
          details: `Initialized 14-day full-access trial valid through ${trialEnd.toISOString().split('T')[0]}.`,
        }],
      }], saveOpts);

      return { org: createdOrg, user: createdUser, sub: createdSub };
    });

    const token = jwt.sign(
      {
        sub: user.id,
        role: user.role,
        name: user.name,
        email: user.email,
        organizationId: org._id,
      },
      process.env.JWT_SECRET,
      { expiresIn: '8h' }
    );

    res.cookie('token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'strict',
      maxAge: 8 * 60 * 60 * 1000,
    });

    await logAudit({
      req,
      organizationId: org._id,
      performedBy: user.id,
      userName: user.name,
      userEmail: user.email,
      action: 'ORGANIZATION_REGISTERED',
      entityType: 'Organization',
      entityId: org._id,
      summary: `New customer organization '${org.name}' and owner '${user.name}' (OrganizationOwner) registered (14-day trial active)`,
    });

    res.status(201).json({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      organizationId: org._id,
      organizationName: org.name,
      organization: {
        _id: org._id,
        name: org.name,
        code: org.code,
        currency: org.currency,
        taxRate: org.taxRate,
        ntn: org.ntn,
        strn: org.strn,
        contactEmail: org.contactEmail,
        phone: org.phone,
        logoUrl: org.logoUrl,
        address: org.address,
      },
      subscriptionStatus: sub.getComputedStatus(),
      subscription: {
        status: sub.getComputedStatus(),
        hasAccess: sub.hasAccess(),
        hasActiveAccess: sub.hasAccess(),
        currentPeriodEnd: sub.currentPeriodEnd,
        gracePeriodEnd: sub.gracePeriodEnd,
      },
    });
  } catch (e) {
    if (e?.code === 11000) {
      return res.status(409).json({
        message: 'A duplicate record conflict occurred while creating your organization. Please try again or use a different email.',
      });
    }
    next(e);
  }
});

// POST /api/auth/forgot-password - Request secure password reset token
router.post('/forgot-password', loginLimiter, async (req, res, next) => {
  try {
    const schema = z.object({ email: z.string().email() });
    const { email } = schema.parse(req.body);
    const normalizedEmail = email.toLowerCase().trim();

    const user = await User.findOne({ email: normalizedEmail, isActive: true });
    let devResetToken;

    if (user) {
      const rawToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

      user.resetPasswordTokenHash = tokenHash;
      user.resetPasswordExpiresAt = new Date(Date.now() + 30 * 60 * 1000);
      await user.save();

      const frontendBase = (process.env.FRONTEND_URL || process.env.CLIENT_ORIGIN || 'http://localhost:5173')
        .split(',')[0]
        .trim()
        .replace(/\/+$/, '');
      const resetUrl = `${frontendBase}/reset-password?token=${rawToken}`;

      const mailResult = await sendPasswordResetEmail({
        email: user.email,
        name: user.name,
        token: rawToken,
        resetUrl,
      });

      if (!mailResult.sent) {
        console.error(`[ForgotPassword Error]: Failed to deliver reset email to ${user.email}: ${mailResult.error || 'unknown error'}`);
      }

      await logAudit({
        req,
        organizationId: user.organizationId,
        performedBy: user.id,
        userName: user.name,
        userEmail: user.email,
        action: 'AUTH_PASSWORD_RESET_REQUESTED',
        entityType: 'User',
        entityId: user.id,
        summary: `Password reset token generated for ${user.email} (emailSent: ${Boolean(mailResult.sent)})`,
      });

      if (process.env.NODE_ENV !== 'production') {
        devResetToken = rawToken;
      }
    }

    res.json({
      ok: true,
      message: 'If an active account exists for this email, password reset instructions have been issued.',
      ...(devResetToken ? { devResetToken } : {}),
    });
  } catch (e) {
    next(e);
  }
});

// POST /api/auth/reset-password - Complete password reset using issued token
router.post('/reset-password', loginLimiter, async (req, res, next) => {
  try {
    const schema = z.object({
      token: z.string().min(10, 'Reset token is required'),
      newPassword: z.string().min(8, 'New password must be at least 8 characters'),
    });
    const { token, newPassword } = schema.parse(req.body);

    const tokenHash = crypto.createHash('sha256').update(token.trim()).digest('hex');
    const user = await User.findOne({
      resetPasswordTokenHash: tokenHash,
      resetPasswordExpiresAt: { $gt: new Date() },
      isActive: true,
    }).select('+resetPasswordTokenHash +resetPasswordExpiresAt');

    if (!user) {
      return res.status(400).json({ message: 'Invalid or expired password reset token.' });
    }

    user.passwordHash = await bcrypt.hash(newPassword, 12);
    user.resetPasswordTokenHash = undefined;
    user.resetPasswordExpiresAt = undefined;
    await user.save();

    await logAudit({
      req,
      organizationId: user.organizationId,
      performedBy: user.id,
      userName: user.name,
      userEmail: user.email,
      action: 'AUTH_PASSWORD_RESET',
      entityType: 'User',
      entityId: user.id,
      summary: `Password reset completed for ${user.email}`,
    });

    res.json({ ok: true, message: 'Password updated successfully. You can now sign in with your new password.' });
  } catch (e) {
    next(e);
  }
});

router.post('/logout', async (req, res) => {
  const token = req.cookies?.token || (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7).trim() : null);
  if (token) {
    try {
      const payload = jwt.verify(token, process.env.JWT_SECRET);
      if (payload) {
        await logAudit({
          req,
          organizationId: payload.organizationId,
          performedBy: payload.sub,
          userName: payload.name,
          userEmail: payload.email,
          action: 'AUTH_LOGOUT',
          entityType: 'User',
          entityId: payload.sub,
          summary: `User logged out`,
        });
      }
    } catch {}
  }
  res.clearCookie('token', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
  });
  res.json({ ok: true });
});

router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const u = await User.findById(req.user.id);
    if (!u) return res.status(404).json({ message: 'User not found' });

    let orgName = '';
    let orgData = null;
    let subData = null;

    if (u.organizationId && u.role !== 'Buyer') {
      const org = await Organization.findById(u.organizationId);
      if (org) {
        orgName = org.name;
        orgData = {
          _id: org._id,
          name: org.name,
          code: org.code,
          currency: org.currency,
          taxRate: org.taxRate,
          ntn: org.ntn,
          strn: org.strn,
          contactEmail: org.contactEmail,
          phone: org.phone,
          logoUrl: org.logoUrl,
          address: org.address,
          marketplaceProfile: org.marketplaceProfile,
        };
      }
      const sub = await getOrCreateSubscription(u.organizationId);
      subData = {
        status: sub.getComputedStatus(),
        hasAccess: sub.hasAccess(),
        hasActiveAccess: sub.hasAccess(),
        currentPeriodEnd: sub.currentPeriodEnd,
        gracePeriodEnd: sub.gracePeriodEnd,
        renewalMethod: sub.renewalMethod,
        autoRenew: sub.autoRenew,
      };
    }

    res.json({
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      organizationId: u.organizationId || null,
      organizationName: orgName,
      organization: orgData,
      subscription: subData,
      phone: u.phone || '',
      city: u.city || '',
      businessName: u.businessName || '',
      savedWholesalers: u.savedWholesalers || [],
    });
  } catch (e) { next(e); }
});

export default router;