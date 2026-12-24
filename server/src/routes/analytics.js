import { Router } from 'express';
import Product from '../models/Product.js';
import Inventory from '../models/Inventory.js';
import SalesOrder from '../models/SalesOrder.js';
import Sale from '../models/Sale.js';
import PurchaseOrder from '../models/PurchaseOrder.js';
import GoodsReceived from '../models/GoodsReceived.js';
import Supplier from '../models/Supplier.js';
import Warehouse from '../models/Warehouse.js';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { getDefaultOrganization } from '../services/organizationService.js';
import { generateDemandForecast, autoDraftPurchaseOrders } from '../services/forecastingService.js';
import { detectOperationalAnomalies } from '../services/anomalyService.js';
import { logAudit } from '../services/auditLogger.js';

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
        unitCost,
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

// GET /api/analytics/product-vendor/:sku - Auto-detect previous supplier for a SKU
router.get('/product-vendor/:sku', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const sku = String(req.params.sku || '').trim().toUpperCase();

    let vendor = null;
    let unitCost = null;

    // 1. Check most recent GRN for this SKU
    const lastGrn = await GoodsReceived.findOne({
      organizationId: orgId,
      'items.variantSku': sku,
    })
      .populate('supplierId', 'companyName contactName phone email currency')
      .sort({ receivedAt: -1, createdAt: -1 })
      .lean();

    if (lastGrn?.supplierId) {
      vendor = lastGrn.supplierId;
      const grnItem = (lastGrn.items || []).find(i => String(i.variantSku || '').toUpperCase() === sku);
      if (grnItem?.unitCost !== undefined) unitCost = grnItem.unitCost;
    }

    // 2. Fallback to most recent PurchaseOrder for this SKU
    if (!vendor) {
      const lastPo = await PurchaseOrder.findOne({
        organizationId: orgId,
        'items.variantSku': sku,
      })
        .populate('supplierId', 'companyName contactName phone email currency')
        .sort({ createdAt: -1 })
        .lean();

      if (lastPo?.supplierId) {
        vendor = lastPo.supplierId;
        const poItem = (lastPo.items || []).find(i => String(i.variantSku || '').toUpperCase() === sku);
        if (poItem?.unitCost !== undefined) unitCost = poItem.unitCost;
      }
    }

    res.json({ sku, previousVendor: vendor, lastUnitCost: unitCost });
  } catch (e) { next(e); }
});

// Shared handler for POST /api/reorder/create-po and POST /api/analytics/create-po
export async function createReorderPoHandler(req, res, next) {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const schema = z.object({
      productId: z.string().optional(),
      variantSku: z.string().min(1, 'SKU is required'),
      productName: z.string().min(1, 'Product name is required'),
      quantity: z.number().int().positive('Order quantity must be at least 1'),
      unitCost: z.number().min(0).default(0),
      supplierId: z.string().optional(),
      warehouseId: z.string().optional(),
      notes: z.string().optional().default(''),
    });

    const data = schema.parse(req.body || {});
    const sku = data.variantSku.trim().toUpperCase();

    // Resolve supplier (explicit or auto-detected)
    let supplier = null;
    if (data.supplierId) {
      supplier = await Supplier.findOne({ _id: data.supplierId, organizationId: orgId });
    }
    if (!supplier) {
      const lastPo = await PurchaseOrder.findOne({
        organizationId: orgId,
        'items.variantSku': sku,
      }).sort({ createdAt: -1 });
      if (lastPo?.supplierId) {
        supplier = await Supplier.findOne({ _id: lastPo.supplierId, organizationId: orgId });
      }
    }
    if (!supplier) {
      supplier = await Supplier.findOne({ organizationId: orgId, isActive: { $ne: false } }).sort({ createdAt: 1 });
    }
    if (!supplier) {
      return res.status(400).json({ message: 'No active supplier found. Please create a supplier first.' });
    }

    // Resolve warehouse
    let warehouse = null;
    if (data.warehouseId) {
      warehouse = await Warehouse.findOne({ _id: data.warehouseId, organizationId: orgId });
    }
    if (!warehouse) {
      warehouse = await Warehouse.findOne({ organizationId: orgId, isMain: true }) ||
        await Warehouse.findOne({ organizationId: orgId }).sort({ createdAt: 1 });
    }
    if (!warehouse) {
      return res.status(400).json({ message: 'No warehouse found. Please create a warehouse first.' });
    }

    const lineTotal = Math.round(data.quantity * data.unitCost * 100) / 100;
    const poNumber = `PO-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 90 + 10)}`;

    const po = await PurchaseOrder.create({
      organizationId: orgId,
      poNumber,
      supplierId: supplier._id,
      destinationWarehouseId: warehouse._id,
      items: [{
        productId: data.productId || undefined,
        variantSku: sku,
        productName: data.productName,
        orderedQuantity: data.quantity,
        receivedQuantity: 0,
        unitCost: data.unitCost,
        unit: 'Piece',
        lineTotal,
      }],
      subtotal: lineTotal,
      currency: supplier.currency || 'PKR',
      notes: data.notes || `Quick reorder placed from Reorder Intelligence for ${sku}.`,
      status: 'APPROVED',
      createdBy: req.user.id || req.user._id,
      approvedBy: req.user.id || req.user._id,
      approvedAt: new Date(),
    });

    await logAudit({
      req,
      organizationId: orgId,
      action: 'REORDER_PO_CREATED',
      entityType: 'PurchaseOrder',
      entityId: po._id,
      summary: `Reorder PO ${po.poNumber} created for ${data.quantity} x ${sku} from ${supplier.companyName} (Rs. ${lineTotal.toFixed(2)})`,
    });

    const populated = await PurchaseOrder.findById(po._id)
      .populate('supplierId', 'companyName currency')
      .populate('destinationWarehouseId', 'name code');

    res.status(201).json({
      ok: true,
      po: populated,
      message: `Purchase Order ${po.poNumber} placed with ${supplier.companyName} for ${data.quantity} units.`,
    });
  } catch (e) { next(e); }
}

router.post('/create-po', requireAuth, requireRole('OrganizationOwner', 'WarehouseManager', 'admin', 'manager'), createReorderPoHandler);

export default router;
