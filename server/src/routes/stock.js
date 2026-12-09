import { Router } from 'express';
import { z } from 'zod';
import mongoose from 'mongoose';
import Product from '../models/Product.js';
import StockMovement from '../models/StockMovement.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { logAudit } from '../services/auditLogger.js';
import { requireTenantDocument } from '../utils/tenantQuery.js';

const router = Router();

const adjustSchema = z.object({
  productId: z.string().min(1),
  type: z.enum(['IN', 'OUT', 'ADJUSTMENT']),
  quantity: z.number().int(),
  reason: z.string().optional(),
});

// POST /api/stock/adjust - Perform Stock Movement (Strictly tenant-bounded)
router.post('/adjust', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const { productId, type, quantity, reason } = adjustSchema.parse(req.body);
    const orgId = req.user.organizationId;
    const product = await requireTenantDocument(Product, productId, orgId, 'Product', { session });

    const previousQuantity = product.stockQuantity;
    let newQuantity = previousQuantity;

    if (type === 'IN') {
      if (quantity <= 0) throw new Error('Quantity for IN must be greater than 0');
      newQuantity += quantity;
    } else if (type === 'OUT') {
      if (quantity <= 0) throw new Error('Quantity for OUT must be greater than 0');
      if (previousQuantity < quantity) throw new Error('Insufficient stock for OUT movement');
      newQuantity -= quantity;
    } else if (type === 'ADJUSTMENT') {
      if (quantity < 0) throw new Error('Adjusted total quantity cannot be negative');
      newQuantity = quantity;
    }

    product.stockQuantity = newQuantity;
    await product.save({ session });

    const movement = await StockMovement.create([{
      organizationId: orgId,
      product: productId,
      type,
      quantity: type === 'ADJUSTMENT' ? Math.abs(newQuantity - previousQuantity) : quantity,
      previousQuantity,
      newQuantity,
      reason: reason || `${type} Adjustment`,
      performedBy: req.user.id,
    }], { session });

    const populatedMovement = await StockMovement.findOne({ _id: movement[0]._id, organizationId: orgId })
      .populate('product', 'name sku')
      .populate('performedBy', 'name email')
      .session(session);

    await session.commitTransaction();
    session.endSession();

    await logAudit({
      req,
      organizationId: orgId,
      action: 'STOCK_ADJUSTMENT',
      entityType: 'Product',
      entityId: productId,
      summary: `Stock ${type} for ${product.name}: ${previousQuantity} -> ${newQuantity} (Reason: ${reason || `${type} Adjustment`})`,
      changes: {
        before: { stockQuantity: previousQuantity },
        after: { stockQuantity: newQuantity },
        type,
        reason: reason || `${type} Adjustment`,
      },
    });

    const populatedProduct = await Product.findOne({ _id: productId, organizationId: orgId }).populate('category', 'name');
    res.status(200).json({ product: populatedProduct, movement: populatedMovement });
  } catch (e) {
    await session.abortTransaction();
    session.endSession();
    next(e);
  }
});

// GET /api/stock/movements - Get audit log of stock movements (Strictly tenant-scoped)
router.get('/movements', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId;
    const movements = await StockMovement.find({ organizationId: orgId })
      .populate('product', 'name sku')
      .populate('performedBy', 'name email')
      .sort({ createdAt: -1 })
      .limit(50);
    res.json(movements);
  } catch (e) { next(e); }
});

export default router;