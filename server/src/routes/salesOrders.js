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

    try {
      session.startTransaction();

      const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
      const order = await SalesOrder.findOne({ _id: req.params.id, organizationId: orgId }).session(session);
      if (!order) throw new Error('Sales order not found');
      if (!['CONFIRMED', 'ALLOCATED'].includes(order.status)) {
        throw new Error(`Only CONFIRMED or ALLOCATED orders can be dispatched (current: ${order.status})`);
      }

      const customer = await Customer.findOne({
        _id: order.customerId,
        $or: [{ organizationId: orgId }, { organization: orgId }],
      }).session(session);
      if (!customer) throw new Error('Customer not found');

      // FR-1.3 & FR-5.2: Credit hold & overdue invoice lock check
      await evaluateCustomerOverdueCreditHolds(orgId, { customerId: customer._id, session });
      const currentCustomer = (await Customer.findById(customer._id).session(session)) || customer;
      if (order.paymentMethod === 'credit' && currentCustomer.isOnCreditHold) {
        throw new Error(`Dispatch blocked: Customer "${currentCustomer.companyName || currentCustomer.name}" is on credit hold (${currentCustomer.creditHoldReason || 'Account frozen'}).`);
      }

      const wasAllocated = order.status === 'ALLOCATED';
      let totalCogs = 0;

      for (const item of order.items) {
        const product = await Product.findOne({
          organizationId: orgId,
          $or: [{ sku: item.variantSku }, { 'variants.sku': item.variantSku }],
        }).session(session);

        if (!product) throw new Error(`Product SKU ${item.variantSku} not found`);

        // Resolve exact historical FIFO lot acquisition cost (FR-3.1, FR-5.4, strictly tenant-scoped)
        const fallbackCost = product.variants?.find(v => v.sku === item.variantSku)?.costPrice || product.costPrice || 0;
        const fifoResult = await calculateFifoCogs({
          organizationId: orgId,
          warehouseId: order.warehouseId,
          variantSku: item.variantSku,
          quantityToDispatch: item.quantity,
          fallbackCost,
          session,
        });

        const unitCost = fifoResult.unitCost;
        item.unitCost = unitCost;
        totalCogs += fifoResult.totalCogs;

        // Verify total warehouse stock across all batches
        const totalInvRecords = await Inventory.find({
          organizationId: orgId,
          warehouseId: order.warehouseId,
          variantSku: item.variantSku,
        }).session(session);

        const totalOnHand = totalInvRecords.reduce((s, r) => s + (r.onHandQuantity || 0), 0);
        if (totalOnHand < item.quantity) {
          throw new Error(`Insufficient stock for ${item.variantSku}. Total available in warehouse: ${totalOnHand}, Required: ${item.quantity}`);
        }

        // Deduct from each batch-specific Inventory record in FIFO order
        for (const layer of fifoResult.layers) {
          const batchNum = layer.batchNumber || 'DEFAULT';
          let batchInv = await Inventory.findOne({
            organizationId: orgId,
            warehouseId: order.warehouseId,
            variantSku: item.variantSku,
            batchNumber: batchNum,
          }).session(session);

          // If specific batch record not found, fall back to default or highest stock batch
          if (!batchInv) {
            batchInv = await Inventory.findOne({
              organizationId: orgId,
              warehouseId: order.warehouseId,
              variantSku: item.variantSku,
            }).sort({ onHandQuantity: -1 }).session(session);
          }

          if (batchInv) {
            const deductQty = Math.min(batchInv.onHandQuantity, layer.quantity);
            batchInv.onHandQuantity = Math.max(0, batchInv.onHandQuantity - deductQty);
            if (wasAllocated) {
              batchInv.reservedQuantity = Math.max(0, batchInv.reservedQuantity - deductQty);
            }
            batchInv.availableQuantity = Math.max(0, batchInv.onHandQuantity - batchInv.reservedQuantity);
            await batchInv.save({ session });
          }

          // Write immutable transaction to InventoryLedger per FIFO batch layer (strictly tenant-scoped)
          await InventoryLedger.create([{
            organizationId: orgId,
            warehouseId: order.warehouseId,
            variantSku: item.variantSku,
            batchNumber: batchNum,
            transactionType: 'SALES_SHIPMENT',
            quantityChange: -layer.quantity,
            resultingOnHand: batchInv ? batchInv.onHandQuantity : Math.max(0, totalOnHand - layer.quantity),
            unitCost: layer.unitCost,
            referenceDocumentType: 'SO',
            referenceDocumentId: order._id,
            performedBy: req.user.id,
            notes: `Dispatched order ${order.orderNumber} to ${customer.companyName || customer.name} (Batch: ${batchNum})`,
          }], { session });
        }

        // Deduct from Product flat stockQuantity
        const prevStock = product.stockQuantity;
        if (product.stockQuantity < item.quantity) {
          throw new Error(`Insufficient stock for ${product.name}. Available: ${product.stockQuantity}`);
        }
        await Product.updateOne(
          { _id: product._id, organizationId: orgId, stockQuantity: { $gte: item.quantity } },
          { $inc: { stockQuantity: -item.quantity } },
          { session }
        );

        await StockMovement.create([{
          organizationId: orgId,
          product: product._id,
          warehouseId: order.warehouseId,
          variantSku: item.variantSku,
          type: 'OUT',
          quantity: item.quantity,
          previousQuantity: prevStock,
          newQuantity: prevStock - item.quantity,
          unitCost,
          referenceDocumentType: 'SO',
          referenceDocumentId: order._id,
          reason: `Dispatched SO ${order.orderNumber}`,
          performedBy: req.user.id,
        }], { session });
      }

      // Generate Invoice document (FR-5.3)
      const invoiceNumber = `INV-${Date.now().toString().slice(-6)}`;
      const dueDate = new Date();
      dueDate.setDate(dueDate.getDate() + (customer.paymentTermsDays || 30));

      const [invoice] = await Invoice.create([{
        organizationId: order.organizationId,
        invoiceNumber,
        salesOrderId: order._id,
        customerId: customer._id,
        customerName: customer.companyName || customer.name,
        amountDue: order.grandTotal,
        amountPaid: order.paymentMethod === 'credit' ? 0 : order.grandTotal,
        status: order.paymentMethod === 'credit' ? 'UNPAID' : 'PAID',
        dueDate,
        issuedBy: req.user.id,
      }], { session });

      // Update customer balance on credit sale (FR-5.3)
      if (order.paymentMethod === 'credit') {
        customer.currentBalance = (customer.currentBalance || 0) + order.grandTotal;

        // Automated Credit Guardrail & Credit Hold Automation (FR-5.2)
        if (customer.creditLimit > 0 && customer.currentBalance > customer.creditLimit) {
          customer.isOnCreditHold = true;
          customer.creditHoldReason = `Auto-hold: Order ${order.orderNumber} pushed balance ($${customer.currentBalance.toFixed(2)}) over limit ($${customer.creditLimit}).`;
        }
        await customer.save({ session });
      }

      // Update SalesOrder with COGS and dispatch details (FR-5.4)
      order.totalCogs = totalCogs;
      order.status = 'DISPATCHED';
      order.invoiceId = invoice._id;
      order.dispatchedBy = req.user.id;
      order.dispatchedAt = new Date();
      await order.save({ session });

      // Post Double-Entry General Journal Entry for Sales Fulfillment (FR-5.3, FR-5.4)
      const salesJournalLines = [
        {
          accountCode: order.paymentMethod === 'credit' ? '1200' : '1010', // Accounts Receivable or Cash on Hand
          debit: order.grandTotal,
          credit: 0,
          memo: `Sales order ${order.orderNumber} dispatched to ${customer.companyName || customer.name}`,
        },
        {
          accountCode: '4010', // Sales Revenue
          debit: 0,
          credit: order.grandTotal,
          memo: `Revenue from sales order ${order.orderNumber}`,
        },
      ];

      if (totalCogs > 0) {
        salesJournalLines.push(
          {
            accountCode: '5010', // Cost of Goods Sold (Expense)
            debit: totalCogs,
            credit: 0,
            memo: `COGS recognized for sales order ${order.orderNumber}`,
          },
          {
            accountCode: '1300', // Inventory Asset (reduction)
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
        createdBy: req.user.id,
        session,
      });

      await session.commitTransaction();
      session.endSession();

      await logAudit({
        req,
        organizationId: order.organizationId,
        action: 'SO_DISPATCHED',
        entityType: 'SalesOrder',
        entityId: order._id,
        summary: `Sales Order ${order.orderNumber} dispatched. Invoice ${invoiceNumber} issued ($${order.grandTotal.toFixed(2)}, COGS: $${totalCogs.toFixed(2)})`,
      });

      const populatedOrder = await SalesOrder.findById(order._id)
        .populate('customerId')
        .populate('warehouseId')
        .populate('invoiceId');

      return res.json({ order: populatedOrder, invoice });
    } catch (e) {
      await session.abortTransaction();
      session.endSession();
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
