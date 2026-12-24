import { Router } from 'express';
import { z } from 'zod';
import mongoose from 'mongoose';
import PurchaseOrder from '../models/PurchaseOrder.js';
import GoodsReceived from '../models/GoodsReceived.js';
import Product from '../models/Product.js';
import Inventory from '../models/Inventory.js';
import InventoryLedger from '../models/InventoryLedger.js';
import StockMovement from '../models/StockMovement.js';
import Supplier from '../models/Supplier.js';
import SupplierReturn from '../models/SupplierReturn.js';
import Warehouse from '../models/Warehouse.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { logAudit } from '../services/auditLogger.js';
import { getDefaultOrganization } from '../services/organizationService.js';
import { postJournalEntry } from '../services/accountingService.js';
import { requireTenantDocument } from '../utils/tenantQuery.js';

const router = Router();

const poItemSchema = z.object({
  productId: z.string().optional(),
  variantSku: z.string().min(1, 'SKU is required'),
  productName: z.string().min(1, 'Product name is required'),
  packagingUnit: z.string().optional().default('Piece'), // e.g. 'Carton (48 Pcs)' or 'Dozen (12 Pcs)' or 'Piece'
  packagingQuantity: z.number().positive().optional(), // Entered cartons/dozens
  conversionFactor: z.number().positive().optional().default(1), // Factor to convert to base pieces
  orderedQuantity: z.number().int().positive('Quantity must be positive'),
  unitCost: z.number().min(0, 'Unit cost cannot be negative'), // Cost per base unit (piece/set)
  unit: z.string().default('Piece'),
});

const createPoSchema = z.object({
  supplierId: z.string().min(1, 'Supplier is required'),
  destinationWarehouseId: z.string().min(1, 'Destination warehouse is required'),
  items: z.array(poItemSchema).min(1, 'At least one item required'),
  currency: z.string().default('USD'),
  exchangeRate: z.number().positive().default(1),
  notes: z.string().optional().default(''),
});

const grnItemSchema = z.object({
  variantSku: z.string().min(1),
  productName: z.string().min(1),
  packagingUnit: z.string().optional(),
  conversionFactor: z.number().positive().optional().default(1),
  orderedQuantity: z.number().min(0),
  receivedQuantity: z.number().int().min(0),
  damagedQuantity: z.number().int().min(0).default(0),
  unitCost: z.number().min(0),
  batchNumber: z.string().optional().default(''),
  expirationDate: z.string().optional().or(z.date()).nullable(),
});

const createGrnSchema = z.object({
  items: z.array(grnItemSchema).min(1),
  vendorCreditClaim: z.object({
    claimed: z.boolean().default(false),
    amount: z.number().default(0),
    reason: z.string().default(''),
  }).optional(),
  notes: z.string().optional().default(''),
});

// GET /api/purchase-orders - List purchase orders (Supports NFR-2.1 pagination up to 100 entries)
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const filter = { organizationId: orgId };

    if (req.query.status) {
      filter.status = req.query.status.toUpperCase();
    }
    if (req.query.supplierId) {
      filter.supplierId = req.query.supplierId;
    }

    const page = req.query.page ? Math.max(1, parseInt(req.query.page, 10)) : null;
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || (page ? 50 : 100)));

    const total = await PurchaseOrder.countDocuments(filter);
    const query = PurchaseOrder.find(filter)
      .populate('supplierId', 'companyName currency contactName')
      .populate('destinationWarehouseId', 'name code warehouseCode')
      .populate('createdBy', 'name email')
      .populate('approvedBy', 'name email')
      .sort({ createdAt: -1 });

    if (page) {
      query.skip((page - 1) * limit).limit(limit);
    } else {
      query.limit(limit);
    }

    const pos = await query;
    res.setHeader('X-Total-Count', total);

    if (page) {
      return res.json({
        data: pos,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      });
    }

    res.json(pos);
  } catch (e) {
    next(e);
  }
});

// GET /api/purchase-orders/:id - Get single PO (Strictly tenant-scoped)
router.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const po = await PurchaseOrder.findOne({ _id: req.params.id, organizationId: orgId })
      .populate('supplierId', 'companyName currency contactName email phone address')
      .populate('destinationWarehouseId', 'name code warehouseCode address')
      .populate('createdBy', 'name email')
      .populate('approvedBy', 'name email');
    if (!po) return res.status(404).json({ message: 'Purchase Order not found' });
    res.json(po);
  } catch (e) {
    next(e);
  }
});

