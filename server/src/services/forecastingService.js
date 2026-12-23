import Inventory from '../models/Inventory.js';
import InventoryLedger from '../models/InventoryLedger.js';
import Product from '../models/Product.js';
import PurchaseOrder from '../models/PurchaseOrder.js';
import Supplier from '../models/Supplier.js';
import Warehouse from '../models/Warehouse.js';
import { logAudit } from './auditLogger.js';

/**
 * Computes exponential smoothing velocity over daily demand buckets.
 * Pure helper exported for unit testing.
 */
export function computeExponentialSmoothingVelocity(dailyCounts = [], alpha = 0.3) {
  if (!Array.isArray(dailyCounts) || dailyCounts.length === 0) return 0;
  let forecast = Number(dailyCounts[0]) || 0;
  for (let i = 1; i < dailyCounts.length; i++) {
    forecast = alpha * (Number(dailyCounts[i]) || 0) + (1 - alpha) * forecast;
  }
  return Number(forecast.toFixed(4));
}

/**
 * Builds per-(warehouseId, variantSku) demand forecasting insights from InventoryLedger.
 */
export async function generateDemandForecast(organizationId, lookbackDays = 30) {
  const since = new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000);

  const [ledgerRows, inventoryRows, products, warehouses] = await Promise.all([
    InventoryLedger.find({
      organizationId,
      transactionType: 'SALES_SHIPMENT',
      createdAt: { $gte: since },
    }).lean(),
    Inventory.find({ organizationId }).lean(),
    Product.find({ organizationId }).lean(),
    Warehouse.find({ organizationId }).lean(),
  ]);

  const warehouseMap = new Map(warehouses.map(w => [String(w._id), w]));
  const productBySku = new Map();
  for (const p of products) {
    if (p.sku) productBySku.set(String(p.sku).toUpperCase(), p);
    for (const v of p.variants || []) {
      if (v.sku) productBySku.set(String(v.sku).toUpperCase(), { ...p, _matchedVariant: v });
    }
  }

  // Group daily outbound quantities by warehouseId|variantSku
  const bucketMap = new Map();
  const todayMs = new Date().setUTCHours(0, 0, 0, 0);

  for (const entry of ledgerRows) {
    const key = `${entry.warehouseId}|${String(entry.variantSku).toUpperCase()}`;
    if (!bucketMap.has(key)) {
      bucketMap.set(key, Array(lookbackDays).fill(0));
    }
    const dayMs = new Date(entry.createdAt).setUTCHours(0, 0, 0, 0);
    const daysAgo = Math.floor((todayMs - dayMs) / (24 * 60 * 60 * 1000));
    const idx = lookbackDays - 1 - daysAgo;
    if (idx >= 0 && idx < lookbackDays) {
      bucketMap.get(key)[idx] += Math.abs(Number(entry.quantityChange) || 0);
    }
  }

  const forecasts = [];

  for (const inv of inventoryRows) {
    const sku = String(inv.variantSku || '').toUpperCase();
    const whId = String(inv.warehouseId);
    const key = `${whId}|${sku}`;
    const dailySeries = bucketMap.get(key) || Array(lookbackDays).fill(0);

    const totalSold = dailySeries.reduce((a, b) => a + b, 0);
    const movingAvgDaily = totalSold / lookbackDays;
    const expSmoothingDaily = computeExponentialSmoothingVelocity(dailySeries, 0.3);
    const effectiveVelocity = Math.max(movingAvgDaily, expSmoothingDaily);

    const product = productBySku.get(sku);
    const variant = product?._matchedVariant;
    const reorderLevel = variant?.reorderLevel ?? product?.minStockThreshold ?? 10;
    const unitCost = variant?.costPrice ?? product?.costPrice ?? 0;

    const availableQty = Math.max(0, (inv.onHandQuantity || 0) - (inv.reservedQuantity || 0));
    const daysUntilStockout = effectiveVelocity > 0
      ? Math.floor(availableQty / effectiveVelocity)
      : null;

    const targetBufferDays = 30;
    const projectedDemand = Math.ceil(effectiveVelocity * targetBufferDays);
    const recommendedReorderQty = Math.max(0, (projectedDemand + reorderLevel) - availableQty);

    const riskLevel = availableQty <= reorderLevel
      ? 'CRITICAL_LOW'
      : (daysUntilStockout !== null && daysUntilStockout <= 7 ? 'WARNING_STOCKOUT_SOON' : 'HEALTHY');

    forecasts.push({
      warehouseId: whId,
      warehouseName: warehouseMap.get(whId)?.name || 'Warehouse',
      productId: inv.productId || product?._id || null,
      variantSku: sku,
      productName: product?.productName || product?.name || sku,
      onHandQuantity: inv.onHandQuantity || 0,
      reservedQuantity: inv.reservedQuantity || 0,
      availableQuantity: availableQty,
      reorderLevel,
      unitsSoldLookback: totalSold,
      movingAverageDaily: Number(movingAvgDaily.toFixed(2)),
      exponentialSmoothingDaily: Number(expSmoothingDaily.toFixed(2)),
      daysUntilStockout,
      recommendedReorderQty,
      estimatedReorderCost: Number((recommendedReorderQty * unitCost).toFixed(2)),
      unitCost,
      riskLevel,
    });
  }

  return forecasts.sort((a, b) => {
    const rank = { CRITICAL_LOW: 0, WARNING_STOCKOUT_SOON: 1, HEALTHY: 2 };
    return (rank[a.riskLevel] ?? 2) - (rank[b.riskLevel] ?? 2);
  });
}

