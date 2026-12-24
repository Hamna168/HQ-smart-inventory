import { Router } from 'express';
import { z } from 'zod';
import mongoose from 'mongoose';
import SalesOrder from '../models/SalesOrder.js';
import Customer from '../models/Customer.js';
import Product from '../models/Product.js';
import Inventory from '../models/Inventory.js';
import InventoryLedger from '../models/InventoryLedger.js';
import Invoice from '../models/Invoice.js';
import StockMovement from '../models/StockMovement.js';
import Warehouse from '../models/Warehouse.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { logAudit } from '../services/auditLogger.js';
import { getDefaultOrganization } from '../services/organizationService.js';
import { postJournalEntry } from '../services/accountingService.js';
import { requireTenantDocument, findTenantDocument } from '../utils/tenantQuery.js';
import { calculateFifoCogs } from '../services/cogsService.js';
import { evaluateCustomerOverdueCreditHolds } from '../services/creditHoldService.js';

const router = Router();

const soItemSchema = z.object({
  variantSku: z.string().min(1, 'SKU is required'),
  productName: z.string().min(1, 'Product name is required'),
  quantity: z.number().int().positive('Quantity must be at least 1'),
  unitPrice: z.number().min(0, 'Unit price cannot be negative'),
});

const createSoSchema = z.object({
  customerId: z.string().min(1, 'Customer is required'),
  warehouseId: z.string().min(1, 'Warehouse is required'),
  items: z.array(soItemSchema).min(1, 'At least one item is required'),
  taxRate: z.number().min(0).default(0),
  paymentMethod: z.enum(['cash', 'card', 'transfer', 'credit']).default('credit'),
  notes: z.string().optional().default(''),
});

// Helper function to resolve Tiered Volume Pricing (FR-2.3)
function computeTieredPrice(product, sku, orderQty, requestedPrice) {
  if (!product || !product.variants) return requestedPrice;
  const variant = product.variants.find(v => v.sku === sku);
  if (!variant || !variant.tieredPricing || variant.tieredPricing.length === 0) {
    return requestedPrice || (variant ? variant.standardWholesalePrice : requestedPrice);
  }

  // Look for matching volume tier
  for (const tier of variant.tieredPricing) {
    const min = tier.minQuantity || 0;
    const max = tier.maxQuantity || Infinity;
    if (orderQty >= min && orderQty <= max) {
      return tier.unitPrice;
    }
  }

  return requestedPrice || variant.standardWholesalePrice;
}

// GET /api/sales-orders - List B2B sales orders (Supports NFR-2.1 pagination up to 100 entries)
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const filter = { organizationId: orgId };

    if (req.query.status) {
      filter.status = req.query.status.toUpperCase();
    }
    if (req.query.customerId) {
      filter.customerId = req.query.customerId;
    }

    const page = req.query.page ? Math.max(1, parseInt(req.query.page, 10)) : null;
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || (page ? 50 : 100)));

    const total = await SalesOrder.countDocuments(filter);
    const query = SalesOrder.find(filter)
      .populate('customerId', 'companyName name creditLimit currentBalance isOnCreditHold paymentTermsDays')
      .populate('warehouseId', 'name code warehouseCode')
      .populate('createdBy', 'name email')
      .populate('dispatchedBy', 'name email')
      .populate('invoiceId')
      .sort({ createdAt: -1 });

    if (page) {
      query.skip((page - 1) * limit).limit(limit);
    } else {
      query.limit(limit);
    }

    const orders = await query;
    res.setHeader('X-Total-Count', total);

    if (page) {
      return res.json({
        data: orders,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      });
    }

    res.json(orders);
  } catch (e) {
    next(e);
  }
});

// GET /api/sales-orders/:id - Get single SO (Strictly tenant-scoped)
router.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const order = await SalesOrder.findOne({ _id: req.params.id, organizationId: orgId })
      .populate('customerId')
      .populate('warehouseId')
      .populate('createdBy', 'name email')
      .populate('dispatchedBy', 'name email')
      .populate('invoiceId');
    if (!order) return res.status(404).json({ message: 'Sales Order not found' });
    res.json(order);
  } catch (e) {
    next(e);
  }
});