// POST /api/purchase-orders - Create PO (FR-4.1: creating PO shall NOT increase available stock)
router.post('/', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const body = createPoSchema.parse(req.body);

    // Strict tenant boundary validation for supplier and warehouse
    await requireTenantDocument(Supplier, body.supplierId, orgId, 'Supplier');
    await requireTenantDocument(Warehouse, body.destinationWarehouseId, orgId, 'Warehouse');

    const items = body.items.map(item => ({
      ...item,
      lineTotal: item.orderedQuantity * item.unitCost,
      receivedQuantity: 0,
    }));
    const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
    const poNumber = `PO-${Date.now().toString().slice(-6)}`;

    const po = await PurchaseOrder.create({
      organizationId: orgId,
      poNumber,
      supplierId: body.supplierId,
      destinationWarehouseId: body.destinationWarehouseId,
      items,
      subtotal,
      currency: body.currency,
      exchangeRate: body.exchangeRate, // FR-4.3: Multi-currency spot rate
      notes: body.notes,
      status: 'DRAFT',
      createdBy: req.user.id,
    });

    await logAudit({
      req,
      organizationId: orgId,
      action: 'PO_CREATED',
      entityType: 'PurchaseOrder',
      entityId: po._id,
      summary: `Purchase Order ${poNumber} created (Subtotal: ${subtotal} ${body.currency}) by ${req.user.name}`,
    });

    const populated = await PurchaseOrder.findOne({ _id: po._id, organizationId: orgId })
      .populate('supplierId', 'companyName currency')
      .populate('destinationWarehouseId', 'name code')
      .populate('createdBy', 'name');

    res.status(201).json(populated);
  } catch (e) {
    next(e);
  }
});

// PATCH /api/purchase-orders/:id/approve - Approve PO (Strictly tenant-scoped)
router.patch('/:id/approve', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const po = await PurchaseOrder.findOne({ _id: req.params.id, organizationId: orgId });
    if (!po) return res.status(404).json({ message: 'Purchase Order not found' });
    if (po.status !== 'DRAFT') {
      return res.status(400).json({ message: `Cannot approve PO in status ${po.status}` });
    }

    po.status = 'APPROVED';
    po.approvedBy = req.user.id;
    po.approvedAt = new Date();
    await po.save();

    await logAudit({
      req,
      organizationId: po.organizationId,
      action: 'PO_APPROVED',
      entityType: 'PurchaseOrder',
      entityId: po._id,
      summary: `Purchase Order ${po.poNumber} approved by ${req.user.name}`,
    });

    res.json(po);
  } catch (e) {
    next(e);
  }
});

// PATCH /api/purchase-orders/:id/send - Send PO to vendor (Strictly tenant-scoped)
router.patch('/:id/send', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const po = await PurchaseOrder.findOne({ _id: req.params.id, organizationId: orgId });
    if (!po) return res.status(404).json({ message: 'Purchase Order not found' });
    if (!['APPROVED', 'DRAFT'].includes(po.status)) {
      return res.status(400).json({ message: `Cannot send PO in status ${po.status}` });
    }

    po.status = 'SENT_TO_VENDOR';
    await po.save();

    await logAudit({
      req,
      organizationId: po.organizationId,
      action: 'PO_SENT_TO_VENDOR',
      entityType: 'PurchaseOrder',
      entityId: po._id,
      summary: `Purchase Order ${po.poNumber} marked as sent to vendor by ${req.user.name}`,
    });

    res.json(po);
  } catch (e) {
    next(e);
  }
});