/**
 * Auto-generates DRAFT Purchase Orders grouped by warehouse for low-stock SKUs.
 * NEVER increases stock on hand — stock only increases once a GRN is confirmed.
 */
export async function autoDraftPurchaseOrders(organizationId, performedByUserId, options = {}) {
  const forecasts = await generateDemandForecast(organizationId, options.lookbackDays || 30);
  const candidates = forecasts.filter(
    f => (f.riskLevel === 'CRITICAL_LOW' || f.riskLevel === 'WARNING_STOCKOUT_SOON') && f.recommendedReorderQty > 0
  );

  if (candidates.length === 0) {
    return { draftedCount: 0, purchaseOrders: [], message: 'All SKUs are healthy; no draft POs required.' };
  }

  const defaultSupplier = await Supplier.findOne({ organizationId, isActive: { $ne: false } }).sort({ createdAt: 1 });
  if (!defaultSupplier) {
    return {
      draftedCount: 0,
      purchaseOrders: [],
      message: 'No active supplier found. Please add a supplier before auto-drafting Purchase Orders.',
    };
  }

  // Group candidates by warehouse
  const byWarehouse = new Map();
  for (const c of candidates) {
    if (!byWarehouse.has(c.warehouseId)) byWarehouse.set(c.warehouseId, []);
    byWarehouse.get(c.warehouseId).push(c);
  }

  const createdPOs = [];
  for (const [warehouseId, items] of byWarehouse.entries()) {
    const poItems = items.map(item => {
      const qty = Math.max(1, item.recommendedReorderQty);
      const unitCost = Math.max(0, Number(item.unitCost) || 0);
      return {
        productId: item.productId || undefined,
        variantSku: item.variantSku,
        productName: item.productName,
        orderedQuantity: qty,
        receivedQuantity: 0,
        unitCost,
        unit: 'Piece',
        lineTotal: Number((qty * unitCost).toFixed(2)),
      };
    });

    const subtotal = Number(poItems.reduce((sum, i) => sum + i.lineTotal, 0).toFixed(2));
    const poNumber = `PO-AUTO-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 900 + 100)}`;

    const po = await PurchaseOrder.create({
      organizationId,
      poNumber,
      supplierId: defaultSupplier._id,
      destinationWarehouseId: warehouseId,
      items: poItems,
      status: 'DRAFT',
      subtotal,
      currency: 'PKR',
      notes: 'Auto-generated by Demand Forecasting Engine (awaiting human review & GRN confirmation).',
      createdBy: performedByUserId,
    });

    await logAudit({
      organizationId,
      performedBy: performedByUserId,
      action: 'AUTO_DRAFT_PO_CREATED',
      entityType: 'PurchaseOrder',
      entityId: po._id,
      summary: `Forecasting engine drafted PO ${po.poNumber} with ${poItems.length} low-stock SKU(s) totaling PKR ${subtotal.toLocaleString()}.`,
    });

    createdPOs.push(po);
  }

  return {
    draftedCount: createdPOs.length,
    purchaseOrders: createdPOs,
    message: `Generated ${createdPOs.length} draft Purchase Order(s) for low-stock SKUs.`,
  };
}
