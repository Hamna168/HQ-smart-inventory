import { Router } from 'express';
import { z } from 'zod';
import mongoose from 'mongoose';
import RMA from '../models/RMA.js';
import Customer from '../models/Customer.js';
import Product from '../models/Product.js';
import Inventory from '../models/Inventory.js';
import InventoryLedger from '../models/InventoryLedger.js';
import StockMovement from '../models/StockMovement.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { logAudit } from '../services/auditLogger.js';
import { getDefaultOrganization } from '../services/organizationService.js';

const router = Router();

const rmaItemSchema = z.object({
  variantSku: z.string().min(1, 'SKU is required'),
  productName: z.string().min(1, 'Product name is required'),
  returnedQuantity: z.number().int().positive('Quantity must be positive'),
  unitPrice: z.number().min(0, 'Unit price cannot be negative'),
  disposition: z.enum(['RETURN_TO_STOCK', 'QUARANTINE', 'SCRAPPED']).default('RETURN_TO_STOCK'),
});

const createRmaSchema = z.object({
  customerId: z.string().min(1, 'Customer is required'),
  salesOrderId: z.string().optional().or(z.literal('')),
  warehouseId: z.string().min(1, 'Warehouse is required'),
  items: z.array(rmaItemSchema).min(1, 'At least one return item required'),
  reason: z.string().optional().default(''),
});

// GET /api/rma - List return authorizations
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const rmas = await RMA.find({ organizationId: orgId })
      .populate('customerId', 'companyName name creditLimit currentBalance')
      .populate('salesOrderId', 'orderNumber grandTotal')
      .populate('warehouseId', 'name code')
      .populate('createdBy', 'name email')
      .populate('processedBy', 'name email')
      .sort({ createdAt: -1 })
      .limit(100);
    res.json(rmas);
  } catch (e) {
    next(e);
  }
});

// POST /api/rma - Create RMA request
router.post('/', requireAuth, requireRole('admin', 'manager', 'sales'), async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const body = createRmaSchema.parse(req.body);

    const items = body.items.map(item => ({
      ...item,
      lineTotal: item.returnedQuantity * item.unitPrice,
    }));
    const creditNoteAmount = items.reduce((s, i) => s + i.lineTotal, 0);
    const rmaNumber = `RMA-${Date.now().toString().slice(-6)}`;

    const rma = await RMA.create({
      organizationId: orgId,
      rmaNumber,
      customerId: body.customerId,
      salesOrderId: body.salesOrderId || null,
      warehouseId: body.warehouseId,
      items,
      creditNoteAmount,
      reason: body.reason,
      status: 'PENDING',
      createdBy: req.user.id,
    });

    await logAudit({
      req,
      organizationId: orgId,
      action: 'RMA_CREATED',
      entityType: 'RMA',
      entityId: rma._id,
      summary: `RMA ${rmaNumber} created (Credit Note: $${creditNoteAmount.toFixed(2)}) by ${req.user.name}`,
    });

    const populated = await RMA.findById(rma._id)
      .populate('customerId', 'companyName name')
      .populate('warehouseId', 'name code')
      .populate('createdBy', 'name');

    res.status(201).json(populated);
  } catch (e) {
    next(e);
  }
});

