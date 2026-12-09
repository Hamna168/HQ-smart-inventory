import { Router } from 'express';
import { z } from 'zod';
import mongoose from 'mongoose';
import Product from '../models/Product.js';
import Category from '../models/Category.js';
import Inventory from '../models/Inventory.js';
import Warehouse from '../models/Warehouse.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { logAudit } from '../services/auditLogger.js';
import { getDefaultOrganization } from '../services/organizationService.js';
import { requireTenantDocument, sanitizeTenantUpdate } from '../utils/tenantQuery.js';

const router = Router();

const dynamicAttributeSchema = z.object({
  key: z.string().min(1),
  value: z.string().min(1),
});

const unitConversionSchema = z.object({
  unitName: z.string().min(1),
  conversionFactor: z.number().positive(),
  barcode: z.string().optional(),
  purchasePrice: z.number().min(0).optional(),
  wholesalePrice: z.number().min(0).optional(),
});

const tieredPricingSchema = z.object({
  minQuantity: z.number().min(1),
  maxQuantity: z.number().optional().nullable(),
  unitPrice: z.number().min(0),
});

const variantSchema = z.object({
  sku: z.string().min(1),
  variantName: z.string().min(1),
  barcode: z.string().optional(),
  attributes: z.array(dynamicAttributeSchema).optional().default([]),
  baseUnit: z.string().default('Piece'),
  unitConversions: z.array(unitConversionSchema).optional().default([]),
  costPrice: z.number().min(0).default(0),
  standardWholesalePrice: z.number().min(0).default(0),
  tieredPricing: z.array(tieredPricingSchema).optional().default([]),
  reorderLevel: z.number().default(10),
  isActive: z.boolean().default(true),
});

const productSchema = z.object({
  sku: z.string().optional(),
  name: z.string().optional(),
  productName: z.string().optional(),
  category: z.string().min(1),
  brand: z.string().optional().default(''),
  description: z.string().optional().default(''),
  warehouse: z.string().optional(),
  costPrice: z.number().min(0).optional(),
  sellingPrice: z.number().min(0).optional(),
  stockQuantity: z.number().min(0).optional(),
  minStockThreshold: z.number().optional(),
  variants: z.array(variantSchema).optional(),
});

// GET /api/products - Get all products with variants (Supports NFR-2.1 pagination up to 100 entries)
router.get('/', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const filter = { organizationId: orgId };

    const page = req.query.page ? Math.max(1, parseInt(req.query.page, 10)) : null;
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || (page ? 50 : 100)));

    const total = await Product.countDocuments(filter);
    const query = Product.find(filter).sort({ createdAt: -1 });

    if (page) {
      query.skip((page - 1) * limit).limit(limit);
    } else if (req.query.limit) {
      query.limit(limit);
    }

    const products = await query;

    // Populate category if it's an ObjectId ref
    const populated = await Promise.all(products.map(async (p) => {
      const obj = p.toObject();
      if (mongoose.Types.ObjectId.isValid(p.category)) {
        const cat = await Category.findById(p.category);
        if (cat) obj.category = cat;
      } else if (typeof p.category === 'string') {
        obj.category = { name: p.category };
      }
      return obj;
    }));

    res.setHeader('X-Total-Count', total);

    if (page) {
      return res.json({
        data: populated,
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      });
    }

    res.json(populated);
  } catch (e) {
    next(e);
  }
});

// GET /api/products/categories - Get all categories
router.get('/categories', requireAuth, async (req, res, next) => {
  try {
    const categories = await Category.find().sort({ name: 1 });
    res.json(categories);
  } catch (e) {
    next(e);
  }
});

// POST /api/products/categories - Create category
router.post('/categories', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  try {
    const { name, description } = req.body;
    const category = await Category.create({ name, description });

    await logAudit({
      req,
      action: 'CATEGORY_CREATED',
      entityType: 'Category',
      entityId: category._id,
      summary: `Created product category: ${name}`,
    });

    res.status(201).json(category);
  } catch (e) {
    next(e);
  }
});

