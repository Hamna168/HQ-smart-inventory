import { Router } from 'express';
import mongoose from 'mongoose';
import Product from '../models/Product.js';
import PurchaseOrder from '../models/PurchaseOrder.js';
import GoodsReceived from '../models/GoodsReceived.js';
import Inventory from '../models/Inventory.js';
import InventoryLedger from '../models/InventoryLedger.js';
import SalesOrder from '../models/SalesOrder.js';
import Invoice from '../models/Invoice.js';
import RMA from '../models/RMA.js';
import AuditLog from '../models/AuditLog.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();

// Strictly restrict financial profit intelligence to OrganizationOwner, Accountant, and Platform Admin
const allowBpiAccess = requireRole('OrganizationOwner', 'Accountant', 'admin', 'Admin', 'SuperAdmin');

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

// GET /api/intelligence/batch-to-profit/options
// Returns searchable lists of products and purchase batches/GRNs scoped strictly to tenant organizationId
router.get('/batch-to-profit/options', requireAuth, allowBpiAccess, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId;
    if (!orgId) {
      return res.json({ products: [], purchaseBatches: [] });
    }

    const [products, grns, inventoryRows, salesOrders] = await Promise.all([
      Product.find({ organizationId: orgId })
        .select('_id productName name sku variants costPrice sellingPrice')
        .sort({ productName: 1 })
        .lean(),
      GoodsReceived.find({ organizationId: orgId })
        .populate('supplierId', 'companyName name')
        .populate('warehouseId', 'name code')
        .populate('purchaseOrderId', 'poNumber currency')
        .sort({ receivedAt: -1, createdAt: -1 })
        .limit(200)
        .lean(),
      Inventory.find({ organizationId: orgId })
        .select('productId variantSku batchNumber onHandQuantity quarantinedQuantity')
        .lean(),
      SalesOrder.find({
        organizationId: orgId,
        status: { $ne: 'CANCELLED' },
      })
        .select('items.productId items.variantSku')
        .lean(),
    ]);

    const activeProductIds = new Set();
    const activeSkus = new Set();

    for (const inv of inventoryRows) {
      if (inv.productId) activeProductIds.add(String(inv.productId));
      if (inv.variantSku) activeSkus.add(String(inv.variantSku).toUpperCase());
    }
    for (const grn of grns) {
      for (const item of grn.items || []) {
        if (item.variantSku) activeSkus.add(String(item.variantSku).toUpperCase());
      }
    }
    for (const so of salesOrders) {
      for (const item of so.items || []) {
        if (item.productId) activeProductIds.add(String(item.productId));
        if (item.variantSku) activeSkus.add(String(item.variantSku).toUpperCase());
      }
    }

    const productOptions = products
      .filter((p) => {
        if (activeProductIds.has(String(p._id))) return true;
        if (p.sku && activeSkus.has(String(p.sku).toUpperCase())) return true;
        return (p.variants || []).some((v) => v.sku && activeSkus.has(String(v.sku).toUpperCase()));
      })
      .map((p) => ({
        _id: p._id,
        name: p.productName || p.name || 'Unnamed Product',
        sku: p.sku || p.variants?.[0]?.sku || '',
        skus: [
          ...(p.sku ? [String(p.sku).toUpperCase()] : []),
          ...(p.variants || []).map((v) => String(v.sku || '').toUpperCase()).filter(Boolean),
        ],
      }));

    // Include all products as fallback if org has products created without GRNs yet
    const finalProducts = productOptions.length > 0
      ? productOptions
      : products.map((p) => ({
          _id: p._id,
          name: p.productName || p.name || 'Unnamed Product',
          sku: p.sku || p.variants?.[0]?.sku || '',
          skus: [
            ...(p.sku ? [String(p.sku).toUpperCase()] : []),
            ...(p.variants || []).map((v) => String(v.sku || '').toUpperCase()).filter(Boolean),
          ],
        }));

    const purchaseBatches = [];
    for (const grn of grns) {
      for (const item of grn.items || []) {
        const batchNumber = String(item.batchNumber || grn.grnNumber || 'DEFAULT').toUpperCase();
        purchaseBatches.push({
          batchId: `${grn._id}:${item.variantSku}:${batchNumber}`,
          grnId: grn._id,
          grnNumber: grn.grnNumber,
          poNumber: grn.purchaseOrderId?.poNumber || '',
          batchNumber,
          variantSku: String(item.variantSku || '').toUpperCase(),
          productName: item.productName || item.variantSku,
          supplierName: grn.supplierId?.companyName || grn.supplierId?.name || 'Supplier',
          warehouseName: grn.warehouseId?.name || grn.warehouseId?.code || 'Warehouse',
          receivedAt: grn.receivedAt || grn.createdAt,
          receivedQuantity: Number(item.receivedQuantity || 0),
          unitCost: Number(item.unitCost || 0),
        });
      }
    }

    res.json({
      products: finalProducts,
      purchaseBatches,
      hasData: purchaseBatches.length > 0 || finalProducts.length > 0 || salesOrders.length > 0,
    });
  } catch (e) {
    next(e);
  }
});