// POST /api/sales-orders - Create B2B Sales Order (Strictly tenant-bounded)
router.post('/', requireAuth, requireRole('admin', 'manager', 'sales'), async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const body = createSoSchema.parse(req.body);

    // Strict tenant verification for customer and warehouse
    const customer = await Customer.findOne({
      _id: body.customerId,
      $or: [{ organizationId: orgId }, { organization: orgId }],
    });
    if (!customer) return res.status(404).json({ message: 'Customer not found or unauthorized for this organization' });
    if (!customer.isActive) return res.status(400).json({ message: 'Customer account is deactivated' });

    // Evaluate overdue invoices and credit terms (SRS FR-1.3 & FR-5.1)
    await evaluateCustomerOverdueCreditHolds(orgId, { customerId: customer._id });
    const refreshedCustomer = (await Customer.findById(customer._id)) || customer;

    await requireTenantDocument(Warehouse, body.warehouseId, orgId, 'Warehouse');

    // FR-5.1 & FR-5.2: Credit Hold check
    if (body.paymentMethod === 'credit' && refreshedCustomer.isOnCreditHold) {
      return res.status(403).json({
        message: `Credit denied: Customer is on credit hold (${refreshedCustomer.creditHoldReason || 'Account frozen'}). Clear hold before creating order.`,
      });
    }

    // Verify stock availability & apply tiered volume pricing (FR-2.3, FR-5.1)
    const items = [];
    let subtotal = 0;

    for (const item of body.items) {
      const product = await Product.findOne({
        organizationId: orgId,
        $or: [{ sku: item.variantSku }, { 'variants.sku': item.variantSku }],
      });

      if (!product) {
        return res.status(404).json({ message: `Product with SKU "${item.variantSku}" not found in catalog for this organization.` });
      }

      // Check warehouse stock availability (FR-3.2, FR-5.2)
      const inv = await Inventory.findOne({
        organizationId: orgId,
        warehouseId: body.warehouseId,
        variantSku: item.variantSku,
      });

      const available = inv ? Math.max(0, (inv.onHandQuantity || 0) - (inv.reservedQuantity || 0)) : 0;
      if (available < item.quantity) {
        return res.status(400).json({
          message: `Insufficient stock in selected warehouse for "${item.productName || item.variantSku}". Available: ${available}, Requested: ${item.quantity}. Please adjust quantity or receive more stock first.`,
        });
      }

      // Compute tiered volume price if applicable
      const unitPrice = computeTieredPrice(product, item.variantSku, item.quantity, item.unitPrice);
      const lineTotal = item.quantity * unitPrice;
      subtotal += lineTotal;

      items.push({
        productId: product._id,
        variantSku: item.variantSku,
        productName: item.productName || product.name || product.productName,
        quantity: item.quantity,
        unitPrice,
        unitCost: product.costPrice || 0,
        lineTotal,
      });
    }

    const taxAmount = subtotal * (body.taxRate / 100);
    const grandTotal = subtotal + taxAmount;

    // FR-5.1: Real-time Customer Credit Facility & Limit Check
    if (body.paymentMethod === 'credit') {
      const creditCheck = customer.canAuthorizeCredit(grandTotal);
      if (!creditCheck.allowed) {
        return res.status(400).json({
          message: `Credit Authorization Denied: ${creditCheck.reason}`,
        });
      }
    }

    const orderNumber = `SO-${Date.now().toString().slice(-6)}`;
    const order = await SalesOrder.create({
      organizationId: orgId,
      orderNumber,
      customerId: body.customerId,
      warehouseId: body.warehouseId,
      items,
      subtotal,
      taxRate: body.taxRate,
      taxAmount,
      grandTotal,
      paymentMethod: body.paymentMethod,
      notes: body.notes,
      status: 'DRAFT',
      createdBy: req.user.id,
    });

    await logAudit({
      req,
      organizationId: orgId,
      action: 'SO_CREATED',
      entityType: 'SalesOrder',
      entityId: order._id,
      summary: `B2B Sales Order ${orderNumber} created for ${customer.companyName || customer.name} ($${grandTotal.toFixed(2)}) by ${req.user.name}`,
    });

    const populated = await SalesOrder.findOne({ _id: order._id, organizationId: orgId })
      .populate('customerId', 'companyName name creditLimit currentBalance isOnCreditHold')
      .populate('warehouseId', 'name code')
      .populate('createdBy', 'name');

    res.status(201).json(populated);
  } catch (e) {
    next(e);
  }
});

