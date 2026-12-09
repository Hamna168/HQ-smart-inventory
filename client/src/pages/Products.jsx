import { useState, useEffect } from 'react';
import { api } from '../api';
import { exportToCSV, parseCSV } from '../utils/export';
import { useCurrency } from '../context/CurrencyContext';
import { useBarcodeScanner } from '../hooks/useBarcodeScanner';

export default function Products() {
  const { formatPrice } = useCurrency();
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [movements, setMovements] = useState([]);
  const [loading, setLoading] = useState(true);

  // Search & Filter States
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState('');
  const [barcodeNotification, setBarcodeNotification] = useState('');

  // Hardware Barcode Scanner Listener (SRS NFR-4.1)
  useBarcodeScanner((barcode) => {
    setSearchQuery(barcode);
    setBarcodeNotification(`⚡ Hardware Barcode Intercept: Filtered catalog by "${barcode}"`);
    setTimeout(() => setBarcodeNotification(''), 4000);
  });

  // Form states (Universal Catalog FR-2.1, FR-2.2, FR-2.3)
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [brand, setBrand] = useState('');
  const [description, setDescription] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [costPrice, setCostPrice] = useState('');
  const [sellingPrice, setSellingPrice] = useState('');
  const [stockQuantity, setStockQuantity] = useState('');
  const [minStockThreshold, setMinStockThreshold] = useState('5');
  const [baseUnit, setBaseUnit] = useState('Piece');
  const [newCategoryName, setNewCategoryName] = useState('');

  // Dynamic Attributes State (FR-2.1)
  const [attributes, setAttributes] = useState([]);
  const [attrKey, setAttrKey] = useState('');
  const [attrVal, setAttrVal] = useState('');

  // Unit Conversions State (FR-2.2)
  const [conversions, setConversions] = useState([]);
  const [unitName, setUnitName] = useState('');
  const [convFactor, setConvFactor] = useState('');

  // Tiered Pricing State (FR-2.3)
  const [tiers, setTiers] = useState([]);
  const [tierMin, setTierMin] = useState('');
  const [tierMax, setTierMax] = useState('');
  const [tierPrice, setTierPrice] = useState('');

  // Stock Adjustment State
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [adjustType, setAdjustType] = useState('IN');
  const [adjustQty, setAdjustQty] = useState('');
  const [adjustReason, setAdjustReason] = useState('');

  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [showImportModal, setShowImportModal] = useState(false);
  const [importCsvText, setImportCsvText] = useState('');
  const [importing, setImporting] = useState(false);

  async function fetchData() {
    try {
      const [prodRes, catRes, movRes, whRes] = await Promise.all([
        api.get('/products'),
        api.get('/products/categories'),
        api.get('/stock/movements'),
        api.get('/warehouses'),
      ]);
      setProducts(prodRes.data);
      setCategories(catRes.data);
      setMovements(movRes.data);
      setWarehouses(whRes.data);
      if (catRes.data.length > 0 && !category) {
        setCategory(catRes.data[0]._id);
      }
      if (whRes.data.length > 0 && !warehouseId) {
        setWarehouseId(whRes.data[0]._id);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchData();
  }, []);

  async function addCategory(e) {
    e.preventDefault();
    if (!newCategoryName) return;
    try {
      const { data } = await api.post('/products/categories', { name: newCategoryName });
      setCategories([...categories, data]);
      setCategory(data._id);
      setNewCategoryName('');
      setSuccess('Category added.');
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to add category');
    }
  }

  function addAttribute() {
    if (!attrKey || !attrVal) return;
    setAttributes([...attributes, { key: attrKey.trim(), value: attrVal.trim() }]);
    setAttrKey('');
    setAttrVal('');
  }

  function removeAttribute(idx) {
    setAttributes(attributes.filter((_, i) => i !== idx));
  }

  function addConversion() {
    if (!unitName || !convFactor) return;
    setConversions([...conversions, { unitName: unitName.trim(), conversionFactor: Number(convFactor) }]);
    setUnitName('');
    setConvFactor('');
  }

  function removeConversion(idx) {
    setConversions(conversions.filter((_, i) => i !== idx));
  }

  function addTier() {
    if (!tierMin || !tierPrice) return;
    setTiers([...tiers, {
      minQuantity: Number(tierMin),
      maxQuantity: tierMax ? Number(tierMax) : null,
      unitPrice: Number(tierPrice),
    }]);
    setTierMin('');
    setTierMax('');
    setTierPrice('');
  }

  function removeTier(idx) {
    setTiers(tiers.filter((_, i) => i !== idx));
  }

  async function addProduct(e) {
    e.preventDefault();
    setError('');
    setSuccess('');

    try {
      const variants = [{
        sku: sku.trim().toUpperCase(),
        variantName: name.trim(),
        baseUnit: baseUnit || 'Piece',
        costPrice: Number(costPrice) || 0,
        standardWholesalePrice: Number(sellingPrice) || 0,
        reorderLevel: Number(minStockThreshold) || 5,
        attributes,
        unitConversions: conversions,
        tieredPricing: tiers,
        isActive: true,
      }];

      const { data } = await api.post('/products', {
        sku: sku.trim().toUpperCase(),
        name: name.trim(),
        productName: name.trim(),
        category,
        brand: brand.trim(),
        description: description.trim(),
        warehouse: warehouseId || undefined,
        costPrice: Number(costPrice),
        sellingPrice: Number(sellingPrice),
        stockQuantity: Number(stockQuantity) || 0,
        minStockThreshold: Number(minStockThreshold) || 5,
        variants,
      });

      setProducts([data, ...products]);
      setSku('');
      setName('');
      setBrand('');
      setDescription('');
      setCostPrice('');
      setSellingPrice('');
      setStockQuantity('');
      setMinStockThreshold('5');
      setAttributes([]);
      setConversions([]);
      setTiers([]);
      setSuccess(`Product "${data.name}" added to universal catalog (FR-2.1, FR-2.2, FR-2.3).`);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to add product');
    }
  }

  function handleExportProducts() {
    const exportData = products.map(p => ({
      SKU: p.sku,
      Name: p.name || p.productName,
      Category: p.category?.name || (typeof p.category === 'string' ? p.category : 'General'),
      Brand: p.brand || 'N/A',
      CostPrice: p.costPrice,
      SellingPrice: p.sellingPrice,
      StockQuantity: p.stockQuantity,
      MinThreshold: p.minStockThreshold || 5,
    }));
    exportToCSV(`products_catalog_${new Date().toISOString().slice(0, 10)}.csv`, exportData);
  }

  function handleDownloadSampleProductsCSV() {
    exportToCSV('sample_products_import.csv', [
      { sku: 'SHIRT-BLK-L', name: 'Oxford Cotton Dress Shirt (Black - L)', category: 'Shirts', brand: 'HQ Apparel', baseUnit: 'Piece', costPrice: 1100, sellingPrice: 1850, openingStock: 120, reorderLevel: 20, barcode: '8901001001' },
      { sku: 'DENIM-IND-32', name: 'Selvedge Denim Jeans (Indigo - 32)', category: 'Denim', brand: 'HQ Apparel', baseUnit: 'Piece', costPrice: 1650, sellingPrice: 2600, openingStock: 80, reorderLevel: 15, barcode: '8901001002' },
    ]);
  }

  async function handleImportProductsSubmit(e) {
    e.preventDefault();
    setError('');
    setSuccess('');
    const parsed = parseCSV(importCsvText);
    if (!parsed.length) {
      setError('No valid CSV rows found. Include header row and at least one product row.');
      return;
    }

    const rows = parsed.map(r => ({
      sku: r.sku || r.SKU || '',
      name: r.name || r.Name || r.productName || '',
      category: r.category || r.Category || 'General Wholesale',
      brand: r.brand || r.Brand || '',
      baseUnit: r.baseUnit || r.BaseUnit || 'Piece',
      costPrice: Number(r.costPrice ?? r.CostPrice ?? 0) || 0,
      sellingPrice: Number(r.sellingPrice ?? r.SellingPrice ?? 0) || 0,
      openingStock: Number(r.openingStock ?? r.StockQuantity ?? 0) || 0,
      reorderLevel: Number(r.reorderLevel ?? r.MinThreshold ?? 10) || 10,
      barcode: r.barcode || r.Barcode || '',
    })).filter(r => r.sku && r.name);

    if (!rows.length) {
      setError('Each CSV row must contain at least "sku" and "name" columns.');
      return;
    }

    setImporting(true);
    try {
      const { data } = await api.post('/products/bulk-import', {
        warehouseId: warehouseId || undefined,
        rows,
      });
      setShowImportModal(false);
      setImportCsvText('');
      setSuccess(`Imported ${data.created} products (${data.skipped} skipped, ${data.failed} failed).`);
      await fetchData();
    } catch (err) {
      setError(err.response?.data?.message || 'Bulk product import failed');
    } finally {
      setImporting(false);
    }
  }

  function handleExportMovements() {
    const exportData = movements.map(m => ({
      Product: m.product?.name || 'N/A',
      Type: m.type,
      PreviousQuantity: m.previousQuantity,
      NewQuantity: m.newQuantity,
      Reason: m.reason,
      PerformedBy: m.performedBy?.name || 'User',
      Date: new Date(m.createdAt).toLocaleString(),
    }));
    exportToCSV(`stock_audit_log_${new Date().toISOString().slice(0, 10)}.csv`, exportData);
  }

  async function submitStockAdjustment(e) {
    e.preventDefault();
    if (!selectedProduct || !adjustQty) return;
    setError('');
    setSuccess('');
    try {
      const { data } = await api.post('/stock/adjust', {
        productId: selectedProduct._id,
        type: adjustType,
        quantity: Number(adjustQty),
        reason: adjustReason,
      });

      setProducts(products.map(p => p._id === data.product._id ? data.product : p));
      setMovements([data.movement, ...movements]);
      setSelectedProduct(null);
      setAdjustQty('');
      setAdjustReason('');
      setSuccess('Stock adjusted successfully.');
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Stock adjustment failed');
    }
  }

  if (loading) return <div style={{ color: '#64748b' }}>Loading Universal Product Catalog...</div>;

  const filteredProducts = products.filter(p => {
    const nameMatch = (p.name || p.productName || '').toLowerCase().includes(searchQuery.toLowerCase());
    const skuMatch = (p.sku || '').toLowerCase().includes(searchQuery.toLowerCase());
    const brandMatch = (p.brand || '').toLowerCase().includes(searchQuery.toLowerCase());
    const matchesSearch = nameMatch || skuMatch || brandMatch;
    const matchesCategory = selectedCategoryFilter === '' ||
      (p.category?._id === selectedCategoryFilter || p.category === selectedCategoryFilter);
    return matchesSearch && matchesCategory;
  });

  const totalProducts = products.length;
  const totalStockValue = products.reduce((acc, p) => acc + ((p.sellingPrice || 0) * (p.stockQuantity || 0)), 0);
  const lowStockCount = products.filter(p => (p.stockQuantity || 0) <= (p.minStockThreshold || 5)).length;

  return (
    <div>
      {/* Metrics Cards */}
      <div style={styles.metricsGrid}>
        <div style={styles.metricCard}>
          <span style={styles.metricLabel}>Total Catalog Items</span>
          <span style={styles.metricValue}>{totalProducts}</span>
        </div>
        <div style={styles.metricCard}>
          <span style={styles.metricLabel}>Total Retail Value</span>
          <span style={{ ...styles.metricValue, color: '#16a34a' }}>
            {formatPrice(totalStockValue)}
          </span>
        </div>
        <div style={styles.metricCard}>
          <span style={styles.metricLabel}>Low Stock Alerts</span>
          <span style={{ ...styles.metricValue, color: lowStockCount > 0 ? '#dc2626' : '#2563eb' }}>
            {lowStockCount}
          </span>
        </div>
      </div>

      {error && <div style={styles.errorBanner}>{error}</div>}
      {success && <div style={styles.successBanner}>{success}</div>}

      <div style={styles.gridContainer}>
        {/* Left Sidebar Forms */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
          <div style={styles.card}>
            <h3 style={styles.cardTitle}>Add Category</h3>
            <form onSubmit={addCategory} style={styles.formGroup}>
              <input
                type="text"
                placeholder="Category Name"
                value={newCategoryName}
                onChange={e => setNewCategoryName(e.target.value)}
                required
                style={styles.input}
              />
              <button type="submit" style={styles.secondaryBtn}>Create Category</button>
            </form>
          </div>

          <div style={styles.card}>
            <h3 style={styles.cardTitle}>Add Product (Universal Catalog)</h3>
            <p style={{ fontSize: '0.8rem', color: '#64748b', margin: '0 0 12px 0' }}>
              Supports dynamic attributes, packaging conversions & tiered wholesale volume pricing.
            </p>

            <form onSubmit={addProduct} style={styles.formGroup}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <input
                  placeholder="SKU (e.g. ELEC-001) *"
                  value={sku}
                  onChange={e => setSku(e.target.value)}
                  required
                  style={styles.input}
                />
                <input
                  placeholder="Brand / Make"
                  value={brand}
                  onChange={e => setBrand(e.target.value)}
                  style={styles.input}
                />
              </div>

              <input
                placeholder="Product Name *"
                value={name}
                onChange={e => setName(e.target.value)}
                required
                style={styles.input}
              />

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <select
                  value={category}
                  onChange={e => setCategory(e.target.value)}
                  required
                  style={styles.input}
                >
                  <option value="">Select Category *</option>
                  {categories.map(c => (
                    <option key={c._id} value={c._id}>{c.name}</option>
                  ))}
                </select>

                <select
                  value={warehouseId}
                  onChange={e => setWarehouseId(e.target.value)}
                  style={styles.input}
                >
                  <option value="">Default Warehouse (Optional)</option>
                  {warehouses.map(w => (
                    <option key={w._id} value={w._id}>{w.name}</option>
                  ))}
                </select>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                <input
                  type="number"
                  step="0.01"
                  placeholder="Cost Price *"
                  value={costPrice}
                  onChange={e => setCostPrice(e.target.value)}
                  required
                  style={styles.input}
                />
                <input
                  type="number"
                  step="0.01"
                  placeholder="Selling Price *"
                  value={sellingPrice}
                  onChange={e => setSellingPrice(e.target.value)}
                  required
                  style={styles.input}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px' }}>
                <input
                  type="number"
                  placeholder="Initial Stock"
                  value={stockQuantity}
                  onChange={e => setStockQuantity(e.target.value)}
                  style={styles.input}
                />
                <input
                  type="number"
                  placeholder="Reorder Point"
                  value={minStockThreshold}
                  onChange={e => setMinStockThreshold(e.target.value)}
                  style={styles.input}
                />
                <input
                  placeholder="Base Unit (Piece)"
                  value={baseUnit}
                  onChange={e => setBaseUnit(e.target.value)}
                  style={styles.input}
                />
              </div>

              {/* Dynamic Attributes (FR-2.1) */}
              <div style={styles.subCard}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <span style={styles.subTitle}>Dynamic Attributes (FR-2.1)</span>
                </div>
                <div style={{ display: 'flex', gap: '6px', marginBottom: '6px' }}>
                  <input
                    placeholder="Key (e.g. Voltage, Expiry)"
                    value={attrKey}
                    onChange={e => setAttrKey(e.target.value)}
                    style={{ ...styles.input, padding: '6px 8px', fontSize: '0.8rem' }}
                  />
                  <input
                    placeholder="Value (e.g. 220V, Grade A)"
                    value={attrVal}
                    onChange={e => setAttrVal(e.target.value)}
                    style={{ ...styles.input, padding: '6px 8px', fontSize: '0.8rem' }}
                  />
                  <button type="button" onClick={addAttribute} style={styles.addMiniBtn}>+</button>
                </div>
                {attributes.map((a, i) => (
                  <span key={i} style={styles.pillBadge}>
                    <strong>{a.key}:</strong> {a.value}
                    <button type="button" onClick={() => removeAttribute(i)} style={styles.pillDel}>×</button>
                  </span>
                ))}
              </div>

              {/* Packaging Unit Conversions (FR-2.2) */}
              <div style={styles.subCard}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <span style={styles.subTitle}>Packaging Conversions (FR-2.2)</span>
                </div>
                <div style={{ display: 'flex', gap: '6px', marginBottom: '6px' }}>
                  <input
                    placeholder="Unit (e.g. Carton, Pallet)"
                    value={unitName}
                    onChange={e => setUnitName(e.target.value)}
                    style={{ ...styles.input, padding: '6px 8px', fontSize: '0.8rem' }}
                  />
                  <input
                    type="number"
                    placeholder="Pieces per unit"
                    value={convFactor}
                    onChange={e => setConvFactor(e.target.value)}
                    style={{ ...styles.input, padding: '6px 8px', fontSize: '0.8rem' }}
                  />
                  <button type="button" onClick={addConversion} style={styles.addMiniBtn}>+</button>
                </div>
                {conversions.map((c, i) => (
                  <span key={i} style={styles.pillBadge}>
                    1 {c.unitName} = {c.conversionFactor} {baseUnit}s
                    <button type="button" onClick={() => removeConversion(i)} style={styles.pillDel}>×</button>
                  </span>
                ))}
              </div>

              {/* Tiered Volume Pricing (FR-2.3) */}
              <div style={styles.subCard}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                  <span style={styles.subTitle}>Tiered Volume Pricing (FR-2.3)</span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr auto', gap: '6px', marginBottom: '6px' }}>
                  <input
                    type="number"
                    placeholder="Min Qty"
                    value={tierMin}
                    onChange={e => setTierMin(e.target.value)}
                    style={{ ...styles.input, padding: '6px 8px', fontSize: '0.8rem' }}
                  />
                  <input
                    type="number"
                    placeholder="Max Qty"
                    value={tierMax}
                    onChange={e => setTierMax(e.target.value)}
                    style={{ ...styles.input, padding: '6px 8px', fontSize: '0.8rem' }}
                  />
                  <input
                    type="number"
                    step="0.01"
                    placeholder="Unit $"
                    value={tierPrice}
                    onChange={e => setTierPrice(e.target.value)}
                    style={{ ...styles.input, padding: '6px 8px', fontSize: '0.8rem' }}
                  />
                  <button type="button" onClick={addTier} style={styles.addMiniBtn}>+</button>
                </div>
                {tiers.map((t, i) => (
                  <span key={i} style={styles.pillBadge}>
                    {t.minQuantity}–{t.maxQuantity || '∞'} pcs: ${t.unitPrice}
                    <button type="button" onClick={() => removeTier(i)} style={styles.pillDel}>×</button>
                  </span>
                ))}
              </div>

              <textarea
                placeholder="Product description / technical specs..."
                value={description}
                onChange={e => setDescription(e.target.value)}
                style={{ ...styles.input, minHeight: '50px', resize: 'vertical' }}
              />

              <button type="submit" style={styles.primaryBtn}>Save to Catalog</button>
            </form>
          </div>

          {selectedProduct && (
            <div style={styles.adjustmentCard}>
              <h3 style={{ ...styles.cardTitle, color: '#1e40af' }}>Adjust Stock</h3>
              <p style={{ margin: '0 0 12px 0', fontSize: '0.875rem', color: '#3b82f6' }}>
                Target: <strong>{selectedProduct.name}</strong> (Stock: {selectedProduct.stockQuantity})
              </p>
              <form onSubmit={submitStockAdjustment} style={styles.formGroup}>
                <select
                  value={adjustType}
                  onChange={e => setAdjustType(e.target.value)}
                  style={styles.input}
                >
                  <option value="IN">Stock IN (+)</option>
                  <option value="OUT">Stock OUT (-)</option>
                  <option value="ADJUSTMENT">Set Exact Quantity (=)</option>
                </select>
                <input
                  type="number"
                  placeholder={adjustType === 'ADJUSTMENT' ? 'New Total Quantity' : 'Quantity'}
                  value={adjustQty}
                  onChange={e => setAdjustQty(e.target.value)}
                  required
                  style={styles.input}
                />
                <input
                  type="text"
                  placeholder="Reason / Note"
                  value={adjustReason}
                  onChange={e => setAdjustReason(e.target.value)}
                  style={styles.input}
                />
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button type="submit" style={{ ...styles.primaryBtn, backgroundColor: '#16a34a' }}>Confirm</button>
                  <button type="button" onClick={() => setSelectedProduct(null)} style={styles.cancelBtn}>Cancel</button>
                </div>
              </form>
            </div>
          )}
        </div>

        {/* Right Main Content */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '32px' }}>
          <div style={styles.card}>
            <div style={styles.tableHeader}>
              <div>
                <h3 style={{ ...styles.cardTitle, marginBottom: '4px' }}>Product Inventory</h3>
                <span style={{ fontSize: '0.8rem', color: '#64748b' }}>
                  Showing {filteredProducts.length} of {products.length} products
                </span>
                {barcodeNotification && (
                  <div style={{ marginTop: '6px', fontSize: '0.8rem', color: '#2563eb', fontWeight: '600' }}>
                    {barcodeNotification}
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap' }}>
                <input
                  type="text"
                  placeholder="Search SKU, Name, Brand..."
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                  style={{ ...styles.input, width: '180px' }}
                />
                <select
                  value={selectedCategoryFilter}
                  onChange={e => setSelectedCategoryFilter(e.target.value)}
                  style={{ ...styles.input, width: '150px' }}
                >
                  <option value="">All Categories</option>
                  {categories.map(c => (
                    <option key={c._id} value={c._id}>{c.name}</option>
                  ))}
                </select>
                <button onClick={() => setShowImportModal(true)} style={{ ...styles.exportBtn, backgroundColor: '#2563eb' }}>
                  📤 Import CSV
                </button>
                <button onClick={handleExportProducts} style={styles.exportBtn}>
                  📥 Export CSV
                </button>
              </div>
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    <th style={styles.th}>SKU</th>
                    <th style={styles.th}>Name & Brand</th>
                    <th style={styles.th}>Category</th>
                    <th style={styles.th}>Cost</th>
                    <th style={styles.th}>Standard Price</th>
                    <th style={styles.th}>Stock Status</th>
                    <th style={styles.th}>Specifications</th>
                    <th style={styles.th}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredProducts.length === 0 ? (
                    <tr>
                      <td colSpan="8" style={styles.emptyTd}>No matching products found.</td>
                    </tr>
                  ) : (
                    filteredProducts.map(p => {
                      const isLow = (p.stockQuantity || 0) <= (p.minStockThreshold || 5);
                      const primaryVariant = (p.variants && p.variants[0]) || null;
                      const hasAttributes = primaryVariant?.attributes?.length > 0;
                      const hasTiers = primaryVariant?.tieredPricing?.length > 0;

                      return (
                        <tr key={p._id} style={styles.tr}>
                          <td style={{ ...styles.td, fontFamily: 'monospace', fontWeight: '700' }}>{p.sku}</td>
                          <td style={styles.td}>
                            <div style={{ fontWeight: '700', color: '#0f172a' }}>{p.name || p.productName}</div>
                            {p.brand && <div style={{ fontSize: '0.75rem', color: '#64748b' }}>Brand: {p.brand}</div>}
                          </td>
                          <td style={styles.td}>
                            <span style={styles.categoryBadge}>{p.category?.name || (typeof p.category === 'string' ? p.category : 'General')}</span>
                          </td>
                          <td style={styles.td}>{formatPrice(p.costPrice || 0)}</td>
                          <td style={{ ...styles.td, fontWeight: '700' }}>{formatPrice(p.sellingPrice || 0)}</td>
                          <td style={styles.td}>
                            <span style={{
                              ...styles.statusBadge,
                              backgroundColor: isLow ? '#fef2f2' : '#f0fdf4',
                              color: isLow ? '#dc2626' : '#16a34a',
                              border: `1px solid ${isLow ? '#fecaca' : '#bbf7d0'}`,
                            }}>
                              {p.stockQuantity} {isLow ? '⚠️ Low Stock' : '✓ Normal'}
                            </span>
                          </td>
                          <td style={styles.td}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', fontSize: '0.75rem' }}>
                              {hasAttributes && (
                                <span style={{ color: '#0284c7' }}>
                                  {primaryVariant.attributes.map(a => `${a.key}:${a.value}`).join(', ')}
                                </span>
                              )}
                              {hasTiers && (
                                <span style={{ color: '#16a34a', fontWeight: '600' }}>
                                  ✓ {primaryVariant.tieredPricing.length} Volume Tiers
                                </span>
                              )}
                              {!hasAttributes && !hasTiers && <span style={{ color: '#94a3b8' }}>Standard</span>}
                            </div>
                          </td>
                          <td style={styles.td}>
                            <button onClick={() => setSelectedProduct(p)} style={styles.actionBtn}>Adjust</button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Audit Log Card */}
          <div style={styles.card}>
            <div style={styles.tableHeader}>
              <div>
                <h3 style={{ ...styles.cardTitle, marginBottom: '4px' }}>Stock Movement Audit Log</h3>
                <span style={{ fontSize: '0.8rem', color: '#64748b' }}>{movements.length} Total Records</span>
              </div>
              <button onClick={handleExportMovements} style={styles.exportBtn}>
                📥 Export CSV
              </button>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    <th style={styles.th}>Product</th>
                    <th style={styles.th}>Type</th>
                    <th style={styles.th}>Previous</th>
                    <th style={styles.th}>New</th>
                    <th style={styles.th}>Reason</th>
                    <th style={styles.th}>Performed By</th>
                  </tr>
                </thead>
                <tbody>
                  {movements.length === 0 ? (
                    <tr>
                      <td colSpan="6" style={styles.emptyTd}>No stock movements logged yet.</td>
                    </tr>
                  ) : (
                    movements.map(m => {
                      const isIN = m.type === 'IN';
                      const isOUT = m.type === 'OUT';
                      return (
                        <tr key={m._id} style={styles.tr}>
                          <td style={{ ...styles.td, fontWeight: '600' }}>{m.product?.name || 'N/A'}</td>
                          <td style={styles.td}>
                            <span style={{
                              ...styles.statusBadge,
                              backgroundColor: isIN ? '#f0fdf4' : isOUT ? '#fef2f2' : '#f1f5f9',
                              color: isIN ? '#16a34a' : isOUT ? '#dc2626' : '#475569',
                            }}>
                              {m.type}
                            </span>
                          </td>
                          <td style={styles.td}>{m.previousQuantity}</td>
                          <td style={{ ...styles.td, fontWeight: '700' }}>{m.newQuantity}</td>
                          <td style={{ ...styles.td, color: '#64748b', fontSize: '0.85rem' }}>{m.reason}</td>
                          <td style={styles.td}>{m.performedBy?.name || 'User'}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      {showImportModal && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(15, 23, 42, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '1rem' }}>
          <div style={{ backgroundColor: '#fff', borderRadius: '12px', maxWidth: '640px', width: '100%', padding: '24px', boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <h3 style={{ margin: 0, fontSize: '1.15rem', color: '#0f172a' }}>Bulk Import Products (CSV)</h3>
              <button type="button" onClick={() => setShowImportModal(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '1.1rem', color: '#64748b' }}>✕</button>
            </div>
            <p style={{ fontSize: '0.85rem', color: '#64748b', marginTop: 0 }}>
              Upload a `.csv` file or paste CSV rows with columns: <code>sku,name,category,brand,baseUnit,costPrice,sellingPrice,openingStock,reorderLevel,barcode</code>
            </p>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap' }}>
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (file) setImportCsvText(await file.text());
                }}
              />
              <button type="button" onClick={handleDownloadSampleProductsCSV} style={styles.actionBtn}>
                Download Sample CSV
              </button>
            </div>
            <form onSubmit={handleImportProductsSubmit}>
              <textarea
                rows="8"
                value={importCsvText}
                onChange={(e) => setImportCsvText(e.target.value)}
                placeholder="sku,name,category,brand,baseUnit,costPrice,sellingPrice,openingStock,reorderLevel,barcode"
                style={{ ...styles.input, fontFamily: 'monospace', fontSize: '0.8rem', marginBottom: '14px' }}
                required
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                <button type="button" onClick={() => setShowImportModal(false)} style={styles.cancelBtn}>Cancel</button>
                <button type="submit" disabled={importing} style={styles.primaryBtn}>
                  {importing ? 'Importing...' : 'Import Products'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

const styles = {
  metricsGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '20px', marginBottom: '32px' },
  metricCard: { backgroundColor: '#ffffff', padding: '20px 24px', borderRadius: '12px', border: '1px solid #e2e8f0', boxShadow: '0 1px 3px rgba(0, 0, 0, 0.05)', display: 'flex', flexDirection: 'column', gap: '4px' },
  metricLabel: { fontSize: '0.85rem', color: '#64748b', fontWeight: '500' },
  metricValue: { fontSize: '1.75rem', fontWeight: '800', color: '#0f172a' },
  gridContainer: { display: 'grid', gridTemplateColumns: '380px 1fr', gap: '32px' },
  card: { backgroundColor: '#ffffff', borderRadius: '12px', padding: '24px', border: '1px solid #e2e8f0', boxShadow: '0 1px 3px rgba(0, 0, 0, 0.05)' },
  subCard: { border: '1px solid #e2e8f0', borderRadius: '8px', padding: '12px', backgroundColor: '#ffffff' },
  subTitle: { fontSize: '0.75rem', fontWeight: '700', color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' },
  adjustmentCard: { backgroundColor: '#eff6ff', borderRadius: '12px', padding: '20px', border: '1px solid #bfdbfe' },
  cardTitle: { margin: '0 0 8px 0', fontSize: '1.1rem', fontWeight: '700', color: '#0f172a' },
  tableHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '12px' },
  formGroup: { display: 'flex', flexDirection: 'column', gap: '12px' },
  input: { padding: '10px 14px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.9rem', outline: 'none', boxSizing: 'border-box', width: '100%', backgroundColor: '#f8fafc' },
  primaryBtn: { padding: '10px 16px', backgroundColor: '#2563eb', color: '#ffffff', border: 'none', borderRadius: '8px', fontWeight: '600', fontSize: '0.9rem', cursor: 'pointer' },
  secondaryBtn: { padding: '10px 16px', backgroundColor: '#0f172a', color: '#ffffff', border: 'none', borderRadius: '8px', fontWeight: '600', fontSize: '0.9rem', cursor: 'pointer' },
  cancelBtn: { padding: '10px 16px', backgroundColor: '#e2e8f0', color: '#334155', border: 'none', borderRadius: '8px', fontWeight: '600', fontSize: '0.9rem', cursor: 'pointer' },
  actionBtn: { padding: '6px 12px', backgroundColor: '#f1f5f9', color: '#2563eb', border: '1px solid #cbd5e1', borderRadius: '6px', fontWeight: '600', fontSize: '0.8rem', cursor: 'pointer' },
  addMiniBtn: { padding: '6px 12px', backgroundColor: '#0f172a', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: '700', cursor: 'pointer' },
  pillBadge: { display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: '#eff6ff', color: '#1d4ed8', padding: '2px 8px', borderRadius: '12px', fontSize: '0.75rem', margin: '2px' },
  pillDel: { background: 'transparent', border: 'none', color: '#dc2626', cursor: 'pointer', fontWeight: 'bold' },
  exportBtn: { padding: '8px 14px', backgroundColor: '#0f172a', color: '#ffffff', border: 'none', borderRadius: '6px', fontWeight: '600', fontSize: '0.85rem', cursor: 'pointer' },
  table: { width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.9rem' },
  th: { padding: '12px 16px', backgroundColor: '#f8fafc', color: '#64748b', fontWeight: '600', borderBottom: '1px solid #e2e8f0' },
  td: { padding: '14px 16px', borderBottom: '1px solid #f1f5f9', color: '#334155' },
  tr: { transition: 'background-color 0.15s' },
  emptyTd: { padding: '24px', textAlign: 'center', color: '#94a3b8' },
  categoryBadge: { backgroundColor: '#e0f2fe', color: '#0369a1', padding: '4px 8px', borderRadius: '6px', fontSize: '0.75rem', fontWeight: '600' },
  statusBadge: { padding: '4px 10px', borderRadius: '20px', fontSize: '0.75rem', fontWeight: '700', display: 'inline-block' },
  errorBanner: { marginBottom: '16px', padding: '10px 14px', backgroundColor: '#fef2f2', color: '#dc2626', borderRadius: '8px', fontSize: '0.85rem' },
  successBanner: { marginBottom: '16px', padding: '10px 14px', backgroundColor: '#f0fdf4', color: '#16a34a', borderRadius: '8px', fontSize: '0.85rem' },
};
