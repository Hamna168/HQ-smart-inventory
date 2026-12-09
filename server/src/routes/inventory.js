import { Router } from 'express';
import { z } from 'zod';
import mongoose from 'mongoose';
import Inventory from '../models/Inventory.js';
import InventoryLedger from '../models/InventoryLedger.js';
import Product from '../models/Product.js';
import Warehouse from '../models/Warehouse.js';
import StockMovement from '../models/StockMovement.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { logAudit } from '../services/auditLogger.js';
import { getDefaultOrganization } from '../services/organizationService.js';

const router = Router();

const adjustStockSchema = z.object({
  warehouseId: z.string().min(1, 'Warehouse is required'),
  variantSku: z.string().min(1, 'SKU is required'),
  type: z.enum(['IN', 'OUT', 'ADJUSTMENT', 'QUARANTINE_LOCK']),
  quantity: z.number().int().positive('Quantity must be positive'),
  unitCost: z.number().min(0).default(0),
  batchNumber: z.string().optional().default(''),
  expirationDate: z.string().optional().or(z.date()).nullable(),
  reason: z.string().min(1, 'Adjustment reason is required'),
});

// GET /api/inventory - Query multi-location stock segregation (FR-3.1, FR-3.2, NFR-2.1)
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const { warehouseId, sku } = req.query;

    const filter = { organizationId: orgId };
    if (warehouseId) filter.warehouseId = warehouseId;
    if (sku) filter.variantSku = new RegExp(sku, 'i');

    const page = req.query.page ? Math.max(1, parseInt(req.query.page, 10)) : null;
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || (page ? 50 : 100)));

    const total = await Inventory.countDocuments(filter);
    const query = Inventory.find(filter)
      .populate('warehouseId', 'name code warehouseCode address')
      .populate('productId', 'name productName category brand sellingPrice costPrice minStockThreshold')
      .sort({ variantSku: 1 });

    if (page) {
      query.skip((page - 1) * limit).limit(limit);
    } else if (req.query.limit) {
      query.limit(limit);
    }

    const stockList = await query;

    // Dynamic stock formula check (FR-3.2: Available = OnHand - Reserved)
    const formatted = stockList.map(item => ({
      ...item.toObject(),
      availableQuantity: Math.max(0, (item.onHandQuantity || 0) - (item.reservedQuantity || 0)),
    }));

    res.setHeader('X-Total-Count', total);

    if (page) {
      return res.json({
        data: formatted,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      });
    }

    res.json(formatted);
  } catch (e) {
    next(e);
  }
});

// GET /api/inventory/ledger - Query immutable InventoryLedger (FR-3.3, NFR-2.1)
router.get('/ledger', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const { warehouseId, sku, type } = req.query;

    const filter = { organizationId: orgId };
    if (warehouseId) filter.warehouseId = warehouseId;
    if (sku) filter.variantSku = sku;
    if (type) filter.transactionType = type;

    const page = req.query.page ? Math.max(1, parseInt(req.query.page, 10)) : null;
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || (page ? 50 : 100)));

    const total = await InventoryLedger.countDocuments(filter);
    const query = InventoryLedger.find(filter)
      .populate('warehouseId', 'name code warehouseCode')
      .populate('performedBy', 'name email')
      .sort({ createdAt: -1 });

    if (page) {
      query.skip((page - 1) * limit).limit(limit);
    } else {
      query.limit(limit);
    }

    const ledger = await query;
    res.setHeader('X-Total-Count', total);

    if (page) {
      return res.json({
        data: ledger,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      });
    }

    res.json(ledger);
  } catch (e) {
    next(e);
  }
});

