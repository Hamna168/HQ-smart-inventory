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
import { getOrCreateSubscription } from '../services/subscriptionService.js';
import { ensureDefaultAccounts } from '../services/accountingService.js';
import { sendPasswordResetEmail } from '../services/mailer.js';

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

    // Ensure user is tied to an organization
    if (!user.organizationId) {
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
        organizationId: user.organizationId,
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
      organizationId: user.organizationId,
      performedBy: user.id,
      userName: user.name,
      userEmail: user.email,
      action: 'AUTH_LOGIN',
      entityType: 'User',
      entityId: user.id,
      summary: `User ${user.name} logged in successfully`,
    });

    res.json({ id: user.id, name: user.name, role: user.role, organizationId: user.organizationId });
  } catch (e) { next(e); }
});

const registerSchema = z.object({
  name: z.string().min(2),
  email: z.string().email(),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  organizationName: z.string().min(2),
});

router.post('/register', loginLimiter, async (req, res, next) => {
  try {
    const { name, email, password, organizationName } = registerSchema.parse(req.body);

    const existingUser = await User.findOne({ email: email.toLowerCase() });
    if (existingUser) {
      return res.status(400).json({ message: 'An account with this email already exists' });
    }

    // Generate unique organization code
    const baseCode = organizationName.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase() || 'HQ';
    const uniqueSuffix = Math.floor(1000 + Math.random() * 9000);
    const orgCode = `${baseCode}-${uniqueSuffix}`;

    const org = await Organization.create({
      name: organizationName,
      code: orgCode,
      currency: 'PKR',
      isActive: true,
    });

    // Bootstrap Chart of Accounts & Primary Warehouse so new tenants are operational on day 1
    await ensureDefaultAccounts(org._id);
    const defaultWh = await Warehouse.create({
      organizationId: org._id,
      name: 'Main Warehouse',
      code: 'WH-MAIN',
      warehouseCode: 'WH-MAIN',
      type: 'CENTRAL_HUB',
      isActive: true,
    });

    const passwordHash = await bcrypt.hash(password, 12);
    const user = await User.create({
      name,
      email: email.toLowerCase(),
      passwordHash,
      role: 'admin',
      organizationId: org._id,
      assignedWarehouseId: defaultWh._id,
      isActive: true,
    });

    // Initialize 14-day full-access TRIAL Subscription (SRS §2.8.3)
    const sub = await getOrCreateSubscription(org._id);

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
      summary: `New customer organization '${org.name}' and admin user '${user.name}' registered (14-day trial active)`,
    });

    res.status(201).json({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      organizationId: org._id,
      organizationName: org.name,
      subscriptionStatus: sub.getComputedStatus(),
      subscription: {
        status: sub.getComputedStatus(),
        hasAccess: sub.hasAccess(),
        currentPeriodEnd: sub.currentPeriodEnd,
        gracePeriodEnd: sub.gracePeriodEnd,
      },
    });
  } catch (e) {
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
      const rawToken = crypto.randomBytes(24).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

      user.resetPasswordTokenHash = tokenHash;
      user.resetPasswordExpiresAt = new Date(Date.now() + 30 * 60 * 1000);
      await user.save();

      const clientOrigin = (process.env.CLIENT_ORIGIN || 'http://localhost:5173').split(',')[0].trim();
      await sendPasswordResetEmail({
        email: user.email,
        name: user.name,
        token: rawToken,
        resetUrl: `${clientOrigin}/?resetToken=${rawToken}`,
      });

      await logAudit({
        req,
        organizationId: user.organizationId,
        performedBy: user.id,
        userName: user.name,
        userEmail: user.email,
        action: 'AUTH_PASSWORD_RESET_REQUESTED',
        entityType: 'User',
        entityId: user.id,
        summary: `Password reset token generated for ${user.email}`,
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

    let orgName = 'HQ Inventory';
    let subData = null;

    if (u.organizationId) {
      const org = await Organization.findById(u.organizationId);
      if (org) orgName = org.name;
      const sub = await getOrCreateSubscription(u.organizationId);
      subData = {
        status: sub.getComputedStatus(),
        hasAccess: sub.hasAccess(),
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
      organizationId: u.organizationId,
      organizationName: orgName,
      subscription: subData,
    });
  } catch (e) { next(e); }
});

export default router;