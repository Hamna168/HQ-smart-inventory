import { Router } from 'express';
import Product from '../models/Product.js';
import Inventory from '../models/Inventory.js';
import SalesOrder from '../models/SalesOrder.js';
import Sale from '../models/Sale.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { getDefaultOrganization } from '../services/organizationService.js';
import { generateDemandForecast, autoDraftPurchaseOrders } from '../services/forecastingService.js';
import { detectOperationalAnomalies } from '../services/anomalyService.js';

const router = Router();

// GET /api/analytics/reorder-insights - Reorder Intelligence & Sales Velocity (Strictly tenant-scoped)
router.get('/reorder-insights', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const products = await Product.find({ organizationId: orgId }).populate('category', 'name');

    // Look at last 30 days of sales data strictly for this tenant
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const [salesOrders, salesHistory, inventoryRows] = await Promise.all([
      SalesOrder.find({
        organizationId: orgId,
        createdAt: { $gte: thirtyDaysAgo },
        status: { $in: ['CONFIRMED', 'ALLOCATED', 'DISPATCHED', 'INVOICED', 'COMPLETED'] },
      }),
      Sale.find({
        organizationId: orgId,
        createdAt: { $gte: thirtyDaysAgo },
      }),
      Inventory.find({ organizationId: orgId }).lean(),
    ]);

    // Aggregate actual multi-warehouse stock per productId and variantSku
    const stockByProductId = {};
    const hasInventoryRecord = new Set();
    for (const inv of inventoryRows) {
      const pid = inv.productId ? inv.productId.toString() : null;
      if (!pid) continue;
      hasInventoryRecord.add(pid);
      const avail = Math.max(0, (inv.onHandQuantity || 0) - (inv.reservedQuantity || 0));
      stockByProductId[pid] = (stockByProductId[pid] || 0) + avail;
    }

    // Aggregate total units sold per product in last 30 days
    const unitsSoldMap = {};

    salesOrders.forEach(order => {
      (order.items || []).forEach(item => {
        const pId = item.productId ? item.productId.toString() : null;
        if (pId) {
          unitsSoldMap[pId] = (unitsSoldMap[pId] || 0) + (item.quantity || 0);
        }
      });
    });

    salesHistory.forEach(sale => {
      (sale.items || []).forEach(item => {
        const pId = item.product ? item.product.toString() : null;
        if (pId) {
          unitsSoldMap[pId] = (unitsSoldMap[pId] || 0) + (item.quantity || 0);
        }
      });
    });

    // Build predictive insights per product
    const insights = products.map(product => {
      const pid = product._id.toString();
      const totalSold30Days = unitsSoldMap[pid] || 0;
      const avgDailySales = totalSold30Days / 30;
      const liveStock = hasInventoryRecord.has(pid) ? stockByProductId[pid] : (product.stockQuantity || 0);

      // Predict days of stock remaining
      const daysOfStockLeft = avgDailySales > 0
        ? Math.round(liveStock / avgDailySales)
        : 999;

      // Calculate Economic Reorder Quantity (Targeting 30-day stock buffer + min threshold)
      const targetBufferDays = 30;
      const projectedDemand = Math.ceil(avgDailySales * targetBufferDays);
      const minThreshold = product.variants?.[0]?.reorderLevel ?? product.minStockThreshold ?? 10;
      const recommendedReorderQty = Math.max(0, (projectedDemand + minThreshold) - liveStock);

      const status = liveStock <= minThreshold
        ? 'CRITICAL_LOW'
        : daysOfStockLeft <= 7
          ? 'WARNING_RUNOUT_SOON'
          : 'HEALTHY';

      const unitCost = product.variants?.[0]?.costPrice ?? product.costPrice ?? 0;

      return {
        _id: product._id,
        sku: product.sku || product.variants?.[0]?.sku || 'N/A',
        name: product.productName || product.name,
        category: product.category?.name || (typeof product.category === 'string' ? product.category : 'General'),
        currentStock: liveStock,
        minStockThreshold: minThreshold,
        unitsSold30Days: totalSold30Days,
        avgDailySales: Number(avgDailySales.toFixed(2)),
        daysOfStockLeft: daysOfStockLeft === 999 ? '30+ Days' : `${daysOfStockLeft} Days`,
        recommendedReorderQty,
        estimatedReorderCost: Number((recommendedReorderQty * unitCost).toFixed(2)),
        status,
      };
    });

    res.json(insights);
  } catch (e) { next(e); }
});

// GET /api/analytics/forecasting - Warehouse & SKU level moving-average + exponential smoothing forecast
router.get('/forecasting', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const lookbackDays = Math.min(90, Math.max(7, Number(req.query.days) || 30));
    const forecasts = await generateDemandForecast(orgId, lookbackDays);
    res.json({ lookbackDays, count: forecasts.length, forecasts });
  } catch (e) { next(e); }
});

// POST /api/analytics/auto-draft-po - Auto-generate DRAFT POs for low-stock SKUs (never increments stock)
router.post('/auto-draft-po', requireAuth, requireRole('OrganizationOwner', 'WarehouseManager', 'admin'), async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const result = await autoDraftPurchaseOrders(orgId, req.user.id, {
      lookbackDays: Math.min(90, Math.max(7, Number(req.body?.days) || 30)),
    });
    res.json({ ok: true, ...result });
  } catch (e) { next(e); }
});

// GET /api/analytics/anomalies - Statistical z-score anomaly alerts
router.get('/anomalies', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const threshold = Math.max(1.0, Number(req.query.threshold) || 2.0);
    const logAlerts = req.query.log === 'true';
    const result = await detectOperationalAnomalies(orgId, { threshold, logAlerts });
    res.json(result);
  } catch (e) { next(e); }
});

export default router;