// POST /api/purchase-orders/:id/grn - Execute Goods Received Note (Strictly tenant-bounded)
router.post('/:id/grn', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  const session = await mongoose.startSession();
  let committed = false;

  try {
    session.startTransaction();

    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const performedBy = req.user.id || req.user._id;
    const po = await PurchaseOrder.findOne({ _id: req.params.id, organizationId: orgId }).session(session);
    if (!po) {
      const err = new Error('Purchase Order not found');
      err.status = 404;
      throw err;
    }
    if (!['APPROVED', 'SENT_TO_VENDOR', 'PARTIALLY_RECEIVED'].includes(po.status)) {
      const err = new Error(`Cannot receive goods for PO in status "${po.status}". Must be Approved, Sent to Vendor, or Partially Received.`);
      err.status = 400;
      throw err;
    }

    const body = createGrnSchema.parse(req.body);
    const grnNumber = `GRN-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 90 + 10)}`;
    const warehouseId = po.destinationWarehouseId;

    const grnItems = [];

    for (const item of body.items) {
      const normalizedSku = String(item.variantSku || '').trim().toUpperCase();
      const batchNum = item.batchNumber ? String(item.batchNumber).trim().toUpperCase() : 'DEFAULT';
      const receivedQty = Number(item.receivedQuantity) || 0;
      const damagedQty = Number(item.damagedQuantity) || 0;
      const goodQty = receivedQty - damagedQty;
      const unitCost = Number(item.unitCost) || 0;

      if (receivedQty < 0 || damagedQty < 0 || goodQty < 0) {
        const err = new Error(`Invalid receiving quantities for SKU: ${normalizedSku}`);
        err.status = 400;
        throw err;
      }

      const expDate = item.expirationDate ? new Date(item.expirationDate) : null;

      grnItems.push({
        variantSku: normalizedSku,
        productName: item.productName,
        orderedQuantity: Number(item.orderedQuantity) || 0,
        receivedQuantity: receivedQty,
        damagedQuantity: damagedQty,
        unitCost,
        batchNumber: batchNum,
        expirationDate: expDate,
        lineTotal: receivedQty * unitCost,
      });

      // Find or create product (strictly tenant-bounded)
      let product = await Product.findOne({
        organizationId: orgId,
        $or: [
          { sku: normalizedSku },
          { 'variants.sku': normalizedSku },
        ],
      }).session(session);

      if (!product) {
        const createdProducts = await Product.create([{
          organizationId: orgId,
          productName: item.productName,
          name: item.productName,
          category: 'General',
          sku: normalizedSku,
          costPrice: unitCost,
          sellingPrice: Math.round(unitCost * 1.3),
          stockQuantity: 0,
          warehouse: warehouseId,
          variants: [{
            sku: normalizedSku,
            variantName: item.productName,
            costPrice: unitCost,
            standardWholesalePrice: Math.round(unitCost * 1.3),
            baseUnit: 'Piece',
            reorderLevel: 10,
            isActive: true,
          }],
        }], { session });
        product = createdProducts[0];
      }

      // Atomic upsert on Inventory to prevent duplicate key (E11000) errors
      const invUpdate = {
        $inc: {
          onHandQuantity: goodQty,
          quarantinedQuantity: damagedQty,
        },
        $setOnInsert: {
          organizationId: orgId,
          warehouseId,
          productId: product._id,
          variantSku: normalizedSku,
          batchNumber: batchNum,
          reservedQuantity: 0,
        },
      };
      if (expDate) {
        invUpdate.$set = { expirationDate: expDate };
      }

      const invRecord = await Inventory.findOneAndUpdate(
        {
          organizationId: orgId,
          warehouseId,
          variantSku: normalizedSku,
          batchNumber: batchNum,
        },
        invUpdate,
        {
          upsert: true,
          new: true,
          setDefaultsOnInsert: true,
          session,
        }
      );

      // Recompute availableQuantity explicitly (findOneAndUpdate bypasses pre('save') hooks)
      const computedAvailable = Math.max(0, (invRecord.onHandQuantity || 0) - (invRecord.reservedQuantity || 0));
      if (invRecord.availableQuantity !== computedAvailable) {
        invRecord.availableQuantity = computedAvailable;
        await invRecord.save({ session });
      }

      // Update Product flat stockQuantity for backwards compatibility
      const prevProdQty = product.stockQuantity || 0;
      product.stockQuantity = prevProdQty + goodQty;
      await product.save({ session });

      // Write immutable entry to InventoryLedger
      if (goodQty > 0) {
        await InventoryLedger.create([{
          organizationId: orgId,
          warehouseId,
          variantSku: normalizedSku,
          batchNumber: batchNum,
          expirationDate: expDate,
          transactionType: 'PURCHASE_RECEIPT',
          quantityChange: goodQty,
          resultingOnHand: invRecord.onHandQuantity,
          unitCost,
          referenceDocumentType: 'GRN',
          performedBy,
          notes: `Goods Received ${grnNumber} against ${po.poNumber} (Batch: ${batchNum})`,
        }], { session });

        await StockMovement.create([{
          organizationId: orgId,
          product: product._id,
          warehouseId,
          variantSku: normalizedSku,
          type: 'IN',
          quantity: goodQty,
          previousQuantity: prevProdQty,
          newQuantity: product.stockQuantity,
          unitCost,
          referenceDocumentType: 'GRN',
          reason: `GRN ${grnNumber} - PO ${po.poNumber}`,
          performedBy,
        }], { session });
      }

      // If damaged goods, log quarantine lock in ledger
      if (damagedQty > 0) {
        await InventoryLedger.create([{
          organizationId: orgId,
          warehouseId,
          variantSku: normalizedSku,
          batchNumber: batchNum,
          expirationDate: expDate,
          transactionType: 'QUARANTINE_LOCK',
          quantityChange: damagedQty,
          resultingOnHand: invRecord.quarantinedQuantity,
          unitCost,
          referenceDocumentType: 'GRN',
          performedBy,
          notes: `Damaged stock quarantined on GRN ${grnNumber}. Vendor credit claim logged.`,
        }], { session });
      }

      // Update PO items received quantities
      const poItem = po.items.find(i => String(i.variantSku || '').trim().toUpperCase() === normalizedSku);
      if (poItem) {
        poItem.receivedQuantity = (poItem.receivedQuantity || 0) + receivedQty;
      }
    }

    // Determine if PO is fully fulfilled or partially received
    const allFulfilled = po.items.every(i => (i.receivedQuantity || 0) >= i.orderedQuantity);
    po.status = allFulfilled ? 'FULLY_RECEIVED' : 'PARTIALLY_RECEIVED';
    await po.save({ session });

    // Create GRN document
    const [createdGrn] = await GoodsReceived.create([{
      organizationId: orgId,
      grnNumber,
      purchaseOrderId: po._id,
      supplierId: po.supplierId,
      warehouseId,
      items: grnItems,
      status: 'COMPLETED',
      vendorCreditClaim: body.vendorCreditClaim || { claimed: false, amount: 0, reason: '' },
      notes: body.notes,
      receivedBy: performedBy,
      receivedAt: new Date(),
    }], { session });

    // Financial & Double-Entry Accounting Integration
    const totalGoodValue = grnItems.reduce((s, i) => s + ((i.receivedQuantity - i.damagedQuantity) * i.unitCost), 0);
    const totalDamagedValue = grnItems.reduce((s, i) => s + (i.damagedQuantity * i.unitCost), 0);
    const grossBillValue = totalGoodValue + totalDamagedValue;

    // 1. Update Supplier Payable Account (strictly tenant-bounded)
    const supplier = await Supplier.findOne({ _id: po.supplierId, organizationId: orgId }).session(session);
    if (supplier && grossBillValue > 0) {
      supplier.totalBilled = (supplier.totalBilled || 0) + grossBillValue;
      supplier.payableBalance = (supplier.payableBalance || 0) + grossBillValue;
      await supplier.save({ session });
    }

    // 2. Post Double-Entry General Journal Entry (only when monetary value > 0)
    if (grossBillValue > 0) {
      const journalLines = [];
      if (totalGoodValue > 0) {
        journalLines.push({
          accountCode: '1300', // Inventory Asset (Finished Goods)
          debit: totalGoodValue,
          credit: 0,
          memo: `Inventory intake (${grnNumber}) against PO ${po.poNumber}`,
        });
      }

      if (totalDamagedValue > 0) {
        journalLines.push({
          accountCode: '1350', // Quarantined Goods & Vendor Claims in Transit
          debit: totalDamagedValue,
          credit: 0,
          memo: `Damaged stock quarantined (${grnNumber}) pending vendor return`,
        });
      }

      journalLines.push({
        accountCode: '2010', // Accounts Payable (Suppliers)
        debit: 0,
        credit: grossBillValue,
        memo: `Supplier payable bill for ${supplier?.companyName || 'Supplier'} (${grnNumber})`,
      });

      await postJournalEntry({
        organizationId: orgId,
        referenceType: 'GRN',
        referenceId: createdGrn._id,
        referenceNumber: grnNumber,
        description: `Procurement Goods Receipt ${grnNumber} from ${supplier?.companyName || 'Supplier'} (PO: ${po.poNumber})`,
        lines: journalLines,
        createdBy: performedBy,
        session,
      });
    }

    await session.commitTransaction();
    committed = true;
    await session.endSession();

    await logAudit({
      req,
      organizationId: orgId,
      action: 'GRN_RECEIVED',
      entityType: 'GoodsReceived',
      entityId: createdGrn._id,
      summary: `Goods Received Note ${grnNumber} processed for PO ${po.poNumber} by ${req.user.name}. Bill Rs. ${grossBillValue.toFixed(2)} added to supplier payable.`,
    });

    const populatedGrn = await GoodsReceived.findById(createdGrn._id)
      .populate('purchaseOrderId', 'poNumber')
      .populate('supplierId', 'companyName')
      .populate('warehouseId', 'name code')
      .populate('receivedBy', 'name email');

    res.status(201).json({ grn: populatedGrn, po, supplierBill: { grossBillValue, totalGoodValue, totalDamagedValue } });
  } catch (e) {
    console.error('[GRN Error]', e);
    if (!committed) {
      await session.abortTransaction().catch(() => {});
      await session.endSession().catch(() => {});
    }
    next(e);
  }
});

