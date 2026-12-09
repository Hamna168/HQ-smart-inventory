import { Router } from 'express';
import { z } from 'zod';
import mongoose from 'mongoose';
import Warehouse from '../models/Warehouse.js';
import StockTransfer from '../models/StockTransfer.js';
import Product from '../models/Product.js';
import Inventory from '../models/Inventory.js';
import InventoryLedger from '../models/InventoryLedger.js';
import StockMovement from '../models/StockMovement.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { logAudit } from '../services/auditLogger.js';
import { getDefaultOrganization } from '../services/organizationService.js';
import { requireTenantDocument } from '../utils/tenantQuery.js';

const router = Router();

const warehouseSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  code: z.string().min(1, 'Code is required'),
  address: z.string().optional().default(''),
  isMain: z.boolean().optional().default(false),
});

const transferSchema = z.object({
  productId: z.string().min(1, 'Product is required'),
  fromWarehouseId: z.string().min(1, 'Origin warehouse is required'),
  toWarehouseId: z.string().min(1, 'Destination warehouse is required'),
  quantity: z.number().int().positive('Quantity must be positive'),
  note: z.string().optional().default(''),
});

// GET /api/warehouses - Get all warehouses for tenant
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const warehouses = await Warehouse.find({ organizationId: orgId }).sort({ isMain: -1, name: 1 });
    res.json(warehouses);
  } catch (e) {
    next(e);
  }
});

// POST /api/warehouses - Create warehouse
router.post('/', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const body = warehouseSchema.parse(req.body);

    const warehouse = await Warehouse.create({
      ...body,
      warehouseCode: body.code.toUpperCase(),
      code: body.code.toUpperCase(),
      organizationId: orgId,
    });

    await logAudit({
      req,
      organizationId: orgId,
      action: 'WAREHOUSE_CREATED',
      entityType: 'Warehouse',
      entityId: warehouse._id,
      summary: `Created warehouse location: ${warehouse.name} (${warehouse.code})`,
    });

    res.status(201).json(warehouse);
  } catch (e) {
    next(e);
  }
});