// PATCH /api/rma/:id/process - Process RMA: Issue Credit Note & Route Returned Stock (FR-5.5)
router.patch('/:id/process', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  const session = await mongoose.startSession();

  try {
    session.startTransaction();

    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const rma = await RMA.findOne({ _id: req.params.id, organizationId: orgId }).session(session);
    if (!rma) throw new Error('RMA not found or unauthorized for this organization');
    if (rma.status !== 'PENDING') {
      throw new Error(`Cannot process RMA in status "${rma.status}".`);
    }

    const customer = await Customer.findOne({
      _id: rma.customerId,
      $or: [{ organizationId: orgId }, { organization: orgId }],
    }).session(session);
    if (!customer) throw new Error('Customer not found or unauthorized for this organization');

    // Issue Credit Note: Reduce customer balance (FR-5.5)
    const prevBalance = customer.currentBalance;
    customer.currentBalance = Math.max(0, (customer.currentBalance || 0) - rma.creditNoteAmount);

    // If customer was on credit hold, check if balance now within threshold
    if (customer.isOnCreditHold && customer.currentBalance <= customer.creditLimit) {
      customer.isOnCreditHold = false;
      customer.creditHoldReason = '';
    }
    await customer.save({ session });

    // Route returned stock (FR-5.5)
    for (const item of rma.items) {
      const product = await Product.findOne({
        organizationId: orgId,
        $or: [{ sku: item.variantSku }, { 'variants.sku': item.variantSku }],
      }).session(session);

      let inv = await Inventory.findOne({
        organizationId: orgId,
        warehouseId: rma.warehouseId,
        variantSku: item.variantSku,
      }).session(session);

      if (!inv && product) {
        inv = new Inventory({
          organizationId: rma.organizationId,
          warehouseId: rma.warehouseId,
          productId: product._id,
          variantSku: item.variantSku,
          onHandQuantity: 0,
          reservedQuantity: 0,
          availableQuantity: 0,
          quarantinedQuantity: 0,
        });
      }

      if (item.disposition === 'RETURN_TO_STOCK') {
        // Active inventory restoration
        if (inv) {
          inv.onHandQuantity += item.returnedQuantity;
          inv.availableQuantity = Math.max(0, inv.onHandQuantity - inv.reservedQuantity);
          await inv.save({ session });
        }

        if (product) {
          const prevProdStock = product.stockQuantity;
          product.stockQuantity += item.returnedQuantity;
          await product.save({ session });

          await StockMovement.create([{
            product: product._id,
            warehouseId: rma.warehouseId,
            variantSku: item.variantSku,
            type: 'IN',
            quantity: item.returnedQuantity,
            previousQuantity: prevProdStock,
            newQuantity: product.stockQuantity,
            unitCost: item.unitPrice,
            referenceDocumentType: 'RMA',
            referenceDocumentId: rma._id,
            reason: `Customer Return RMA ${rma.rmaNumber}`,
            performedBy: req.user.id,
          }], { session });
        }

        // Ledger record
        await InventoryLedger.create([{
          organizationId: rma.organizationId,
          warehouseId: rma.warehouseId,
          variantSku: item.variantSku,
          transactionType: 'CUSTOMER_RETURN',
          quantityChange: item.returnedQuantity,
          resultingOnHand: inv ? inv.onHandQuantity : (product ? product.stockQuantity : item.returnedQuantity),
          unitCost: item.unitPrice,
          referenceDocumentType: 'RMA',
          referenceDocumentId: rma._id,
          performedBy: req.user.id,
          notes: `Restored to stock from RMA ${rma.rmaNumber}`,
        }], { session });
      } else if (item.disposition === 'QUARANTINE') {
        // Quarantined stock routing (FR-3.5)
        if (inv) {
          inv.quarantinedQuantity += item.returnedQuantity;
          await inv.save({ session });
        }

        await InventoryLedger.create([{
          organizationId: rma.organizationId,
          warehouseId: rma.warehouseId,
          variantSku: item.variantSku,
          transactionType: 'QUARANTINE_LOCK',
          quantityChange: item.returnedQuantity,
          resultingOnHand: inv ? inv.quarantinedQuantity : item.returnedQuantity,
          unitCost: item.unitPrice,
          referenceDocumentType: 'RMA',
          referenceDocumentId: rma._id,
          performedBy: req.user.id,
          notes: `Quarantined damaged returned goods from RMA ${rma.rmaNumber}`,
        }], { session });
      }
    }

    const creditNoteNumber = `CN-${Date.now().toString().slice(-6)}`;
    rma.status = 'COMPLETED';
    rma.creditNoteNumber = creditNoteNumber;
    rma.processedBy = req.user.id;
    rma.processedAt = new Date();
    await rma.save({ session });

    await session.commitTransaction();
    session.endSession();

    await logAudit({
      req,
      organizationId: rma.organizationId,
      action: 'RMA_PROCESSED',
      entityType: 'RMA',
      entityId: rma._id,
      summary: `RMA ${rma.rmaNumber} processed. Credit Note ${creditNoteNumber} issued for $${rma.creditNoteAmount.toFixed(2)}. Customer balance reduced from $${prevBalance.toFixed(2)} to $${customer.currentBalance.toFixed(2)}.`,
    });

    const populatedRma = await RMA.findById(rma._id)
      .populate('customerId')
      .populate('warehouseId')
      .populate('processedBy', 'name email');

    res.json(populatedRma);
  } catch (e) {
    await session.abortTransaction();
    session.endSession();
    next(e);
  }
});

export default router;