// PATCH /api/sales-orders/:id/confirm - Confirm order (with stock & credit re-validation, strictly tenant-scoped)
router.patch('/:id/confirm', requireAuth, requireRole('admin', 'manager', 'sales'), async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const order = await SalesOrder.findOne({ _id: req.params.id, organizationId: orgId });
    if (!order) return res.status(404).json({ message: 'Order not found' });
    if (order.status !== 'DRAFT') {
      return res.status(400).json({ message: `Cannot confirm order in status ${order.status}` });
    }

    // Re-verify customer credit standing & overdue invoice terms prior to confirmation (FR-1.3, FR-5.1)
    if (order.paymentMethod === 'credit') {
      await evaluateCustomerOverdueCreditHolds(orgId, { customerId: order.customerId });
      const customer = await Customer.findOne({
        _id: order.customerId,
        $or: [{ organizationId: orgId }, { organization: orgId }],
      });
      if (!customer) return res.status(404).json({ message: 'Customer not found' });
      if (customer.isOnCreditHold) {
        return res.status(403).json({
          message: `Confirmation Denied: Customer is on credit hold (${customer.creditHoldReason || 'Account frozen'}).`,
        });
      }
      const creditCheck = customer.canAuthorizeCredit(order.grandTotal);
      if (!creditCheck.allowed) {
        return res.status(400).json({
          message: `Confirmation Denied: ${creditCheck.reason}`,
        });
      }
    }

    // Re-verify stock availability before confirming (FR-3.2, FR-5.2)
    for (const item of order.items) {
      const inv = await Inventory.findOne({
        organizationId: orgId,
        warehouseId: order.warehouseId,
        variantSku: item.variantSku,
      });
      const available = inv ? Math.max(0, (inv.onHandQuantity || 0) - (inv.reservedQuantity || 0)) : 0;
      if (available < item.quantity) {
        return res.status(400).json({
          message: `Cannot confirm order: Insufficient stock for SKU "${item.variantSku}". Available: ${available}, Required: ${item.quantity}.`,
        });
      }
    }

    order.status = 'CONFIRMED';
    await order.save();

    await logAudit({
      req,
      organizationId: order.organizationId,
      action: 'SO_CONFIRMED',
      entityType: 'SalesOrder',
      entityId: order._id,
      summary: `Sales Order ${order.orderNumber} confirmed by ${req.user.name}`,
    });

    res.json(order);
  } catch (e) {
    next(e);
  }
});

// PATCH /api/sales-orders/:id/allocate - Reserve stock for order (Strictly tenant-scoped)
router.patch('/:id/allocate', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  const session = await mongoose.startSession();
  try {
    session.startTransaction();

    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const order = await SalesOrder.findOne({ _id: req.params.id, organizationId: orgId }).session(session);
    if (!order) throw new Error('Sales order not found');
    if (order.status !== 'CONFIRMED') {
      throw new Error(`Only CONFIRMED orders can be allocated (current: ${order.status})`);
    }

    // Check availability and reserve in Inventory (FR-3.2, strictly tenant-scoped)
    for (const item of order.items) {
      let inv = await Inventory.findOne({
        organizationId: orgId,
        warehouseId: order.warehouseId,
        variantSku: item.variantSku,
      }).session(session);

      if (!inv || (inv.onHandQuantity - inv.reservedQuantity) < item.quantity) {
        const available = inv ? (inv.onHandQuantity - inv.reservedQuantity) : 0;
        throw new Error(`Insufficient available stock for ${item.variantSku}. Available: ${available}, Required: ${item.quantity}`);
      }

      inv.reservedQuantity += item.quantity;
      inv.availableQuantity = Math.max(0, inv.onHandQuantity - inv.reservedQuantity);
      await inv.save({ session });
    }

    order.status = 'ALLOCATED';
    await order.save({ session });

    await session.commitTransaction();
    session.endSession();

    await logAudit({
      req,
      organizationId: order.organizationId,
      action: 'SO_ALLOCATED',
      entityType: 'SalesOrder',
      entityId: order._id,
      summary: `Stock reserved and order ${order.orderNumber} allocated by ${req.user.name}`,
    });

    res.json(order);
  } catch (e) {
    await session.abortTransaction();
    session.endSession();
    next(e);
  }
});

