import mongoose from 'mongoose';

const DynamicAttributeSchema = new mongoose.Schema({
  key: { type: String, required: true },
  value: { type: String, required: true },
}, { _id: false });

const UnitConversionSchema = new mongoose.Schema({
  unitName: { type: String, required: true },
  conversionFactor: { type: Number, required: true }, // Units per packaging unit
  barcode: { type: String, index: true },
  purchasePrice: { type: Number },
  wholesalePrice: { type: Number },
}, { _id: false });

const TieredPricingSchema = new mongoose.Schema({
  minQuantity: { type: Number, required: true },
  maxQuantity: { type: Number },
  unitPrice: { type: Number, required: true },
}, { _id: false });

const VariantSchema = new mongoose.Schema({
  sku: { type: String, required: true, uppercase: true, trim: true },
  variantName: { type: String, required: true },
  barcode: { type: String, index: true },
  attributes: [DynamicAttributeSchema],
  baseUnit: { type: String, required: true, default: 'Piece' },
  unitConversions: [UnitConversionSchema],
  costPrice: { type: Number, required: true, default: 0 },
  standardWholesalePrice: { type: Number, required: true, default: 0 },
  tieredPricing: [TieredPricingSchema],
  reorderLevel: { type: Number, default: 100 },
  isActive: { type: Boolean, default: true },
});

const ProductSchema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
  productName: { type: String, required: true, trim: true, index: true },
  category: { type: mongoose.Schema.Types.Mixed, required: true, index: true }, // Can be Category ObjectId or string category name
  brand: { type: String, index: true, default: '' },
  description: { type: String, default: '' },
  warehouse: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse' },
  variants: [VariantSchema],
  status: { type: String, enum: ['Active', 'Archived'], default: 'Active' },

  // Backward compatibility fields for legacy POS / flat views
  name: { type: String, trim: true },
  sku: { type: String, trim: true },
  costPrice: { type: Number, default: 0 },
  sellingPrice: { type: Number, default: 0 },
  stockQuantity: { type: Number, default: 0 },
  minStockThreshold: { type: Number, default: 5 },
  organization: { type: String, default: 'Retail Store' },
}, { timestamps: true });

// Pre-save hook to keep flat fields in sync with variants and vice versa
ProductSchema.pre('save', function () {
  if (!this.name && this.productName) {
    this.name = this.productName;
  }
  if (!this.productName && this.name) {
    this.productName = this.name;
  }

  // If variants exist, sync the primary variant with flat fields
  if (this.variants && this.variants.length > 0) {
    const primary = this.variants[0];
    if (!this.sku && primary.sku) this.sku = primary.sku;
    if (!this.costPrice && primary.costPrice) this.costPrice = primary.costPrice;
    if (!this.sellingPrice && primary.standardWholesalePrice) this.sellingPrice = primary.standardWholesalePrice;
  } else if (this.sku) {
    // If created with flat fields, populate a default primary variant
    this.variants = [{
      sku: this.sku,
      variantName: this.name || this.productName || 'Standard',
      costPrice: this.costPrice || 0,
      standardWholesalePrice: this.sellingPrice || 0,
      baseUnit: 'Piece',
      reorderLevel: this.minStockThreshold || 10,
      isActive: true,
    }];
  }
});

// Compound indexes (NFR-2.2 and SRS 5.1/6.5 and Table 12)
ProductSchema.index({ organizationId: 1, productName: 1 });
ProductSchema.index({ organizationId: 1, 'variants.sku': 1 }, { unique: true, sparse: true });
ProductSchema.index({ organizationId: 1, sku: 1 }, { sparse: true });

export default mongoose.model('Product', ProductSchema);
