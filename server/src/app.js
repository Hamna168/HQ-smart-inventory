import './config/bootstrap.js';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import mongoose from 'mongoose';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import authRoutes from './routes/auth.js';
import productRoutes from './routes/products.js';
import stockRoutes from './routes/stock.js';
import userRoutes from './routes/users.js';
import salesRoutes from './routes/sales.js';
import warehouseRoutes from './routes/warehouses.js';
import analyticsRoutes, { createReorderPoHandler } from './routes/analytics.js';
import organizationRoutes from './routes/organizations.js';
import customerRoutes from './routes/customers.js';
import auditLogRoutes from './routes/auditLogs.js';
import supplierRoutes from './routes/suppliers.js';
import purchaseOrderRoutes from './routes/purchaseOrders.js';
import salesOrderRoutes from './routes/salesOrders.js';
import paymentRoutes from './routes/payments.js';
import rmaRoutes from './routes/rma.js';
import inventoryRoutes from './routes/inventory.js';
import accountingRoutes from './routes/accounting.js';
import subscriptionRoutes from './routes/subscription.js';
import intelligenceRoutes from './routes/intelligence.js';
import marketplaceRoutes, { getMarketplaceProfileHandler, updateMarketplaceProfileHandler } from './routes/marketplace.js';
import chatRoutes from './routes/chat.js';
import { requireAuth, requireRole } from './middleware/auth.js';
import { requireSubscription } from './middleware/checkSubscription.js';
import { sanitizeInput } from './middleware/sanitize.js';
import { validateProductionConfig } from './config/envValidator.js';

// Validate security and environment secrets before boot
validateProductionConfig();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set('trust proxy', 1);

// Production-hardened CORS Policy
const isProduction = process.env.NODE_ENV === 'production';
const configuredOrigins = (process.env.CLIENT_ORIGIN || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

const allowedOrigins = configuredOrigins.length > 0
  ? configuredOrigins
  : (isProduction ? [] : ['http://localhost:5173', 'http://127.0.0.1:5173']);

app.use(helmet({
  contentSecurityPolicy: isProduction ? undefined : false,
}));

app.use(cors({
  origin: (origin, callback) => {
    // Allow non-browser requests (e.g. mobile apps, webhooks from Safepay/PayFast)
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin)) return callback(null, true);
    if (!isProduction) return callback(null, true);
    return callback(new Error(`CORS blocked: origin ${origin} not authorized by tenant policy`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'x-easypaisa-signature', 'x-signature'],
}));
app.use(express.json({
  limit: '2mb',
  verify: (req, _res, buf) => {
    req.rawBody = buf.toString('utf8');
  },
}));
app.use(cookieParser());
app.use(sanitizeInput);
app.use(morgan('dev'));

// Root & Health endpoints
if (!isProduction) {
  app.get('/', (req, res) => {
    res.json({
      name: 'HQ Smart Inventory Platform API',
      version: '2.1.0',
      status: 'online',
      health: '/api/health',
      standard: 'ISO/IEC/IEEE 29148:2018',
    });
  });
}
app.get('/api', (req, res) => {
  res.json({
    name: 'HQ Smart Inventory Platform API',
    version: '2.1.0',
    status: 'online',
    health: '/api/health',
  });
});
app.get('/api/health', (req, res) => {
  const dbReady = mongoose.connection.readyState === 1;
  res.status(dbReady ? 200 : 503).json({
    ok: dbReady,
    status: dbReady ? 'healthy' : 'degraded',
    database: dbReady ? 'connected' : 'disconnected',
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

// Authentication, Organization profile & SaaS Subscription Billing (Always accessible)
app.use('/api/auth', authRoutes);
app.use('/api/subscription', subscriptionRoutes);
app.use('/api/subscriptions', subscriptionRoutes);
app.post('/api/reorder/create-po', requireAuth, requireSubscription, requireRole('OrganizationOwner', 'WarehouseManager', 'admin', 'manager'), createReorderPoHandler);
app.use('/api/organizations', organizationRoutes);
app.use('/api/marketplace', marketplaceRoutes);
app.get('/api/organization/marketplace-profile', requireAuth, requireRole('OrganizationOwner', 'admin'), getMarketplaceProfileHandler);
app.put('/api/organization/marketplace-profile', requireAuth, requireRole('OrganizationOwner', 'admin'), updateMarketplaceProfileHandler);
app.use('/api/chat', requireAuth, chatRoutes);

// Protected Enterprise Business APIs (Authenticated first, then gated by Subscription & 3-Day Grace Period)
app.use('/api/products', requireAuth, requireSubscription, productRoutes);
app.use('/api/stock', requireAuth, requireSubscription, stockRoutes);
app.use('/api/users', requireAuth, requireSubscription, userRoutes);
app.use('/api/sales', requireAuth, requireSubscription, salesRoutes);
app.use('/api/warehouses', requireAuth, requireSubscription, warehouseRoutes);
app.use('/api/analytics', requireAuth, requireSubscription, analyticsRoutes);
app.use('/api/customers', requireAuth, requireSubscription, customerRoutes);
app.use('/api/audit-logs', requireAuth, requireSubscription, auditLogRoutes);
app.use('/api/suppliers', requireAuth, requireSubscription, supplierRoutes);
app.use('/api/purchase-orders', requireAuth, requireSubscription, purchaseOrderRoutes);
app.use('/api/sales-orders', requireAuth, requireSubscription, salesOrderRoutes);
app.use('/api/payments', requireAuth, requireSubscription, paymentRoutes);
app.use('/api/rma', requireAuth, requireSubscription, rmaRoutes);
app.use('/api/inventory', requireAuth, requireSubscription, inventoryRoutes);
app.use('/api/accounting', requireAuth, requireSubscription, accountingRoutes);
app.use('/api/intelligence', requireAuth, requireSubscription, intelligenceRoutes);

// Serve client static assets in production
if (process.env.NODE_ENV === 'production') {
  const clientBuildPath = path.join(__dirname, '../../client/dist');
  app.use(express.static(clientBuildPath));

  app.get('/*splat', (req, res) => {
    res.sendFile(path.join(clientBuildPath, 'index.html'));
  });
}

// Global Error Handler
app.use((err, req, res, next) => {
  if (err.name === 'ZodError') {
    return res.status(400).json({ message: 'Validation failed', issues: err.issues });
  }
  const status = err.status || 500;
  console.error('[API Error]:', err);
  const message = isProduction && status >= 500
    ? 'Internal server error'
    : (err.message || 'Internal server error');
  res.status(status).json({ message });
});

export default app;
