import { useState, useEffect } from 'react';
import { api } from '../api';
import { useBarcodeScanner } from '../hooks/useBarcodeScanner';

const STATUS_COLORS = {
  DRAFT: { bg: '#f1f5f9', color: '#475569' },
  APPROVED: { bg: '#eff6ff', color: '#2563eb' },
  SENT_TO_VENDOR: { bg: '#fdf4ff', color: '#9333ea' },
  PARTIALLY_RECEIVED: { bg: '#fffbeb', color: '#b45309' },
  FULLY_RECEIVED: { bg: '#f0fdf4', color: '#16a34a' },
  CLOSED: { bg: '#f8fafc', color: '#0f172a' },
  CANCELLED: { bg: '#fef2f2', color: '#dc2626' },
};

export default function PurchaseOrders() {
  const [activeTab, setActiveTab] = useState('pos');
  const [pos, setPos] = useState([]);
  const [grns, setGrns] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [grnPo, setGrnPo] = useState(null); // PO currently in GRN receiving modal

  // Create PO form state
  const [supplierId, setSupplierId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [exchangeRate, setExchangeRate] = useState('1.00');
  const [notes, setNotes] = useState('');
  const [poItems, setPoItems] = useState([
    { variantSku: '', productName: '', orderedQuantity: '10', unitCost: '10.00', unit: 'Piece' },
  ]);

  // GRN Modal State
  const [grnItems, setGrnItems] = useState([]);
  const [grnNotes, setGrnNotes] = useState('');
  const [vendorClaimAmount, setVendorClaimAmount] = useState('0');
  const [vendorClaimReason, setVendorClaimReason] = useState('');

  // Hardware Barcode Scanner Listener for Intake & Procurement (SRS NFR-4.1)
  useBarcodeScanner((barcode) => {
    const match = products.find(p =>
      (p.sku || '').toUpperCase() === barcode.toUpperCase() ||
      p.variants?.some(v => (v.sku || '').toUpperCase() === barcode.toUpperCase() || (v.barcode || '') === barcode)
    );

    if (grnPo && grnItems.length > 0) {
      // In GRN receiving mode: increment received count for scanned item
      const itemIdx = grnItems.findIndex(it =>
        (it.variantSku || '').toUpperCase() === barcode.toUpperCase() ||
        (match && (it.variantSku || '').toUpperCase() === (match.sku || '').toUpperCase())
      );
      if (itemIdx !== -1) {
        setGrnItems(prev => prev.map((it, idx) => {
          if (idx === itemIdx) {
            const currentReceived = Number(it.receivedQuantity || 0);
            return { ...it, receivedQuantity: String(currentReceived + 1) };
          }
          return it;
        }));
        setSuccess(`⚡ GRN Scan: Verified +1 unit for "${grnItems[itemIdx].variantSku}"`);
        setTimeout(() => setSuccess(''), 3000);
      } else {
        setError(`Barcode "${barcode}" does not match any item on PO ${grnPo.poNumber}`);
        setTimeout(() => setError(''), 4000);
      }
    } else if (match) {
      const variant = match.variants?.find(v => (v.sku || '').toUpperCase() === barcode.toUpperCase());
      const skuToAdd = variant?.sku || match.sku || barcode;
      const nameToAdd = variant?.variantName ? `${match.name || match.productName} - ${variant.variantName}` : (match.name || match.productName);
      const costToAdd = String(variant?.costPrice || match.costPrice || '10.00');

      setPoItems(prev => {
        const emptyIdx = prev.findIndex(it => !it.variantSku);
        if (emptyIdx !== -1) {
          return prev.map((it, idx) => idx === emptyIdx ? { ...it, variantSku: skuToAdd, productName: nameToAdd, unitCost: costToAdd } : it);
        }
        return [...prev, { variantSku: skuToAdd, productName: nameToAdd, orderedQuantity: '10', unitCost: costToAdd, unit: 'Piece' }];
      });
      setSuccess(`⚡ Barcode Scanned: Added "${nameToAdd}" to PO draft`);
      setTimeout(() => setSuccess(''), 4000);
    }
  });

  useEffect(() => {
    fetchData();
  }, []);

  async function fetchData() {
    try {
      const [poRes, grnRes, supRes, whRes, prodRes] = await Promise.all([
        api.get('/purchase-orders'),
        api.get('/purchase-orders/grns/all'),
        api.get('/suppliers'),
        api.get('/warehouses'),
        api.get('/products'),
      ]);
      setPos(poRes.data);
      setGrns(grnRes.data);
      setSuppliers(supRes.data);
      setWarehouses(whRes.data);
      setProducts(prodRes.data);

      if (supRes.data.length > 0 && !supplierId) {
        setSupplierId(supRes.data[0]._id);
        setCurrency(supRes.data[0].currency || 'USD');
      }
      if (whRes.data.length > 0 && !warehouseId) {
        setWarehouseId(whRes.data[0]._id);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }

  function handleSupplierChange(id) {
    setSupplierId(id);
    const sup = suppliers.find(s => s._id === id);
    if (sup && sup.currency) setCurrency(sup.currency);
  }

  function handleSelectProduct(idx, prod) {
    if (!prod) return;
    setPoItems(poItems.map((item, i) => {
      if (i !== idx) return item;
      return {
        ...item,
        variantSku: prod.sku || (prod.variants && prod.variants[0]?.sku) || '',
        productName: prod.name || prod.productName || '',
        unitCost: prod.costPrice?.toString() || '0.00',
      };
    }));
  }

  function addPoItem() {
    setPoItems([...poItems, { variantSku: '', productName: '', orderedQuantity: '1', unitCost: '0.00', unit: 'Piece' }]);
  }

  function updatePoItem(idx, field, value) {
    setPoItems(poItems.map((item, i) => i === idx ? { ...item, [field]: value } : item));
  }

  function removePoItem(idx) {
    setPoItems(poItems.filter((_, i) => i !== idx));
  }

  async function handleCreatePo(e) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      const items = poItems.map(i => ({
        variantSku: i.variantSku.trim(),
        productName: i.productName.trim(),
        orderedQuantity: Number(i.orderedQuantity),
        unitCost: Number(i.unitCost),
        unit: i.unit || 'Piece',
      }));

      const { data } = await api.post('/purchase-orders', {
        supplierId,
        destinationWarehouseId: warehouseId,
        currency,
        exchangeRate: Number(exchangeRate) || 1,
        notes,
        items,
      });

      setPos([data, ...pos]);
      setNotes('');
      setPoItems([{ variantSku: '', productName: '', orderedQuantity: '10', unitCost: '10.00', unit: 'Piece' }]);
      setSuccess(`Purchase Order ${data.poNumber} created (FR-4.1: Stock unchanged until GRN).`);
    } catch (e) {
      setError(e.response?.data?.message || 'Failed to create PO');
    }
  }

  async function approvePo(po) {
    try {
      const { data } = await api.patch(`/purchase-orders/${po._id}/approve`);
      setPos(pos.map(p => p._id === data._id ? data : p));
      setSuccess(`PO ${po.poNumber} approved.`);
    } catch (e) {
      setError(e.response?.data?.message || 'Approval failed');
    }
  }

  async function sendPoToVendor(po) {
    try {
      const { data } = await api.patch(`/purchase-orders/${po._id}/send`);
      setPos(pos.map(p => p._id === data._id ? data : p));
      setSuccess(`PO ${po.poNumber} marked as SENT_TO_VENDOR.`);
    } catch (e) {
      setError(e.response?.data?.message || 'Send failed');
    }
  }

  function startGrn(po) {
    setGrnPo(po);
    setGrnItems(po.items.map(item => {
      const remaining = Math.max(0, item.orderedQuantity - (item.receivedQuantity || 0));
      return {
        variantSku: item.variantSku,
        productName: item.productName,
        orderedQuantity: item.orderedQuantity,
        receivedQuantity: remaining,
        damagedQuantity: 0,
        unitCost: item.unitCost,
        batchNumber: `BATCH-${Date.now().toString().slice(-4)}`,
        expirationDate: '',
      };
    }));
    setGrnNotes('');
    setVendorClaimAmount('0');
    setVendorClaimReason('');
  }

  async function submitGrn(e) {
    e.preventDefault();
    setError('');
    setSuccess('');

    try {
      const totalDamaged = grnItems.reduce((acc, i) => acc + (Number(i.damagedQuantity) || 0), 0);
      const payload = {
        items: grnItems.map(i => ({
          variantSku: i.variantSku,
          productName: i.productName,
          orderedQuantity: i.orderedQuantity,
          receivedQuantity: Number(i.receivedQuantity),
          damagedQuantity: Number(i.damagedQuantity) || 0,
          unitCost: Number(i.unitCost),
          batchNumber: i.batchNumber,
          expirationDate: i.expirationDate || null,
        })),
        vendorCreditClaim: totalDamaged > 0 ? {
          claimed: true,
          amount: Number(vendorClaimAmount) || 0,
          reason: vendorClaimReason || 'Damaged items received',
        } : undefined,
        notes: grnNotes,
      };

      const { data } = await api.post(`/purchase-orders/${grnPo._id}/grn`, payload);
      setGrns([data.grn, ...grns]);
      setPos(pos.map(p => p._id === data.po._id ? data.po : p));
      setGrnPo(null);
      setSuccess(`GRN ${data.grn.grnNumber} processed. Inventory updated (FR-4.2). ${totalDamaged > 0 ? `Quarantined ${totalDamaged} units (FR-3.5).` : ''}`);
      fetchData();
    } catch (e) {
      setError(e.response?.data?.message || 'GRN reception failed');
    }
  }

  if (loading) return <div style={{ color: '#64748b' }}>Loading Procurement Operations...</div>;

  return (
    <div>
      {/* Tab Switcher */}
      <div style={{ display: 'flex', gap: '8px', marginBottom: '24px', borderBottom: '2px solid #e2e8f0' }}>
        <button
          onClick={() => setActiveTab('pos')}
          style={{
            padding: '12px 20px',
            border: 'none',
            cursor: 'pointer',
            fontWeight: '600',
            fontSize: '0.9rem',
            borderBottom: activeTab === 'pos' ? '2px solid #2563eb' : '2px solid transparent',
            color: activeTab === 'pos' ? '#2563eb' : '#64748b',
            backgroundColor: 'transparent',
          }}
        >
          📋 Purchase Orders ({pos.length})
        </button>
        <button
          onClick={() => setActiveTab('grns')}
          style={{
            padding: '12px 20px',
            border: 'none',
            cursor: 'pointer',
            fontWeight: '600',
            fontSize: '0.9rem',
            borderBottom: activeTab === 'grns' ? '2px solid #2563eb' : '2px solid transparent',
            color: activeTab === 'grns' ? '#2563eb' : '#64748b',
            backgroundColor: 'transparent',
          }}
        >
          📦 Goods Received Notes ({grns.length})
        </button>
      </div>

      {error && <div style={styles.errorBanner}>{error}</div>}
      {success && <div style={styles.successBanner}>{success}</div>}

      {/* GRN Receiving Modal */}
      {grnPo && (
        <div style={styles.modalOverlay}>
          <div style={styles.modalContent}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <div>
                <h3 style={{ margin: 0, color: '#0f172a' }}>Goods Received Note (GRN)</h3>
                <span style={{ fontSize: '0.85rem', color: '#64748b' }}>PO Reference: <strong>{grnPo.poNumber}</strong> | Warehouse: {grnPo.destinationWarehouseId?.code || 'Main'}</span>
              </div>
              <button onClick={() => setGrnPo(null)} style={styles.closeBtn}>✕</button>
            </div>

            <form onSubmit={submitGrn}>
              <div style={{ overflowX: 'auto', marginBottom: '16px' }}>
                <table style={styles.table}>
                  <thead>
                    <tr>
                      <th style={styles.th}>SKU</th>
                      <th style={styles.th}>Product</th>
                      <th style={styles.th}>Ordered</th>
                      <th style={styles.th}>Receiving Qty</th>
                      <th style={styles.th}>Damaged (Quarantine)</th>
                      <th style={styles.th}>Batch No.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {grnItems.map((item, i) => (
                      <tr key={i} style={styles.tr}>
                        <td style={{ ...styles.td, fontFamily: 'monospace', fontWeight: '700' }}>{item.variantSku}</td>
                        <td style={styles.td}>{item.productName}</td>
                        <td style={styles.td}>{item.orderedQuantity}</td>
                        <td style={styles.td}>
                          <input
                            type="number"
                            min="0"
                            value={item.receivedQuantity}
                            onChange={e => setGrnItems(grnItems.map((g, j) => j === i ? { ...g, receivedQuantity: e.target.value } : g))}
                            style={{ ...styles.input, width: '90px', padding: '6px 8px' }}
                            required
                          />
                        </td>
                        <td style={styles.td}>
                          <input
                            type="number"
                            min="0"
                            value={item.damagedQuantity}
                            onChange={e => setGrnItems(grnItems.map((g, j) => j === i ? { ...g, damagedQuantity: e.target.value } : g))}
                            style={{ ...styles.input, width: '90px', padding: '6px 8px', borderColor: '#fca5a5' }}
                          />
                        </td>
                        <td style={styles.td}>
                          <input
                            placeholder="Batch #"
                            value={item.batchNumber}
                            onChange={e => setGrnItems(grnItems.map((g, j) => j === i ? { ...g, batchNumber: e.target.value } : g))}
                            style={{ ...styles.input, width: '110px', padding: '6px 8px' }}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Vendor Claim fields if damaged items present */}
              {grnItems.some(item => Number(item.damagedQuantity) > 0) && (
                <div style={styles.quarantineCard}>
                  <h4 style={{ margin: '0 0 8px 0', color: '#991b1b' }}>⚠️ Quarantine & Vendor Credit Claim (FR-3.5)</h4>
                  <p style={{ fontSize: '0.8rem', color: '#7f1d1d', margin: '0 0 12px 0' }}>
                    Damaged items will be isolated into quarantined non-sellable stock and logged to the Inventory Ledger.
                  </p>
                  <div style={{ display: 'grid', gridTemplateColumns: '150px 1fr', gap: '12px' }}>
                    <input
                      type="number"
                      placeholder="Claim Value ($)"
                      value={vendorClaimAmount}
                      onChange={e => setVendorClaimAmount(e.target.value)}
                      style={styles.input}
                    />
                    <input
                      placeholder="Reason for damage / defect claim..."
                      value={vendorClaimReason}
                      onChange={e => setVendorClaimReason(e.target.value)}
                      style={styles.input}
                    />
                  </div>
                </div>
              )}

              <input
                placeholder="Receiving Inspection Notes (e.g., Delivery Vehicle Temp, Seal Number)..."
                value={grnNotes}
                onChange={e => setGrnNotes(e.target.value)}
                style={{ ...styles.input, marginBottom: '20px' }}
              />

              <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end' }}>
                <button type="button" onClick={() => setGrnPo(null)} style={styles.secondaryBtn}>Cancel</button>
                <button type="submit" style={styles.successBtn}>Confirm GRN & Post to Inventory</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PO Tab Content */}
      {activeTab === 'pos' && (
        <div style={styles.gridContainer}>
          {/* Create PO Form */}
          <div style={styles.card}>
            <h3 style={styles.cardTitle}>Issue Purchase Order</h3>
            <p style={{ fontSize: '0.8rem', color: '#64748b', margin: '0 0 16px 0' }}>
              Drafts and approvals do not modify available inventory until physical GRN receipt (FR-4.1).
            </p>

            <form onSubmit={handleCreatePo} style={styles.formGroup}>
              <div>
                <label style={styles.label}>Vendor / Supplier *</label>
                <select
                  value={supplierId}
                  onChange={e => handleSupplierChange(e.target.value)}
                  required
                  style={styles.input}
                >
                  {suppliers.map(s => (
                    <option key={s._id} value={s._id}>{s.companyName} ({s.currency || 'USD'})</option>
                  ))}
                </select>
              </div>

              <div>
                <label style={styles.label}>Destination Warehouse *</label>
                <select
                  value={warehouseId}
                  onChange={e => setWarehouseId(e.target.value)}
                  required
                  style={styles.input}
                >
                  {warehouses.map(w => (
                    <option key={w._id} value={w._id}>{w.name} ({w.code})</option>
                  ))}
                </select>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={styles.label}>Billing Currency (FR-4.3)</label>
                  <select value={currency} onChange={e => setCurrency(e.target.value)} style={styles.input}>
                    <option value="USD">USD ($)</option>
                    <option value="EUR">EUR (€)</option>
                    <option value="GBP">GBP (£)</option>
                    <option value="PKR">PKR (Rs)</option>
                    <option value="AED">AED (د.إ)</option>
                    <option value="SAR">SAR (﷼)</option>
                    <option value="CNY">CNY (¥)</option>
                  </select>
                </div>
                <div>
                  <label style={styles.label}>Spot Exchange Rate</label>
                  <input
                    type="number"
                    step="0.0001"
                    placeholder="Rate"
                    value={exchangeRate}
                    onChange={e => setExchangeRate(e.target.value)}
                    style={styles.input}
                  />
                </div>
              </div>

              {/* Order Items */}
              <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '16px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <label style={styles.label}>Order Line Items</label>
                  <button type="button" onClick={addPoItem} style={styles.addRowBtn}>+ Add Row</button>
                </div>

                {poItems.map((item, idx) => (
                  <div key={idx} style={styles.itemRowCard}>
                    {products.length > 0 && (
                      <select
                        onChange={e => handleSelectProduct(idx, products.find(p => p._id === e.target.value))}
                        style={{ ...styles.input, marginBottom: '8px' }}
                      >
                        <option value="">Quick Select from Catalog (Optional)...</option>
                        {products.map(p => (
                          <option key={p._id} value={p._id}>{p.name} ({p.sku})</option>
                        ))}
                      </select>
                    )}

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: '8px', marginBottom: '8px' }}>
                      <input
                        placeholder="SKU *"
                        value={item.variantSku}
                        onChange={e => updatePoItem(idx, 'variantSku', e.target.value)}
                        required
                        style={styles.input}
                      />
                      <input
                        placeholder="Product Name *"
                        value={item.productName}
                        onChange={e => updatePoItem(idx, 'productName', e.target.value)}
                        required
                        style={styles.input}
                      />
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr auto', gap: '8px', alignItems: 'center' }}>
                      <input
                        type="number"
                        placeholder="Qty"
                        value={item.orderedQuantity}
                        onChange={e => updatePoItem(idx, 'orderedQuantity', e.target.value)}
                        required
                        style={styles.input}
                      />
                      <input
                        type="number"
                        step="0.01"
                        placeholder="Unit Cost"
                        value={item.unitCost}
                        onChange={e => updatePoItem(idx, 'unitCost', e.target.value)}
                        required
                        style={styles.input}
                      />
                      <input
                        placeholder="Unit"
                        value={item.unit}
                        onChange={e => updatePoItem(idx, 'unit', e.target.value)}
                        style={styles.input}
                      />
                      {poItems.length > 1 && (
                        <button type="button" onClick={() => removePoItem(idx)} style={styles.delBtn}>✕</button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <textarea
                placeholder="Purchase terms, LC reference, or notes..."
                value={notes}
                onChange={e => setNotes(e.target.value)}
                style={{ ...styles.input, minHeight: '50px', resize: 'vertical' }}
              />

              <button type="submit" style={styles.primaryBtn}>Generate Purchase Order</button>
            </form>
          </div>

          {/* PO List */}
          <div style={styles.card}>
            <div style={styles.tableHeader}>
              <h3 style={styles.cardTitle}>Procurement Log ({pos.length})</h3>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    <th style={styles.th}>PO Number</th>
                    <th style={styles.th}>Supplier</th>
                    <th style={styles.th}>Destination</th>
                    <th style={styles.th}>Subtotal</th>
                    <th style={styles.th}>Status (Figure 3)</th>
                    <th style={styles.th}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pos.length === 0 ? (
                    <tr><td colSpan="6" style={styles.emptyTd}>No purchase orders found.</td></tr>
                  ) : pos.map(po => {
                    const sc = STATUS_COLORS[po.status] || STATUS_COLORS.DRAFT;
                    return (
                      <tr key={po._id} style={styles.tr}>
                        <td style={{ ...styles.td, fontFamily: 'monospace', fontWeight: '700' }}>{po.poNumber}</td>
                        <td style={styles.td}>{po.supplierId?.companyName || '—'}</td>
                        <td style={styles.td}><span style={styles.codeBadge}>{po.destinationWarehouseId?.code || 'Main'}</span></td>
                        <td style={{ ...styles.td, fontWeight: '700' }}>
                          {po.currency} {po.subtotal?.toFixed(2)}
                        </td>
                        <td style={styles.td}>
                          <span style={{
                            padding: '3px 8px',
                            borderRadius: '12px',
                            fontSize: '0.75rem',
                            fontWeight: '700',
                            backgroundColor: sc.bg,
                            color: sc.color,
                          }}>
                            {po.status}
                          </span>
                        </td>
                        <td style={{ ...styles.td, display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                          {po.status === 'DRAFT' && (
                            <button onClick={() => approvePo(po)} style={styles.actionBtn}>
                              Approve
                            </button>
                          )}
                          {po.status === 'APPROVED' && (
                            <button onClick={() => sendPoToVendor(po)} style={{ ...styles.actionBtn, backgroundColor: '#fdf4ff', color: '#9333ea', borderColor: '#f0abfc' }}>
                              Send to Vendor
                            </button>
                          )}
                          {['APPROVED', 'SENT_TO_VENDOR', 'PARTIALLY_RECEIVED'].includes(po.status) && (
                            <button onClick={() => startGrn(po)} style={styles.grnBtn}>
                              📦 Receive Goods (GRN)
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* GRN History Tab */}
      {activeTab === 'grns' && (
        <div style={styles.card}>
          <div style={styles.tableHeader}>
            <h3 style={styles.cardTitle}>Goods Received Notes & Quarantine Receipts</h3>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={styles.table}>
              <thead>
                <tr>
                  <th style={styles.th}>GRN Number</th>
                  <th style={styles.th}>PO Reference</th>
                  <th style={styles.th}>Supplier</th>
                  <th style={styles.th}>Warehouse</th>
                  <th style={styles.th}>Items Inspected</th>
                  <th style={styles.th}>Received By</th>
                  <th style={styles.th}>Quarantine / Claim</th>
                  <th style={styles.th}>Date</th>
                </tr>
              </thead>
              <tbody>
                {grns.length === 0 ? (
                  <tr><td colSpan="8" style={styles.emptyTd}>No GRNs generated yet. Receive an approved PO to create one.</td></tr>
                ) : grns.map(g => (
                  <tr key={g._id} style={styles.tr}>
                    <td style={{ ...styles.td, fontFamily: 'monospace', fontWeight: '700', color: '#16a34a' }}>{g.grnNumber}</td>
                    <td style={{ ...styles.td, fontFamily: 'monospace' }}>{g.purchaseOrderId?.poNumber || '—'}</td>
                    <td style={styles.td}>{g.supplierId?.companyName || '—'}</td>
                    <td style={styles.td}><span style={styles.codeBadge}>{g.warehouseId?.code || 'Main'}</span></td>
                    <td style={styles.td}>{g.items?.length || 0} product lines</td>
                    <td style={styles.td}>{g.receivedBy?.name || 'Staff'}</td>
                    <td style={styles.td}>
                      {g.vendorCreditClaim?.claimed ? (
                        <span style={{ fontSize: '0.75rem', fontWeight: '700', color: '#dc2626', backgroundColor: '#fee2e2', padding: '2px 8px', borderRadius: '4px' }}>
                          Claimed: ${g.vendorCreditClaim.amount}
                        </span>
                      ) : (
                        <span style={{ fontSize: '0.75rem', color: '#16a34a' }}>✓ 100% Passed</span>
                      )}
                    </td>
                    <td style={styles.td}>{new Date(g.createdAt).toLocaleDateString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

const styles = {
  gridContainer: { display: 'grid', gridTemplateColumns: '400px 1fr', gap: '32px' },
  card: { backgroundColor: '#ffffff', borderRadius: '12px', padding: '24px', border: '1px solid #e2e8f0', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' },
  cardTitle: { margin: '0 0 16px 0', fontSize: '1.1rem', fontWeight: '700', color: '#0f172a' },
  formGroup: { display: 'flex', flexDirection: 'column', gap: '12px' },
  label: { fontSize: '0.75rem', fontWeight: '600', color: '#475569', marginBottom: '4px', display: 'block' },
  input: { padding: '10px 14px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.9rem', boxSizing: 'border-box', width: '100%', backgroundColor: '#f8fafc' },
  primaryBtn: { padding: '10px 16px', backgroundColor: '#2563eb', color: '#ffffff', border: 'none', borderRadius: '8px', fontWeight: '600', fontSize: '0.9rem', cursor: 'pointer' },
  secondaryBtn: { padding: '10px 16px', backgroundColor: '#e2e8f0', color: '#334155', border: 'none', borderRadius: '8px', fontWeight: '600', fontSize: '0.9rem', cursor: 'pointer' },
  successBtn: { padding: '10px 16px', backgroundColor: '#16a34a', color: '#ffffff', border: 'none', borderRadius: '8px', fontWeight: '600', fontSize: '0.9rem', cursor: 'pointer' },
  actionBtn: { padding: '4px 10px', backgroundColor: '#eff6ff', color: '#2563eb', border: '1px solid #bfdbfe', borderRadius: '6px', fontSize: '0.75rem', fontWeight: '600', cursor: 'pointer' },
  grnBtn: { padding: '4px 10px', backgroundColor: '#f0fdf4', color: '#16a34a', border: '1px solid #bbf7d0', borderRadius: '6px', fontSize: '0.75rem', fontWeight: '700', cursor: 'pointer' },
  addRowBtn: { padding: '4px 10px', backgroundColor: '#eff6ff', color: '#2563eb', border: '1px solid #bfdbfe', borderRadius: '6px', fontSize: '0.75rem', fontWeight: '600', cursor: 'pointer' },
  delBtn: { padding: '8px', backgroundColor: '#fee2e2', color: '#dc2626', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: '700' },
  closeBtn: { border: 'none', background: 'transparent', fontSize: '1.2rem', cursor: 'pointer', color: '#64748b' },
  itemRowCard: { border: '1px solid #e2e8f0', borderRadius: '8px', padding: '12px', marginBottom: '8px', backgroundColor: '#ffffff' },
  tableHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' },
  table: { width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.9rem' },
  th: { padding: '12px 16px', backgroundColor: '#f8fafc', color: '#64748b', fontWeight: '600', borderBottom: '1px solid #e2e8f0' },
  td: { padding: '14px 16px', borderBottom: '1px solid #f1f5f9', color: '#334155' },
  tr: { transition: 'background-color 0.15s' },
  emptyTd: { padding: '24px', textAlign: 'center', color: '#94a3b8' },
  codeBadge: { backgroundColor: '#e0f2fe', color: '#0369a1', padding: '2px 8px', borderRadius: '4px', fontSize: '0.75rem', fontWeight: '700', fontFamily: 'monospace' },
  quarantineCard: { backgroundColor: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', padding: '12px', marginBottom: '16px' },
  modalOverlay: { position: 'fixed', inset: 0, backgroundColor: 'rgba(15,23,42,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 },
  modalContent: { backgroundColor: '#ffffff', borderRadius: '12px', padding: '28px', width: '92%', maxWidth: '800px', maxHeight: '90vh', overflowY: 'auto' },
  errorBanner: { padding: '10px 14px', backgroundColor: '#fef2f2', color: '#dc2626', borderRadius: '8px', marginBottom: '16px', fontSize: '0.9rem' },
  successBanner: { padding: '10px 14px', backgroundColor: '#f0fdf4', color: '#16a34a', borderRadius: '8px', marginBottom: '16px', fontSize: '0.9rem' },
};