// POST /api/products - Create product (supports both SRS variants & flat models)
router.post('/', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const body = productSchema.parse(req.body);

    const productName = body.productName || body.name || 'Unnamed Product';
    const primarySku = body.sku || (body.variants && body.variants[0]?.sku) || `SKU-${Date.now().toString().slice(-6)}`;
    const costPrice = body.costPrice || (body.variants && body.variants[0]?.costPrice) || 0;
    const sellingPrice = body.sellingPrice || (body.variants && body.variants[0]?.standardWholesalePrice) || 0;
    const stockQuantity = body.stockQuantity !== undefined ? body.stockQuantity : 0;
    const minStockThreshold = body.minStockThreshold !== undefined ? body.minStockThreshold : 5;

    // Build variants array
    let variants = body.variants;
    if (!variants || variants.length === 0) {
      variants = [{
        sku: primarySku,
        variantName: productName,
        costPrice,
        standardWholesalePrice: sellingPrice,
        baseUnit: 'Piece',
        reorderLevel: minStockThreshold,
        isActive: true,
      }];
    }

    const product = await Product.create({
      organizationId: orgId,
      productName,
      name: productName,
      sku: primarySku,
      category: body.category,
      brand: body.brand || '',
      description: body.description || '',
      warehouse: body.warehouse || null,
      costPrice,
      sellingPrice,
      stockQuantity,
      minStockThreshold,
      variants,
      status: 'Active',
    });

    // If warehouse provided and initial stock > 0, verify warehouse ownership and initialize Inventory location record
    if (body.warehouse) {
      await requireTenantDocument(Warehouse, body.warehouse, orgId, 'Warehouse');
      if (stockQuantity > 0) {
        await Inventory.findOneAndUpdate(
          { organizationId: orgId, warehouseId: body.warehouse, variantSku: primarySku, batchNumber: 'DEFAULT' },
          {
            $setOnInsert: {
              organizationId: orgId,
              warehouseId: body.warehouse,
              productId: product._id,
              variantSku: primarySku,
              batchNumber: 'DEFAULT',
              onHandQuantity: stockQuantity,
              reservedQuantity: 0,
              availableQuantity: stockQuantity,
              quarantinedQuantity: 0,
            },
          },
          { upsert: true }
        );
      }
    }

    await logAudit({
      req,
      organizationId: orgId,
      action: 'PRODUCT_CREATED',
      entityType: 'Product',
      entityId: product._id,
      summary: `Created product: ${product.name} (SKU: ${product.sku}) at price $${product.sellingPrice}`,
      changes: {
        after: product.toObject(),
      },
    });

    res.status(201).json(product);
  } catch (e) {
    next(e);
  }
});

// POST /api/products/bulk-import - Bulk CSV/Spreadsheet Product & Opening Stock Import
const bulkProductRowSchema = z.object({
  sku: z.string().min(1),
  name: z.string().min(1),
  category: z.string().optional().default('General Wholesale'),
  brand: z.string().optional().default(''),
  baseUnit: z.string().optional().default('Piece'),
  costPrice: z.number().min(0).default(0),
  sellingPrice: z.number().min(0).default(0),
  openingStock: z.number().min(0).default(0),
  reorderLevel: z.number().min(0).default(10),
  barcode: z.string().optional().default(''),
});