// POST /api/warehouses/transfer - Atomic Inter-Warehouse Transfer (FR-3.4, FR-3.1, FR-3.3)
router.post('/transfer', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  const session = await mongoose.startSession();

  try {
    session.startTransaction();

    const { productId, fromWarehouseId, toWarehouseId, quantity, note } = transferSchema.parse(req.body);

    if (fromWarehouseId === toWarehouseId) {
      throw new Error('Origin and destination warehouses must be different.');
    }

    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    
    // Strict tenant boundary validation for Product and Warehouses
    const product = await requireTenantDocument(Product, productId, orgId, 'Product', { session });
    await requireTenantDocument(Warehouse, fromWarehouseId, orgId, 'Origin warehouse', { session });
    await requireTenantDocument(Warehouse, toWarehouseId, orgId, 'Destination warehouse', { session });

    const variantSku = product.sku || (product.variants && product.variants[0]?.sku) || 'DEFAULT';

    // Check origin inventory (strictly tenant-bounded)
    let fromInv = await Inventory.findOne({
      organizationId: orgId,
      warehouseId: fromWarehouseId,
      variantSku,
    }).session(session);

    const availableAtOrigin = fromInv ? (fromInv.onHandQuantity - fromInv.reservedQuantity) : product.stockQuantity;
    if (availableAtOrigin < quantity) {
      throw new Error(`Insufficient stock in origin warehouse. Available: ${availableAtOrigin}, Requested: ${quantity}`);
    }

    if (fromInv) {
      fromInv.onHandQuantity -= quantity;
      fromInv.availableQuantity = Math.max(0, fromInv.onHandQuantity - fromInv.reservedQuantity);
      await fromInv.save({ session });
    }

    // Update destination inventory (strictly tenant-bounded)
    const transferBatch = fromInv?.batchNumber || 'DEFAULT';
    let toInv = await Inventory.findOne({
      organizationId: orgId,
      warehouseId: toWarehouseId,
      variantSku,
      batchNumber: transferBatch,
    }).session(session);

    if (!toInv) {
      toInv = new Inventory({
        organizationId: orgId,
        warehouseId: toWarehouseId,
        productId: product._id,
        variantSku,
        batchNumber: transferBatch,
        onHandQuantity: 0,
        reservedQuantity: 0,
        availableQuantity: 0,
        quarantinedQuantity: 0,
      });
    }

    toInv.onHandQuantity += quantity;
    toInv.availableQuantity = Math.max(0, toInv.onHandQuantity - toInv.reservedQuantity);
    await toInv.save({ session });

    const transferNumber = `TRF-${Date.now().toString().slice(-6)}`;

    const [transfer] = await StockTransfer.create([{
      organizationId: orgId,
      transferNumber,
      product: productId,
      fromWarehouse: fromWarehouseId,
      toWarehouse: toWarehouseId,
      quantity,
      note: note || 'Inter-warehouse Stock Transfer',
      transferredBy: req.user.id,
    }], { session });

    // Ledger entries (FR-3.3, strictly tenant-scoped)
    await InventoryLedger.create([
      {
        organizationId: orgId,
        warehouseId: fromWarehouseId,
        variantSku,
        transactionType: 'TRANSFER_OUT',
        quantityChange: -quantity,
        resultingOnHand: fromInv ? fromInv.onHandQuantity : 0,
        unitCost: product.costPrice || 0,
        referenceDocumentType: 'TRANSFER',
        referenceDocumentId: transfer._id,
        performedBy: req.user.id,
        notes: `Transfer out ${transferNumber} to warehouse ${toWarehouseId}`,
      },
      {
        organizationId: orgId,
        warehouseId: toWarehouseId,
        variantSku,
        transactionType: 'TRANSFER_IN',
        quantityChange: quantity,
        resultingOnHand: toInv.onHandQuantity,
        unitCost: product.costPrice || 0,
        referenceDocumentType: 'TRANSFER',
        referenceDocumentId: transfer._id,
        performedBy: req.user.id,
        notes: `Transfer in ${transferNumber} from warehouse ${fromWarehouseId}`,
      },
    ], { session });

    // Stock Movement logs (strictly tenant-scoped)
    await StockMovement.create([
      {
        organizationId: orgId,
        product: productId,
        warehouseId: toWarehouseId,
        variantSku,
        type: 'TRANSFER_IN',
        quantity,
        previousQuantity: product.stockQuantity,
        newQuantity: product.stockQuantity,
        reason: `Transfer ${transferNumber}`,
        performedBy: req.user.id,
      },
      {
        organizationId: orgId,
        product: productId,
        warehouseId: fromWarehouseId,
        variantSku,
        type: 'TRANSFER_OUT',
        quantity,
        previousQuantity: product.stockQuantity,
        newQuantity: product.stockQuantity,
        reason: `Transfer ${transferNumber}`,
        performedBy: req.user.id,
      },
    ], { session });

    await session.commitTransaction();
    session.endSession();

    await logAudit({
      req,
      organizationId: orgId,
      action: 'STOCK_TRANSFER',
      entityType: 'StockTransfer',
      entityId: transfer._id,
      summary: `Transferred ${quantity} units of ${product.name} (${transferNumber}) by ${req.user.name}`,
    });

    const populatedTransfer = await StockTransfer.findOne({ _id: transfer._id, organizationId: orgId })
      .populate('product', 'name sku')
      .populate('fromWarehouse', 'name code')
      .populate('toWarehouse', 'name code')
      .populate('transferredBy', 'name');

    res.status(201).json(populatedTransfer);
  } catch (e) {
    await session.abortTransaction();
    session.endSession();
    next(e);
  }
});

// GET /api/warehouses/transfers - Get transfer history (Strictly tenant-scoped)
router.get('/transfers', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const transfers = await StockTransfer.find({ organizationId: orgId })
      .populate('product', 'name sku')
      .populate('fromWarehouse', 'name code warehouseCode')
      .populate('toWarehouse', 'name code warehouseCode')
      .populate('transferredBy', 'name email')
      .sort({ createdAt: -1 })
      .limit(100);
    res.json(transfers);
  } catch (e) {
    next(e);
  }
});

export default router;