// POST /api/inventory/adjust - Ledger-backed stock adjustment (FR-3.3, FR-3.4)
router.post('/adjust', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  const session = await mongoose.startSession();

  try {
    session.startTransaction();

    const body = adjustStockSchema.parse(req.body);
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;

    let product = await Product.findOne({
      organizationId: orgId,
      $or: [{ sku: body.variantSku }, { 'variants.sku': body.variantSku }],
    }).session(session);

    let inv = await Inventory.findOne({
      organizationId: orgId,
      warehouseId: body.warehouseId,
      variantSku: body.variantSku,
    }).session(session);

    if (!inv) {
      if (!product) throw new Error(`Product or SKU "${body.variantSku}" not found in catalog.`);
      inv = new Inventory({
        organizationId: orgId,
        warehouseId: body.warehouseId,
        productId: product._id,
        variantSku: body.variantSku,
        onHandQuantity: 0,
        reservedQuantity: 0,
        availableQuantity: 0,
        quarantinedQuantity: 0,
        batchNumber: body.batchNumber || '',
        expirationDate: body.expirationDate ? new Date(body.expirationDate) : null,
      });
    }

    const prevOnHand = inv.onHandQuantity;
    let qtyDelta = 0;
    let transactionType = 'ADJUSTMENT';

    if (body.type === 'IN') {
      qtyDelta = body.quantity;
      inv.onHandQuantity += body.quantity;
      transactionType = 'ADJUSTMENT';
    } else if (body.type === 'OUT') {
      if (inv.onHandQuantity < body.quantity) {
        throw new Error(`Cannot adjust out ${body.quantity}. Only ${inv.onHandQuantity} available on hand.`);
      }
      qtyDelta = -body.quantity;
      inv.onHandQuantity -= body.quantity;
      transactionType = 'ADJUSTMENT';
    } else if (body.type === 'ADJUSTMENT') {
      qtyDelta = body.quantity - prevOnHand;
      inv.onHandQuantity = body.quantity;
      transactionType = 'ADJUSTMENT';
    } else if (body.type === 'QUARANTINE_LOCK') {
      // Move from onHand to quarantine (FR-3.5)
      if (inv.onHandQuantity < body.quantity) {
        throw new Error(`Insufficient stock to quarantine. On hand: ${inv.onHandQuantity}`);
      }
      inv.onHandQuantity -= body.quantity;
      inv.quarantinedQuantity += body.quantity;
      qtyDelta = -body.quantity;
      transactionType = 'QUARANTINE_LOCK';
    }

    // Dynamic stock formula update (FR-3.2)
    inv.availableQuantity = Math.max(0, inv.onHandQuantity - inv.reservedQuantity);
    if (body.batchNumber) inv.batchNumber = body.batchNumber;
    if (body.expirationDate) inv.expirationDate = new Date(body.expirationDate);
    await inv.save({ session });

    // Sync product flat stock
    if (product) {
      const prevStock = product.stockQuantity;
      product.stockQuantity = Math.max(0, product.stockQuantity + qtyDelta);
      await product.save({ session });

      await StockMovement.create([{
        product: product._id,
        warehouseId: body.warehouseId,
        variantSku: body.variantSku,
        type: qtyDelta >= 0 ? 'IN' : 'OUT',
        quantity: Math.abs(qtyDelta),
        previousQuantity: prevStock,
        newQuantity: product.stockQuantity,
        unitCost: body.unitCost || product.costPrice || 0,
        referenceDocumentType: 'ADJUSTMENT',
        reason: body.reason,
        performedBy: req.user.id,
      }], { session });
    }

    // Write to InventoryLedger (FR-3.3)
    const [ledgerEntry] = await InventoryLedger.create([{
      organizationId: orgId,
      warehouseId: body.warehouseId,
      variantSku: body.variantSku,
      transactionType,
      quantityChange: qtyDelta,
      resultingOnHand: inv.onHandQuantity,
      unitCost: body.unitCost || (product ? product.costPrice : 0),
      referenceDocumentType: 'ADJUSTMENT',
      performedBy: req.user.id,
      notes: body.reason,
    }], { session });

    await session.commitTransaction();
    session.endSession();

    await logAudit({
      req,
      organizationId: orgId,
      action: 'STOCK_ADJUSTMENT',
      entityType: 'Inventory',
      entityId: inv._id,
      summary: `Stock adjusted for SKU ${body.variantSku} (${qtyDelta >= 0 ? '+' : ''}${qtyDelta}) at warehouse by ${req.user.name}. Reason: ${body.reason}`,
    });

    const populatedInv = await Inventory.findById(inv._id)
      .populate('warehouseId', 'name code')
      .populate('productId', 'name productName');

    res.json({ inventory: populatedInv, ledger: ledgerEntry });
  } catch (e) {
    await session.abortTransaction();
    session.endSession();
    next(e);
  }
});

export default router;