router.post('/bulk-import', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  try {
    const schema = z.object({
      warehouseId: z.string().optional(),
      rows: z.array(bulkProductRowSchema).min(1).max(500),
    });
    const { warehouseId, rows } = schema.parse(req.body);
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;

    let targetWarehouse = null;
    if (warehouseId) {
      targetWarehouse = await requireTenantDocument(Warehouse, warehouseId, orgId, 'Warehouse');
    } else {
      targetWarehouse = await Warehouse.findOne({ organizationId: orgId, isActive: true });
    }

    let created = 0;
    let skipped = 0;
    const errors = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const normalizedSku = row.sku.trim().toUpperCase();
      try {
        const exists = await Product.findOne({
          organizationId: orgId,
          $or: [{ sku: normalizedSku }, { 'variants.sku': normalizedSku }],
        });

        if (exists) {
          skipped++;
          continue;
        }

        const product = await Product.create({
          organizationId: orgId,
          productName: row.name.trim(),
          name: row.name.trim(),
          sku: normalizedSku,
          category: row.category || 'General Wholesale',
          brand: row.brand || '',
          warehouse: targetWarehouse?._id || null,
          costPrice: row.costPrice,
          sellingPrice: row.sellingPrice,
          stockQuantity: row.openingStock,
          minStockThreshold: row.reorderLevel,
          variants: [{
            sku: normalizedSku,
            variantName: row.name.trim(),
            barcode: row.barcode || undefined,
            baseUnit: row.baseUnit || 'Piece',
            costPrice: row.costPrice,
            standardWholesalePrice: row.sellingPrice,
            reorderLevel: row.reorderLevel,
            isActive: true,
          }],
          status: 'Active',
        });

        if (targetWarehouse && row.openingStock > 0) {
          await Inventory.findOneAndUpdate(
            { organizationId: orgId, warehouseId: targetWarehouse._id, variantSku: normalizedSku, batchNumber: 'DEFAULT' },
            {
              $setOnInsert: {
                organizationId: orgId,
                warehouseId: targetWarehouse._id,
                productId: product._id,
                variantSku: normalizedSku,
                batchNumber: 'DEFAULT',
                onHandQuantity: row.openingStock,
                reservedQuantity: 0,
                availableQuantity: row.openingStock,
                quarantinedQuantity: 0,
              },
            },
            { upsert: true }
          );
        }

        created++;
      } catch (rowErr) {
        errors.push({ row: i + 1, sku: normalizedSku, message: rowErr.message });
      }
    }

    await logAudit({
      req,
      organizationId: orgId,
      action: 'PRODUCTS_BULK_IMPORTED',
      entityType: 'Product',
      summary: `Bulk imported ${created} products (${skipped} skipped, ${errors.length} failed)`,
    });

    res.status(201).json({ ok: true, created, skipped, failed: errors.length, errors });
  } catch (e) {
    next(e);
  }
});

// GET /api/products/:id - Get product by ID (Strictly tenant-scoped)
router.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const product = await requireTenantDocument(Product, req.params.id, orgId, 'Product');
    res.json(product);
  } catch (e) {
    next(e);
  }
});

// PATCH /api/products/:id - Update product (Strictly tenant-scoped with immutable organizationId)
router.patch('/:id', requireAuth, requireRole('admin', 'manager'), async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const product = await requireTenantDocument(Product, req.params.id, orgId, 'Product');

    const before = product.toObject();
    const sanitizedUpdates = sanitizeTenantUpdate(req.body);

    if (sanitizedUpdates.warehouse) {
      await requireTenantDocument(Warehouse, sanitizedUpdates.warehouse, orgId, 'Warehouse');
    }

    Object.assign(product, sanitizedUpdates);
    await product.save();

    await logAudit({
      req,
      organizationId: orgId,
      action: 'PRODUCT_UPDATED',
      entityType: 'Product',
      entityId: product._id,
      summary: `Product ${product.name} updated by ${req.user.name}`,
      changes: { before, after: product.toObject() },
    });

    res.json(product);
  } catch (e) {
    next(e);
  }
});

// DELETE /api/products/:id - Delete product (Strictly tenant-scoped)
router.delete('/:id', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const orgId = req.user.organizationId || (await getDefaultOrganization())._id;
    const product = await requireTenantDocument(Product, req.params.id, orgId, 'Product');
    await Product.deleteOne({ _id: product._id, organizationId: orgId });

    await logAudit({
      req,
      organizationId: orgId,
      action: 'PRODUCT_DELETED',
      entityType: 'Product',
      entityId: product._id,
      summary: `Product ${product.name} deleted by ${req.user.name}`,
    });

    res.json({ message: 'Product deleted successfully', id: product._id });
  } catch (e) {
    next(e);
  }
});

export default router;