// GET /api/purchase-orders/quarantine - Query quarantined damaged goods across warehouses
router.get('/quarantine/all', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const quarantined = await Inventory.find({
      organizationId: orgId,
      quarantinedQuantity: { $gt: 0 },
    })
      .populate('warehouseId', 'name code warehouseCode address')
      .populate('productId', 'name productName category brand sellingPrice costPrice')
      .sort({ updatedAt: -1 });

    res.json(quarantined);
  } catch (e) {
    next(e);
  }
});

// GET /api/purchase-orders/supplier-returns - List all supplier returns / debit note claims
router.get('/supplier-returns/all', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const returns = await SupplierReturn.find({ organizationId: orgId })
      .populate('supplierId', 'companyName contactName email phone payableBalance')
      .populate('warehouseId', 'name code warehouseCode')
      .populate('processedBy', 'name email')
      .sort({ createdAt: -1 });

    res.json(returns);
  } catch (e) {
    next(e);
  }
});

// POST /api/purchase-orders/supplier-returns - Execute Supplier Return / Vendor Credit Note Claim for Damaged Goods
router.post('/supplier-returns', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  const session = await mongoose.startSession();

  try {
    session.startTransaction();

    const schema = z.object({
      supplierId: z.string().min(1, 'Supplier is required'),
      warehouseId: z.string().min(1, 'Warehouse is required'),
      grnId: z.string().optional(),
      items: z.array(z.object({
        variantSku: z.string().min(1, 'SKU is required'),
        productName: z.string().min(1, 'Product name is required'),
        quantity: z.number().int().positive('Return quantity must be positive'),
        unitCost: z.number().min(0, 'Unit cost cannot be negative'),
        reason: z.string().optional().default('Damaged / Manufacturing defect'),
      })).min(1, 'At least one return item is required'),
      notes: z.string().optional().default(''),
    });

    let rawData = { ...req.body };
    if (!rawData.items && rawData.variantSku && (rawData.returnedQuantity || rawData.quantity)) {
      rawData.items = [{
        variantSku: rawData.variantSku,
        productName: rawData.productName || rawData.variantSku,
        quantity: Number(rawData.returnedQuantity || rawData.quantity),
        unitCost: Number(rawData.unitCost || 0),
        reason: rawData.reason || 'Damaged in transit / Manufacturing defect',
      }];
    }

    const body = schema.parse(rawData);
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;

    const supplier = await Supplier.findOne({ _id: body.supplierId, organizationId: orgId }).session(session);
    if (!supplier) throw new Error('Supplier not found or unauthorized for this organization');

    await requireTenantDocument(Warehouse, body.warehouseId, orgId, 'Warehouse', { session });

    let totalAmount = 0;
    const returnItems = [];

    for (const item of body.items) {
      const inv = await Inventory.findOne({
        organizationId: orgId,
        warehouseId: body.warehouseId,
        variantSku: item.variantSku,
      }).session(session);

      if (!inv || (inv.quarantinedQuantity || 0) < item.quantity) {
        const availableQuarantine = inv ? inv.quarantinedQuantity : 0;
        throw new Error(`Insufficient quarantined stock for ${item.variantSku}. Quarantined: ${availableQuarantine}, Requested Return: ${item.quantity}`);
      }

      // Deduct from quarantined stock
      inv.quarantinedQuantity -= item.quantity;
      await inv.save({ session });

      const lineTotal = item.quantity * item.unitCost;
      totalAmount += lineTotal;

      returnItems.push({
        variantSku: item.variantSku,
        productName: item.productName,
        quantity: item.quantity,
        unitCost: item.unitCost,
        lineTotal,
        reason: item.reason,
      });

      // Write to immutable InventoryLedger using the SUPPLIER_RETURN transaction type!
      await InventoryLedger.create([{
        organizationId: orgId,
        warehouseId: body.warehouseId,
        variantSku: item.variantSku,
        transactionType: 'SUPPLIER_RETURN',
        quantityChange: -item.quantity,
        resultingOnHand: inv.quarantinedQuantity,
        unitCost: item.unitCost,
        referenceDocumentType: 'GRN',
        referenceDocumentId: body.grnId || null,
        performedBy: req.user.id,
        notes: `Returned to supplier ${supplier.companyName}. Reason: ${item.reason}`,
      }], { session });

      await StockMovement.create([{
        organizationId: orgId,
        product: inv.productId,
        warehouseId: body.warehouseId,
        variantSku: item.variantSku,
        type: 'OUT',
        quantity: item.quantity,
        previousQuantity: inv.quarantinedQuantity + item.quantity,
        newQuantity: inv.quarantinedQuantity,
        unitCost: item.unitCost,
        referenceDocumentType: 'GRN',
        reason: `Supplier Return: ${item.reason}`,
        performedBy: req.user.id,
      }], { session });
    }

    // Update Supplier: reduce debt owed to supplier, track credit claim
    const prevPayable = supplier.payableBalance || 0;
    supplier.payableBalance = Math.max(0, prevPayable - totalAmount);
    supplier.totalCreditClaimed = (supplier.totalCreditClaimed || 0) + totalAmount;
    await supplier.save({ session });

    const returnNumber = `SR-${Date.now().toString().slice(-6)}`;
    const debitNoteNumber = `DN-VEND-${Date.now().toString().slice(-6)}`;

    const [createdReturn] = await SupplierReturn.create([{
      organizationId: orgId,
      returnNumber,
      debitNoteNumber,
      supplierId: supplier._id,
      supplierName: supplier.companyName,
      warehouseId: body.warehouseId,
      grnId: body.grnId || undefined,
      items: returnItems,
      totalAmount,
      status: 'RETURNED_TO_SUPPLIER',
      notes: body.notes,
      processedBy: req.user.id,
      processedAt: new Date(),
    }], { session });

    // Post Double-Entry Journal Entry:
    // Debit Accounts Payable (reduces what we owe supplier)
    // Credit Quarantined Goods & Vendor Claims (clears the damaged stock asset)
    await postJournalEntry({
      organizationId: orgId,
      referenceType: 'SUPPLIER_RETURN',
      referenceId: createdReturn._id,
      referenceNumber: debitNoteNumber,
      description: `Supplier Return & Debit Note ${debitNoteNumber} issued to ${supplier.companyName} for damaged goods`,
      lines: [
        {
          accountCode: '2010', // Accounts Payable - Supplier
          debit: totalAmount,
          credit: 0,
          memo: `Supplier debit note: Debt reduced by Rs. ${totalAmount.toFixed(2)}`,
        },
        {
          accountCode: '1350', // Quarantined Goods & Vendor Claims in Transit
          debit: 0,
          credit: totalAmount,
          memo: `Quarantined stock returned/cleared for credit note ${debitNoteNumber}`,
        },
      ],
      createdBy: req.user.id,
      session,
    });

    await session.commitTransaction();
    session.endSession();

    await logAudit({
      req,
      organizationId: orgId,
      action: 'SUPPLIER_RETURN_PROCESSED',
      entityType: 'SupplierReturn',
      entityId: createdReturn._id,
      summary: `Supplier Return ${returnNumber} processed for ${supplier.companyName}. Debit note ${debitNoteNumber} for Rs. ${totalAmount.toFixed(2)} adjusted against supplier payable.`,
    });

    res.status(201).json({
      supplierReturn: createdReturn,
      supplier,
      adjustedPayable: supplier.payableBalance,
      creditedAmount: totalAmount,
    });
  } catch (e) {
    await session.abortTransaction();
    session.endSession();
    next(e);
  }
});

// GET /api/purchase-orders/grns/all - List all GRNs
router.get('/grns/all', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const grns = await GoodsReceived.find({ organizationId: orgId })
      .populate('purchaseOrderId', 'poNumber status')
      .populate('supplierId', 'companyName currency')
      .populate('warehouseId', 'name code')
      .populate('receivedBy', 'name email')
      .sort({ createdAt: -1 })
      .limit(100);
    res.json(grns);
  } catch (e) {
    next(e);
  }
});

export default router;