// PATCH /api/sales-orders/:id/dispatch - Atomic Dispatch Execution (Strictly tenant-bounded)
router.patch('/:id/dispatch', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  const maxRetries = 3;
  let attempt = 0;

  while (attempt < maxRetries) {
    attempt++;
    const session = await mongoose.startSession();
    let committed = false;

    try {
      session.startTransaction();

      const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
      const performedBy = req.user.id || req.user._id;
      const order = await SalesOrder.findOne({ _id: req.params.id, organizationId: orgId }).session(session);
      if (!order) {
        const err = new Error('Sales order not found');
        err.status = 404;
        throw err;
      }
      if (!['CONFIRMED', 'ALLOCATED'].includes(order.status)) {
        const err = new Error(`Only CONFIRMED or ALLOCATED orders can be dispatched (current: ${order.status})`);
        err.status = 400;
        throw err;
      }

      const customer = await Customer.findOne({
        _id: order.customerId,
        $or: [{ organizationId: orgId }, { organization: orgId }],
      }).session(session);
      if (!customer) {
        const err = new Error('Customer not found');
        err.status = 404;
        throw err;
      }

      // Credit hold & overdue invoice lock check
      await evaluateCustomerOverdueCreditHolds(orgId, { customerId: customer._id, session });
      const currentCustomer = (await Customer.findById(customer._id).session(session)) || customer;
      if (order.paymentMethod === 'credit' && currentCustomer.isOnCreditHold) {
        const err = new Error(`Dispatch blocked: Customer "${currentCustomer.companyName || currentCustomer.name}" is on credit hold (${currentCustomer.creditHoldReason || 'Account frozen'}).`);
        err.status = 403;
        throw err;
      }

      const wasAllocated = order.status === 'ALLOCATED';
      let totalCogs = 0;

      for (const item of order.items) {
        const normalizedSku = String(item.variantSku || '').trim().toUpperCase();
        const itemQty = Number(item.quantity) || 0;
        if (itemQty <= 0) {
          const err = new Error(`Invalid dispatch quantity for SKU ${normalizedSku}`);
          err.status = 400;
          throw err;
        }

        const product = await Product.findOne({
          organizationId: orgId,
          $or: [{ sku: normalizedSku }, { 'variants.sku': normalizedSku }],
        }).session(session);

        if (!product) {
          const err = new Error(`Product SKU ${normalizedSku} not found`);
          err.status = 404;
          throw err;
        }

        // Verify total warehouse stock across all batches
        const totalInvRecords = await Inventory.find({
          organizationId: orgId,
          warehouseId: order.warehouseId,
          variantSku: normalizedSku,
        }).session(session);

        const totalOnHand = totalInvRecords.reduce((s, r) => s + (Number(r.onHandQuantity) || 0), 0);
        if (totalOnHand < itemQty) {
          const err = new Error(`Insufficient stock for ${normalizedSku}. Available in warehouse: ${totalOnHand}, Required: ${itemQty}`);
          err.status = 400;
          throw err;
        }

        // Safe fallback cost: variant costPrice -> product costPrice -> item.unitCost -> 0
        const variantObj = product.variants?.find(v => String(v.sku || '').toUpperCase() === normalizedSku);
        const rawFallback = Number(variantObj?.costPrice ?? product.costPrice ?? item.unitCost ?? 0);
        const fallbackCost = Number.isFinite(rawFallback) && rawFallback >= 0 ? rawFallback : 0;

        // Resolve exact historical FIFO lot acquisition cost (strictly tenant-scoped)
        const fifoResult = await calculateFifoCogs({
          organizationId: orgId,
          warehouseId: order.warehouseId,
          variantSku: normalizedSku,
          quantityToDispatch: itemQty,
          fallbackCost,
          session,
        });

        const unitCost = Number.isFinite(Number(fifoResult.unitCost)) ? Number(fifoResult.unitCost) : fallbackCost;
        item.unitCost = unitCost;
        totalCogs += Number.isFinite(Number(fifoResult.totalCogs)) ? Number(fifoResult.totalCogs) : unitCost * itemQty;

        // Deduct from each batch-specific Inventory record in FIFO order (auto-handles unallocated orders)
        const layers = Array.isArray(fifoResult.layers) && fifoResult.layers.length > 0
          ? fifoResult.layers
          : [{ batchNumber: 'DEFAULT', quantity: itemQty, unitCost }];

        for (const layer of layers) {
          const batchNum = layer.batchNumber ? String(layer.batchNumber).trim().toUpperCase() : 'DEFAULT';
          const layerQty = Number(layer.quantity) || 0;
          const layerCost = Number.isFinite(Number(layer.unitCost)) ? Number(layer.unitCost) : fallbackCost;
          if (layerQty <= 0) continue;

          let batchInv = await Inventory.findOne({
            organizationId: orgId,
            warehouseId: order.warehouseId,
            variantSku: normalizedSku,
            batchNumber: batchNum,
          }).session(session);

          if (!batchInv || (batchInv.onHandQuantity || 0) < layerQty) {
            const altInv = await Inventory.findOne({
              organizationId: orgId,
              warehouseId: order.warehouseId,
              variantSku: normalizedSku,
              onHandQuantity: { $gt: 0 },
            }).sort({ onHandQuantity: -1 }).session(session);
            if (altInv) batchInv = altInv;
          }

          let resultingOnHand = Math.max(0, totalOnHand - layerQty);
          if (batchInv) {
            const deductQty = Math.min(Number(batchInv.onHandQuantity) || 0, layerQty);
            batchInv.onHandQuantity = Math.max(0, (Number(batchInv.onHandQuantity) || 0) - deductQty);
            if (wasAllocated && (batchInv.reservedQuantity || 0) > 0) {
              batchInv.reservedQuantity = Math.max(0, (Number(batchInv.reservedQuantity) || 0) - deductQty);
            }
            batchInv.availableQuantity = Math.max(0, batchInv.onHandQuantity - (Number(batchInv.reservedQuantity) || 0));
            await batchInv.save({ session });
            resultingOnHand = batchInv.onHandQuantity;
          }

          // Write immutable transaction to InventoryLedger per FIFO batch layer
          await InventoryLedger.create([{
            organizationId: orgId,
            warehouseId: order.warehouseId,
            variantSku: normalizedSku,
            batchNumber: batchInv?.batchNumber || batchNum,
            transactionType: 'SALES_SHIPMENT',
            quantityChange: -layerQty,
            resultingOnHand,
            unitCost: layerCost,
            referenceDocumentType: 'SO',
            referenceDocumentId: order._id,
            performedBy,
            notes: `Dispatched order ${order.orderNumber} to ${customer.companyName || customer.name} (Batch: ${batchInv?.batchNumber || batchNum})`,
          }], { session });
        }

        // Keep Product flat stockQuantity in sync without blocking valid warehouse inventory dispatches
        const prevStock = Number(product.stockQuantity) || 0;
        const nextStock = Math.max(0, prevStock >= itemQty ? prevStock - itemQty : totalOnHand - itemQty);
        await Product.updateOne(
          { _id: product._id, organizationId: orgId },
          { $set: { stockQuantity: nextStock } },
          { session }
        );

        await StockMovement.create([{
          organizationId: orgId,
          product: product._id,
          warehouseId: order.warehouseId,
          variantSku: normalizedSku,
          type: 'OUT',
          quantity: itemQty,
          previousQuantity: prevStock,
          newQuantity: nextStock,
          unitCost,
          referenceDocumentType: 'SO',
          referenceDocumentId: order._id,
          reason: `Dispatched SO ${order.orderNumber}`,
          performedBy,
        }], { session });
      }

      // Generate Invoice document with collision-resistant number
      const invoiceNumber = `INV-${Date.now().toString().slice(-6)}-${Math.floor(Math.random() * 90 + 10)}`;
      const dueDate = new Date();
      dueDate.setDate(dueDate.getDate() + (customer.paymentTermsDays || 30));

      const grandTotal = Number(order.grandTotal) || 0;
      const [invoice] = await Invoice.create([{
        organizationId: order.organizationId,
        invoiceNumber,
        salesOrderId: order._id,
        customerId: customer._id,
        customerName: customer.companyName || customer.name,
        amountDue: grandTotal,
        amountPaid: order.paymentMethod === 'credit' ? 0 : grandTotal,
        status: order.paymentMethod === 'credit' ? 'UNPAID' : 'PAID',
        dueDate,
        issuedBy: performedBy,
      }], { session });

      // Update customer balance on credit sale
      if (order.paymentMethod === 'credit') {
        customer.currentBalance = (Number(customer.currentBalance) || 0) + grandTotal;

        if (customer.creditLimit > 0 && customer.currentBalance > customer.creditLimit) {
          customer.isOnCreditHold = true;
          customer.creditHoldReason = `Auto-hold: Order ${order.orderNumber} pushed balance (Rs. ${customer.currentBalance.toFixed(2)}) over limit (Rs. ${customer.creditLimit}).`;
        }
        await customer.save({ session });
      }

      // Update SalesOrder with COGS and dispatch details
      order.totalCogs = Math.round(totalCogs * 100) / 100;
      order.status = 'DISPATCHED';
      order.invoiceId = invoice._id;
      order.dispatchedBy = performedBy;
      order.dispatchedAt = new Date();
      await order.save({ session });

      // Post Double-Entry General Journal Entry for Sales Fulfillment (only if monetary value > 0)
      if (grandTotal > 0 || totalCogs > 0) {
        const salesJournalLines = [];
        if (grandTotal > 0) {
          salesJournalLines.push(
            {
              accountCode: order.paymentMethod === 'credit' ? '1200' : '1010',
              debit: grandTotal,
              credit: 0,
              memo: `Sales order ${order.orderNumber} dispatched to ${customer.companyName || customer.name}`,
            },
            {
              accountCode: '4010',
              debit: 0,
              credit: grandTotal,
              memo: `Revenue from sales order ${order.orderNumber}`,
            }
          );
        }

        if (totalCogs > 0) {
          salesJournalLines.push(
            {
              accountCode: '5010',
              debit: totalCogs,
              credit: 0,
              memo: `COGS recognized for sales order ${order.orderNumber}`,
            },
            {
              accountCode: '1300',
              debit: 0,
              credit: totalCogs,
              memo: `Inventory stock reduction for sales order ${order.orderNumber}`,
            }
          );
        }

        await postJournalEntry({
          organizationId: order.organizationId,
          referenceType: 'SALES_ORDER',
          referenceId: order._id,
          referenceNumber: order.orderNumber,
          description: `B2B Sales Order ${order.orderNumber} dispatch & invoice ${invoiceNumber} issued to ${customer.companyName || customer.name}`,
          lines: salesJournalLines,
          createdBy: performedBy,
          session,
        });
      }

      await session.commitTransaction();
      committed = true;
      await session.endSession();

      await logAudit({
        req,
        organizationId: order.organizationId,
        action: 'SO_DISPATCHED',
        entityType: 'SalesOrder',
        entityId: order._id,
        summary: `Sales Order ${order.orderNumber} dispatched. Invoice ${invoiceNumber} issued (Rs. ${grandTotal.toFixed(2)}, COGS: Rs. ${order.totalCogs.toFixed(2)})`,
      });

      const populatedOrder = await SalesOrder.findById(order._id)
        .populate('customerId')
        .populate('warehouseId')
        .populate('invoiceId');

      return res.json({ order: populatedOrder, invoice });
    } catch (e) {
      console.error('[Dispatch Error]', e);
      if (!committed) {
        await session.abortTransaction().catch(() => {});
        await session.endSession().catch(() => {});
      }
      if (e.message?.includes('Write conflict') && attempt < maxRetries) {
        await new Promise(r => setTimeout(r, 50 * attempt));
        continue;
      }
      return next(e);
    }
  }
});

// GET /api/sales-orders/invoices/all - List Invoices
router.get('/invoices/all', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const invoices = await Invoice.find({ organizationId: orgId })
      .populate('customerId', 'companyName name email phone')
      .populate('salesOrderId', 'orderNumber paymentMethod')
      .populate('issuedBy', 'name email')
      .sort({ createdAt: -1 })
      .limit(100);
    res.json(invoices);
  } catch (e) {
    next(e);
  }
});

export default router;