// GET /api/intelligence/batch-to-profit/trace?productId=...&batchId=...
// Traces full 7-stage lifecycle strictly scoped to tenant organizationId
router.get('/batch-to-profit/trace', requireAuth, allowBpiAccess, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId;
    const emptyResponse = {
      hasData: false,
      selection: { productId: null, batchId: null, productName: '', batchNumber: '', skus: [] },
      kpis: {
        batchCostCogs: 0,
        totalBatchPurchaseCost: 0,
        totalRevenueNet: 0,
        grossProfit: 0,
        profitMarginPercent: 0,
        unrealizedStockValue: 0,
        remainingQuantity: 0,
      },
      stages: {
        purchaseBatches: [],
        supplierPricing: [],
        warehouseMovements: { summary: { totalOnHand: 0, totalReserved: 0, totalAvailable: 0, totalQuarantined: 0 }, balances: [], ledger: [] },
        packagingConversions: [],
        customerSales: [],
        profitCalculation: {
          grossRevenue: 0,
          rmaReturnsValue: 0,
          netRevenue: 0,
          unitsSoldNet: 0,
          cogs: 0,
          grossProfit: 0,
          profitMarginPercent: 0,
          remainingQty: 0,
          averageUnitCost: 0,
          unrealizedStockValue: 0,
        },
        auditHistory: [],
      },
    };

    if (!orgId) {
      return res.json(emptyResponse);
    }

    const { productId, batchId } = req.query;
    let parsedGrnId = null;
    let parsedBatchSku = null;
    let parsedBatchNumber = null;

    if (batchId && typeof batchId === 'string') {
      const parts = batchId.split(':');
      if (parts.length >= 1 && mongoose.Types.ObjectId.isValid(parts[0])) {
        parsedGrnId = parts[0];
      }
      if (parts.length >= 2 && parts[1]) {
        parsedBatchSku = parts[1].toUpperCase();
      }
      if (parts.length >= 3 && parts[2]) {
        parsedBatchNumber = parts[2].toUpperCase();
      }
    }

    let selectedProduct = null;
    if (productId && mongoose.Types.ObjectId.isValid(String(productId))) {
      selectedProduct = await Product.findOne({ _id: productId, organizationId: orgId }).lean();
    }

    const targetSkusSet = new Set();
    if (selectedProduct) {
      if (selectedProduct.sku) targetSkusSet.add(String(selectedProduct.sku).toUpperCase());
      for (const v of selectedProduct.variants || []) {
        if (v.sku) targetSkusSet.add(String(v.sku).toUpperCase());
      }
    }
    if (parsedBatchSku) {
      targetSkusSet.add(parsedBatchSku);
    }

    // Load GRNs strictly for this org
    const grnFilter = { organizationId: orgId };
    if (parsedGrnId) grnFilter._id = parsedGrnId;
    const grns = await GoodsReceived.find(grnFilter)
      .populate('supplierId', 'companyName name contactName')
      .populate('warehouseId', 'name code')
      .populate('purchaseOrderId', 'poNumber currency exchangeRate status createdAt')
      .sort({ receivedAt: -1, createdAt: -1 })
      .lean();

    // If no explicit filter provided, return zero-state if no GRNs/sales exist
    if (grns.length === 0 && !selectedProduct) {
      const anySale = await SalesOrder.exists({ organizationId: orgId, status: { $ne: 'CANCELLED' } });
      if (!anySale) return res.json(emptyResponse);
    }

    const skuFilterList = Array.from(targetSkusSet);

    // Stage 1 & 2: Purchase Batches & Supplier Pricing
    const purchaseBatches = [];
    const supplierPricing = [];
    const batchCostBySku = new Map();
    const matchedGrnIds = [];
    const matchedPoIds = [];

    for (const grn of grns) {
      for (const item of grn.items || []) {
        const sku = String(item.variantSku || '').toUpperCase();
        const batchNum = String(item.batchNumber || grn.grnNumber || 'DEFAULT').toUpperCase();

        if (skuFilterList.length > 0 && !skuFilterList.includes(sku)) continue;
        if (parsedBatchNumber && batchNum !== parsedBatchNumber) continue;

        const receivedQty = Number(item.receivedQuantity || 0);
        const damagedQty = Number(item.damagedQuantity || 0);
        const unitCost = Number(item.unitCost || 0);
        const totalCost = round2(item.lineTotal || (receivedQty + damagedQty) * unitCost);
        const currency = grn.purchaseOrderId?.currency || 'PKR';

        purchaseBatches.push({
          grnId: grn._id,
          grnNumber: grn.grnNumber,
          poNumber: grn.purchaseOrderId?.poNumber || '',
          batchNumber: batchNum,
          receivedDate: grn.receivedAt || grn.createdAt,
          supplierName: grn.supplierId?.companyName || grn.supplierId?.name || 'Supplier',
          warehouseName: grn.warehouseId?.name || grn.warehouseId?.code || 'Warehouse',
          variantSku: sku,
          productName: item.productName || sku,
          quantityReceived: receivedQty,
          damagedQuantity: damagedQty,
          expirationDate: item.expirationDate || null,
        });

        supplierPricing.push({
          grnNumber: grn.grnNumber,
          poNumber: grn.purchaseOrderId?.poNumber || '',
          batchNumber: batchNum,
          variantSku: sku,
          supplierName: grn.supplierId?.companyName || grn.supplierId?.name || 'Supplier',
          unitCost: round2(unitCost),
          quantity: receivedQty,
          totalBatchCost: totalCost,
          currency,
        });

        const existing = batchCostBySku.get(sku) || { totalCost: 0, totalQty: 0 };
        existing.totalCost += receivedQty * unitCost;
        existing.totalQty += receivedQty;
        batchCostBySku.set(sku, existing);

        matchedGrnIds.push(grn._id);
        if (grn.purchaseOrderId?._id) matchedPoIds.push(grn.purchaseOrderId._id);
        if (!targetSkusSet.has(sku)) targetSkusSet.add(sku);
      }
    }

    const effectiveSkus = Array.from(targetSkusSet);

    // Stage 3: Warehouse Stock Movements & Current Balances
    const invFilter = { organizationId: orgId };
    if (effectiveSkus.length > 0) invFilter.variantSku = { $in: effectiveSkus };
    if (parsedBatchNumber) invFilter.batchNumber = parsedBatchNumber;

    const ledgerFilter = { organizationId: orgId };
    if (effectiveSkus.length > 0) ledgerFilter.variantSku = { $in: effectiveSkus };
    if (parsedBatchNumber) ledgerFilter.batchNumber = parsedBatchNumber;

    const [inventoryBalances, ledgerEntries, relatedProducts] = await Promise.all([
      Inventory.find(invFilter)
        .populate('warehouseId', 'name code')
        .sort({ updatedAt: -1 })
        .lean(),
      InventoryLedger.find(ledgerFilter)
        .populate('warehouseId', 'name code')
        .populate('performedBy', 'name role')
        .sort({ createdAt: -1 })
        .limit(100)
        .lean(),
      effectiveSkus.length > 0
        ? Product.find({
            organizationId: orgId,
            $or: [
              { sku: { $in: effectiveSkus } },
              { 'variants.sku': { $in: effectiveSkus } },
            ],
          }).lean()
        : Product.find({ organizationId: orgId }).limit(50).lean(),
    ]);

    const movementSummary = inventoryBalances.reduce(
      (acc, inv) => {
        acc.totalOnHand += Number(inv.onHandQuantity || 0);
        acc.totalReserved += Number(inv.reservedQuantity || 0);
        acc.totalAvailable += Number(inv.availableQuantity || 0);
        acc.totalQuarantined += Number(inv.quarantinedQuantity || 0);
        return acc;
      },
      { totalOnHand: 0, totalReserved: 0, totalAvailable: 0, totalQuarantined: 0 }
    );

    const warehouseMovements = {
      summary: movementSummary,
      balances: inventoryBalances.map((inv) => ({
        warehouseName: inv.warehouseId?.name || inv.warehouseId?.code || 'Warehouse',
        variantSku: inv.variantSku,
        batchNumber: inv.batchNumber,
        onHandQuantity: Number(inv.onHandQuantity || 0),
        reservedQuantity: Number(inv.reservedQuantity || 0),
        availableQuantity: Number(inv.availableQuantity || 0),
        quarantinedQuantity: Number(inv.quarantinedQuantity || 0),
      })),
      ledger: ledgerEntries.map((l) => ({
        _id: l._id,
        date: l.createdAt,
        transactionType: l.transactionType,
        warehouseName: l.warehouseId?.name || l.warehouseId?.code || 'Warehouse',
        variantSku: l.variantSku,
        batchNumber: l.batchNumber,
        quantityChange: Number(l.quantityChange || 0),
        resultingOnHand: Number(l.resultingOnHand || 0),
        unitCost: round2(l.unitCost || 0),
        referenceDocumentType: l.referenceDocumentType || '',
        performedBy: l.performedBy?.name || 'System',
        notes: l.notes || '',
      })),
    };

    // Stage 4: Packaging Conversions
    const packagingConversions = [];
    for (const prod of relatedProducts) {
      for (const v of prod.variants || []) {
        const sku = String(v.sku || '').toUpperCase();
        if (effectiveSkus.length > 0 && !effectiveSkus.includes(sku)) continue;

        const batchAvg = batchCostBySku.get(sku);
        const baseUnitCost = batchAvg && batchAvg.totalQty > 0
          ? batchAvg.totalCost / batchAvg.totalQty
          : Number(v.costPrice || prod.costPrice || 0);

        for (const conv of v.unitConversions || []) {
          const factor = Number(conv.conversionFactor || 1);
          packagingConversions.push({
            productName: prod.productName || prod.name,
            variantSku: sku,
            baseUnit: v.baseUnit || 'Piece',
            packagingUnit: conv.unitName,
            conversionFactor: factor,
            ratioLabel: `1 ${conv.unitName} = ${factor} ${v.baseUnit || 'Piece'}(s)`,
            baseUnitCost: round2(baseUnitCost),
            packagingUnitCost: round2(conv.purchasePrice ?? (baseUnitCost * factor)),
            barcode: conv.barcode || '',
          });
        }
      }
    }

    // Stage 5: Customer Sales, Invoices & RMAs
    const soFilter = {
      organizationId: orgId,
      status: { $ne: 'CANCELLED' },
    };
    if (effectiveSkus.length > 0) {
      soFilter['items.variantSku'] = { $in: effectiveSkus };
    }

    const salesOrders = await SalesOrder.find(soFilter)
      .populate('customerId', 'companyName name')
      .populate('warehouseId', 'name code')
      .sort({ createdAt: -1 })
      .lean();

    const soIds = salesOrders.map((s) => s._id);
    const [invoices, rmas] = await Promise.all([
      soIds.length > 0
        ? Invoice.find({ organizationId: orgId, salesOrderId: { $in: soIds } }).lean()
        : [],
      soIds.length > 0 || effectiveSkus.length > 0
        ? RMA.find({
            organizationId: orgId,
            status: { $in: ['APPROVED', 'COMPLETED'] },
            ...(effectiveSkus.length > 0 ? { 'items.variantSku': { $in: effectiveSkus } } : { salesOrderId: { $in: soIds } }),
          }).lean()
        : [],
    ]);

    const invoiceBySoId = new Map(invoices.map((inv) => [String(inv.salesOrderId), inv]));

    // Map returned quantities/amounts per SKU from approved/completed RMAs
    const rmaReturnBySku = new Map();
    let totalRmaValue = 0;
    let totalRmaQty = 0;
    for (const rma of rmas) {
      for (const item of rma.items || []) {
        const sku = String(item.variantSku || '').toUpperCase();
        if (effectiveSkus.length > 0 && !effectiveSkus.includes(sku)) continue;
        const qty = Number(item.returnedQuantity || 0);
        const amt = Number(item.lineTotal || qty * Number(item.unitPrice || 0));
        totalRmaQty += qty;
        totalRmaValue += amt;
        const cur = rmaReturnBySku.get(sku) || { qty: 0, amount: 0 };
        cur.qty += qty;
        cur.amount += amt;
        rmaReturnBySku.set(sku, cur);
      }
    }

    const customerSales = [];
    let grossRevenue = 0;
    let totalUnitsSold = 0;
    let totalCogs = 0;

    for (const so of salesOrders) {
      const inv = invoiceBySoId.get(String(so._id));
      for (const item of so.items || []) {
        const sku = String(item.variantSku || '').toUpperCase();
        if (effectiveSkus.length > 0 && !effectiveSkus.includes(sku)) continue;

        const qty = Number(item.quantity || 0);
        const sellingPrice = Number(item.unitPrice || 0);
        const lineRevenue = Number(item.lineTotal || qty * sellingPrice);

        const batchAvg = batchCostBySku.get(sku);
        const actualUnitCost = Number(item.unitCost || 0) > 0
          ? Number(item.unitCost)
          : (batchAvg && batchAvg.totalQty > 0 ? batchAvg.totalCost / batchAvg.totalQty : 0);

        const lineCogs = qty * actualUnitCost;

        grossRevenue += lineRevenue;
        totalUnitsSold += qty;
        totalCogs += lineCogs;

        customerSales.push({
          salesOrderId: so._id,
          orderNumber: so.orderNumber,
          invoiceNumber: inv?.invoiceNumber || 'Pending',
          paymentStatus: inv?.status || so.status,
          customerName: so.customerId?.companyName || so.customerId?.name || inv?.customerName || 'Customer',
          warehouseName: so.warehouseId?.name || so.warehouseId?.code || 'Warehouse',
          saleDate: so.dispatchedAt || so.createdAt,
          variantSku: sku,
          productName: item.productName || sku,
          quantitySold: qty,
          sellingPricePerUnit: round2(sellingPrice),
          lineRevenue: round2(lineRevenue),
          unitCost: round2(actualUnitCost),
          lineProfit: round2(lineRevenue - lineCogs),
        });
      }
    }

    // Stage 6: Actual Profit Calculation
    const totalBatchPurchaseCost = supplierPricing.reduce((sum, p) => sum + p.totalBatchCost, 0);
    const totalBatchReceivedQty = purchaseBatches.reduce((sum, b) => sum + b.quantityReceived, 0);
    const averageUnitCost = totalBatchReceivedQty > 0
      ? (totalBatchPurchaseCost / totalBatchReceivedQty)
      : (totalUnitsSold > 0 ? totalCogs / totalUnitsSold : 0);

    const netRevenue = Math.max(0, round2(grossRevenue - totalRmaValue));
    const unitsSoldNet = Math.max(0, totalUnitsSold - totalRmaQty);
    const finalCogs = round2(totalCogs);
    const grossProfit = round2(netRevenue - finalCogs);
    const profitMarginPercent = netRevenue > 0 ? round2((grossProfit / netRevenue) * 100) : 0;

    const remainingQty = movementSummary.totalOnHand;
    const unrealizedStockValue = round2(remainingQty * averageUnitCost);

    const profitCalculation = {
      grossRevenue: round2(grossRevenue),
      rmaReturnsValue: round2(totalRmaValue),
      netRevenue,
      unitsSoldNet,
      cogs: finalCogs,
      grossProfit,
      profitMarginPercent,
      remainingQty,
      averageUnitCost: round2(averageUnitCost),
      unrealizedStockValue,
    };

    // Stage 7: Financial Audit History (strictly scoped to req.user.organizationId)
    const entityIds = [
      ...matchedGrnIds,
      ...matchedPoIds,
      ...soIds,
      ...invoices.map((i) => i._id),
      ...rmas.map((r) => r._id),
    ];

    const auditOr = [];
    if (entityIds.length > 0) {
      auditOr.push({ entityId: { $in: entityIds } });
    }
    if (effectiveSkus.length > 0) {
      const skuRegex = new RegExp(effectiveSkus.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'i');
      auditOr.push({ summary: skuRegex });
    }

    const auditFilter = {
      organizationId: orgId,
      ...(auditOr.length > 0 ? { $or: auditOr } : {}),
    };

    const auditLogs = await AuditLog.find(auditFilter)
      .sort({ createdAt: -1 })
      .limit(50)
      .lean();

    const auditHistory = auditLogs.map((log) => ({
      _id: log._id,
      timestamp: log.createdAt,
      action: log.action,
      entityType: log.entityType || log.targetEntity || 'System',
      userName: log.userName || 'System',
      summary: log.summary || '',
    }));

    const hasData =
      purchaseBatches.length > 0 ||
      customerSales.length > 0 ||
      inventoryBalances.length > 0;

    res.json({
      hasData,
      selection: {
        productId: selectedProduct?._id || null,
        batchId: batchId || null,
        productName: selectedProduct?.productName || selectedProduct?.name || '',
        batchNumber: parsedBatchNumber || '',
        skus: effectiveSkus,
      },
      kpis: {
        batchCostCogs: finalCogs,
        totalBatchPurchaseCost: round2(totalBatchPurchaseCost),
        totalRevenueNet: netRevenue,
        grossProfit,
        profitMarginPercent,
        unrealizedStockValue,
        remainingQuantity: remainingQty,
      },
      stages: {
        purchaseBatches,
        supplierPricing,
        warehouseMovements,
        packagingConversions,
        customerSales,
        profitCalculation,
        auditHistory,
      },
    });
  } catch (e) {
    next(e);
  }
});

export default router;
