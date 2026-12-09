import { Router } from 'express';
import { z } from 'zod';
import mongoose from 'mongoose';
import Product from '../models/Product.js';
import StockMovement from '../models/StockMovement.js';
import Sale from '../models/Sale.js';
import Customer from '../models/Customer.js';
import { requireAuth } from '../middleware/auth.js';
import { logAudit } from '../services/auditLogger.js';
import { getDefaultOrganization } from '../services/organizationService.js';

const router = Router();

const saleSchema = z.object({
  items: z.array(z.object({
    productId: z.string().min(1),
    quantity: z.number().int().positive(),
  })).min(1),
  taxRate: z.number().min(0).default(0),
  paymentMethod: z.enum(['cash', 'card', 'transfer', 'credit']).default('cash'),
  customerId: z.string().optional().or(z.literal('')),
  customerName: z.string().optional(),
});

// POST /api/sales - Process Sales Checkout with Write Conflict Retry
router.post('/', requireAuth, async (req, res, next) => {
  const maxRetries = 3;
  let attempt = 0;

  while (attempt < maxRetries) {
    attempt++;
    const session = await mongoose.startSession();
    
    try {
      session.startTransaction();

      const { items, taxRate, paymentMethod, customerId, customerName } = saleSchema.parse(req.body);

      let subtotal = 0;
      const saleItems = [];
      const stockMovementLogs = [];

      // Read all products first
      for (const item of items) {
        const product = await Product.findById(item.productId).session(session);

        if (!product) {
          throw new Error(`Product not found (ID: ${item.productId})`);
        }

        if (product.stockQuantity < item.quantity) {
          throw new Error(`Insufficient stock for ${product.name}. Available: ${product.stockQuantity}`);
        }

        const itemTotal = product.sellingPrice * item.quantity;
        subtotal += itemTotal;

        saleItems.push({
          product: product._id,
          sku: product.sku,
          name: product.name,
          unitPrice: product.sellingPrice,
          quantity: item.quantity,
          total: itemTotal,
        });

        // Update product stock inside session
        const previousQty = product.stockQuantity;
        const newQty = previousQty - item.quantity;

        await Product.updateOne(
          { _id: product._id, stockQuantity: { $gte: item.quantity } },
          { $inc: { stockQuantity: -item.quantity } },
          { session }
        );

        stockMovementLogs.push({
          product: product._id,
          type: 'OUT',
          quantity: item.quantity,
          previousQuantity: previousQty,
          newQuantity: newQty,
          reason: 'POS Customer Sale',
          performedBy: req.user.id,
        });
      }

      // Calculate totals
      const tax = subtotal * (taxRate / 100);
      const grandTotal = subtotal + tax;
      const invoiceNumber = `INV-${Date.now().toString().slice(-6)}`;

      // B2B Customer & Credit validation (FR-5.1, FR-5.2)
      let resolvedCustomer = null;
      let effectiveCustomerName = customerName || 'Walk-in Customer';

      if (customerId) {
        resolvedCustomer = await Customer.findById(customerId).session(session);
        if (!resolvedCustomer) {
          throw new Error(`Customer with ID ${customerId} not found`);
        }

        effectiveCustomerName = resolvedCustomer.companyName
          ? `${resolvedCustomer.name} (${resolvedCustomer.companyName})`
          : resolvedCustomer.name;

        if (paymentMethod === 'credit') {
          if (resolvedCustomer.isOnCreditHold) {
            throw new Error(`Credit denied: Customer "${resolvedCustomer.name}" is on credit hold (${resolvedCustomer.creditHoldReason || 'Account frozen'}).`);
          }

          const projectedBalance = (resolvedCustomer.currentBalance || 0) + grandTotal;
          if (projectedBalance > (resolvedCustomer.creditLimit || 0)) {
            const exceededBy = (projectedBalance - resolvedCustomer.creditLimit).toFixed(2);
            throw new Error(`Credit limit exceeded! Customer credit limit: $${resolvedCustomer.creditLimit}, current balance: $${resolvedCustomer.currentBalance}. Order of $${grandTotal.toFixed(2)} exceeds limit by $${exceededBy}.`);
          }

          resolvedCustomer.currentBalance = projectedBalance;
          await resolvedCustomer.save({ session });
        }
      } else if (paymentMethod === 'credit') {
        throw new Error('Credit payment requires selecting a registered B2B customer.');
      }

      // Bulk create stock movement audit entries
      await StockMovement.insertMany(stockMovementLogs, { session });

      const orgId = req.user.organizationId || (await getDefaultOrganization())._id;

      // Create Sale Record
      const createdSales = await Sale.create([{
        invoiceNumber,
        items: saleItems,
        subtotal,
        tax,
        grandTotal,
        paymentMethod,
        customer: resolvedCustomer ? resolvedCustomer._id : null,
        customerName: effectiveCustomerName,
        organization: orgId,
        soldBy: req.user.id,
      }], { session });

      await session.commitTransaction();
      session.endSession();

      const populatedSale = await Sale.findById(createdSales[0]._id)
        .populate('soldBy', 'name email')
        .populate('customer', 'name companyName creditLimit currentBalance isOnCreditHold');

      // Audit Log the sale and credit usage (FR-1.3)
      await logAudit({
        req,
        organizationId: orgId,
        action: 'SALE_CHECKOUT',
        entityType: 'Sale',
        entityId: populatedSale._id,
        summary: `Sale ${invoiceNumber} completed for $${grandTotal.toFixed(2)} (${paymentMethod.toUpperCase()}) by ${req.user.name}`,
        metadata: {
          invoiceNumber,
          grandTotal,
          paymentMethod,
          customerId: resolvedCustomer ? resolvedCustomer._id : null,
          itemCount: saleItems.length,
        },
      });

      if (resolvedCustomer && paymentMethod === 'credit') {
        await logAudit({
          req,
          organizationId: orgId,
          action: 'CUSTOMER_CREDIT_UTILIZATION',
          entityType: 'Customer',
          entityId: resolvedCustomer._id,
          summary: `B2B Credit utilized: $${grandTotal.toFixed(2)} billed to ${resolvedCustomer.name}. New balance: $${resolvedCustomer.currentBalance.toFixed(2)} / limit $${resolvedCustomer.creditLimit}`,
          changes: {
            delta: grandTotal,
            newBalance: resolvedCustomer.currentBalance,
          },
        });
      }

      return res.status(201).json(populatedSale);

    } catch (e) {
      await session.abortTransaction();
      session.endSession();

      // If it's a MongoDB write conflict, retry
      const isWriteConflict = e.message && e.message.includes('Write conflict');
      if (isWriteConflict && attempt < maxRetries) {
        await new Promise(resolve => setTimeout(resolve, 50 * attempt));
        continue;
      }

      return next(e);
    }
  }
});

// GET /api/sales - List all Sales History
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const filter = req.user.organizationId ? { organization: req.user.organizationId } : {};
    const sales = await Sale.find(filter)
      .populate('soldBy', 'name email')
      .populate('customer', 'name companyName email creditLimit')
      .sort({ createdAt: -1 })
      .limit(100);
    res.json(sales);
  } catch (e) { next(e); }
});

export default router;