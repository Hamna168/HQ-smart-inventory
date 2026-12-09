import { useState, useEffect } from 'react';
import { api } from '../api';
import { useCurrency } from '../context/CurrencyContext';

const TRANSACTION_BADGES = {
  PURCHASE_RECEIPT: { bg: '#f0fdf4', color: '#16a34a', label: 'Purchase Receipt (GRN)' },
  SALES_SHIPMENT: { bg: '#eff6ff', color: '#2563eb', label: 'Sales Shipment' },
  CUSTOMER_RETURN: { bg: '#fff7ed', color: '#c2410c', label: 'Customer Return (RMA)' },
  SUPPLIER_RETURN: { bg: '#fef2f2', color: '#dc2626', label: 'Supplier Return' },
  ADJUSTMENT: { bg: '#f8fafc', color: '#475569', label: 'Stock Adjustment' },
  TRANSFER_IN: { bg: '#f0fdfa', color: '#0d9488', label: 'Inter-warehouse In' },
  TRANSFER_OUT: { bg: '#fef2f2', color: '#b91c1c', label: 'Inter-warehouse Out' },
  QUARANTINE_LOCK: { bg: '#fef2f2', color: '#991b1b', label: 'Quarantine Lock (Damaged)' },
};

export default function InventoryLedger() {
  const { formatPrice } = useCurrency();
  const [activeTab, setActiveTab] = useState('inventory');
  const [inventory, setInventory] = useState([]);
  const [ledger, setLedger] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Filters
  const [selectedWarehouse, setSelectedWarehouse] = useState('');
  const [searchSku, setSearchSku] = useState('');

  // Stock Adjustment Modal
  const [showAdjustModal, setShowAdjustModal] = useState(false);
  const [adjWarehouseId, setAdjWarehouseId] = useState('');
  const [adjSku, setAdjSku] = useState('');
  const [adjType, setAdjType] = useState('IN');
  const [adjQty, setAdjQty] = useState('10');
  const [adjCost, setAdjCost] = useState('0.00');
  const [adjBatch, setAdjBatch] = useState('');
  const [adjReason, setAdjReason] = useState('');

  useEffect(() => {
    fetchData();
  }, [selectedWarehouse, searchSku]);

  async function fetchData() {
    try {
      const params = {};
      if (selectedWarehouse) params.warehouseId = selectedWarehouse;
      if (searchSku) params.sku = searchSku;

      const [invRes, ledRes, whRes] = await Promise.all([
        api.get('/inventory', { params }),
        api.get('/inventory/ledger', { params }),
        api.get('/warehouses'),
      ]);

      setInventory(invRes.data);
      setLedger(ledRes.data);
      setWarehouses(whRes.data);

      if (whRes.data.length > 0 && !adjWarehouseId) {
        setAdjWarehouseId(whRes.data[0]._id);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }

  async function handleAdjustSubmit(e) {
    e.preventDefault();
    setError('');
    setSuccess('');

    try {
      await api.post('/inventory/adjust', {
        warehouseId: adjWarehouseId,
        variantSku: adjSku.trim(),
        type: adjType,
        quantity: Number(adjQty),
        unitCost: Number(adjCost) || 0,
        batchNumber: adjBatch,
        reason: adjReason,
      });

      setShowAdjustModal(false);
      setAdjSku('');
      setAdjReason('');
      setSuccess(`Inventory adjusted for SKU ${adjSku}. Ledger record written (FR-3.3).`);
      fetchData();
    } catch (e) {
      setError(e.response?.data?.message || 'Adjustment failed');
    }
  }

  if (loading) return <div style={{ color: '#64748b' }}>Loading Warehouse Logistics & Inventory Ledger...</div>;

  const totalOnHand = inventory.reduce((s, i) => s + (i.onHandQuantity || 0), 0);
  const totalReserved = inventory.reduce((s, i) => s + (i.reservedQuantity || 0), 0);
  const totalAvailable = inventory.reduce((s, i) => s + (i.availableQuantity || 0), 0);
  const totalQuarantined = inventory.reduce((s, i) => s + (i.quarantinedQuantity || 0), 0);

  return (
    <div>
      {/* Top Level Metric Cards (FR-3.1, FR-3.2, FR-3.5) */}
      <div style={styles.metricsGrid}>
        <div style={styles.metricCard}>
          <span style={styles.metricLabel}>Total Physical Stock (On-Hand)</span>
          <span style={styles.metricValue}>{totalOnHand.toLocaleString()}</span>
        </div>
        <div style={styles.metricCard}>
          <span style={styles.metricLabel}>Allocated / Reserved</span>
          <span style={{ ...styles.metricValue, color: '#9333ea' }}>{totalReserved.toLocaleString()}</span>
        </div>
        <div style={styles.metricCard}>
          <span style={styles.metricLabel}>Net Available for Sale (OnHand − Reserved)</span>
          <span style={{ ...styles.metricValue, color: '#16a34a' }}>{totalAvailable.toLocaleString()}</span>
        </div>
        <div style={styles.metricCard}>
          <span style={styles.metricLabel}>Quarantined (Defective / Damaged)</span>
          <span style={{ ...styles.metricValue, color: totalQuarantined > 0 ? '#dc2626' : '#64748b' }}>
            {totalQuarantined.toLocaleString()}
          </span>
        </div>
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '24px', flexWrap: 'wrap', gap: '12px' }}>
        <div style={{ display: 'flex', gap: '8px', borderBottom: '2px solid #e2e8f0' }}>
          <button
            onClick={() => setActiveTab('inventory')}
            style={{
              padding: '12px 20px',
              border: 'none',
              cursor: 'pointer',
              fontWeight: '600',
              fontSize: '0.9rem',
              borderBottom: activeTab === 'inventory' ? '2px solid #2563eb' : '2px solid transparent',
              color: activeTab === 'inventory' ? '#2563eb' : '#64748b',
              backgroundColor: 'transparent',
            }}
          >
            🏢 Location Stock Segregation ({inventory.length})
          </button>
          <button
            onClick={() => setActiveTab('ledger')}
            style={{
              padding: '12px 20px',
              border: 'none',
              cursor: 'pointer',
              fontWeight: '600',
              fontSize: '0.9rem',
              borderBottom: activeTab === 'ledger' ? '2px solid #2563eb' : '2px solid transparent',
              color: activeTab === 'ledger' ? '#2563eb' : '#64748b',
              backgroundColor: 'transparent',
            }}
          >
            📜 Immutable Inventory Ledger ({ledger.length})
          </button>
        </div>

        <button onClick={() => setShowAdjustModal(true)} style={styles.primaryBtn}>
          + Adjust Stock / Quarantine
        </button>
      </div>

      {/* Filter Toolbar */}
      <div style={styles.filterToolbar}>
        <select
          value={selectedWarehouse}
          onChange={e => setSelectedWarehouse(e.target.value)}
          style={{ ...styles.input, width: '220px' }}
        >
          <option value="">All Warehouses</option>
          {warehouses.map(w => (
            <option key={w._id} value={w._id}>{w.name} ({w.code})</option>
          ))}
        </select>
        <input
          placeholder="Filter by SKU or Variant..."
          value={searchSku}
          onChange={e => setSearchSku(e.target.value)}
          style={{ ...styles.input, width: '240px' }}
        />
      </div>

      {error && <div style={styles.errorBanner}>{error}</div>}
      {success && <div style={styles.successBanner}>{success}</div>}

      {/* Adjustment Modal */}
      {showAdjustModal && (
        <div style={styles.modalOverlay}>
          <div style={styles.modalContent}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <h3 style={{ margin: 0, color: '#0f172a' }}>Ledger-Backed Stock Adjustment (FR-3.3)</h3>
              <button onClick={() => setShowAdjustModal(false)} style={styles.closeBtn}>✕</button>
            </div>
            <p style={{ fontSize: '0.85rem', color: '#64748b', margin: '0 0 16px 0' }}>
              Stock adjustments never directly overwrite numbers. Every alteration executes inside a transaction and writes an immutable record to the ledger.
            </p>

            <form onSubmit={handleAdjustSubmit} style={styles.formGroup}>
              <div>
                <label style={styles.label}>Warehouse *</label>
                <select
                  value={adjWarehouseId}
                  onChange={e => setAdjWarehouseId(e.target.value)}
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
                  <label style={styles.label}>SKU / Variant *</label>
                  <input
                    placeholder="e.g. ELEC-001"
                    value={adjSku}
                    onChange={e => setAdjSku(e.target.value)}
                    required
                    style={styles.input}
                  />
                </div>
                <div>
                  <label style={styles.label}>Adjustment Type</label>
                  <select
                    value={adjType}
                    onChange={e => setAdjType(e.target.value)}
                    style={styles.input}
                  >
                    <option value="IN">Stock IN (+)</option>
                    <option value="OUT">Stock OUT (-)</option>
                    <option value="ADJUSTMENT">Physical Count Reset (=)</option>
                    <option value="QUARANTINE_LOCK">Quarantine Damaged Stock</option>
                  </select>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={styles.label}>Quantity *</label>
                  <input
                    type="number"
                    min="1"
                    value={adjQty}
                    onChange={e => setAdjQty(e.target.value)}
                    required
                    style={styles.input}
                  />
                </div>
                <div>
                  <label style={styles.label}>Unit Cost</label>
                  <input
                    type="number"
                    step="0.01"
                    value={adjCost}
                    onChange={e => setAdjCost(e.target.value)}
                    style={styles.input}
                  />
                </div>
                <div>
                  <label style={styles.label}>Batch Number</label>
                  <input
                    placeholder="Batch #"
                    value={adjBatch}
                    onChange={e => setAdjBatch(e.target.value)}
                    style={styles.input}
                  />
                </div>
              </div>

              <div>
                <label style={styles.label}>Adjustment Reason / Audit Justification *</label>
                <input
                  placeholder="Cycle count discrepancy, damaged pallet, inspection hold..."
                  value={adjReason}
                  onChange={e => setAdjReason(e.target.value)}
                  required
                  style={styles.input}
                />
              </div>

              <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end', marginTop: '16px' }}>
                <button type="button" onClick={() => setShowAdjustModal(false)} style={styles.secondaryBtn}>Cancel</button>
                <button type="submit" style={styles.primaryBtn}>Commit Adjustment to Ledger</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Location Stock Segregation Table */}
      {activeTab === 'inventory' && (
        <div style={styles.card}>
          <div style={styles.tableHeader}>
            <div>
              <h3 style={{ ...styles.cardTitle, marginBottom: '4px' }}>Warehouse Stock Balances</h3>
              <span style={{ fontSize: '0.8rem', color: '#64748b' }}>
                Tracked per warehouse, variant SKU, batch number, and expiration date (FR-3.1).
              </span>
            </div>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={styles.table}>
              <thead>
                <tr>
                  <th style={styles.th}>SKU</th>
                  <th style={styles.th}>Product</th>
                  <th style={styles.th}>Warehouse</th>
                  <th style={styles.th}>On-Hand</th>
                  <th style={styles.th}>Reserved</th>
                  <th style={styles.th}>Available Stock (FR-3.2)</th>
                  <th style={styles.th}>Quarantined</th>
                  <th style={styles.th}>Batch / Expiry</th>
                </tr>
              </thead>
              <tbody>
                {inventory.length === 0 ? (
                  <tr><td colSpan="8" style={styles.emptyTd}>No stock inventory records found.</td></tr>
                ) : inventory.map(item => (
                  <tr key={item._id} style={styles.tr}>
                    <td style={{ ...styles.td, fontFamily: 'monospace', fontWeight: '700' }}>{item.variantSku}</td>
                    <td style={{ ...styles.td, fontWeight: '600', color: '#0f172a' }}>
                      {item.productId?.name || item.productId?.productName || '—'}
                    </td>
                    <td style={styles.td}>
                      <span style={styles.codeBadge}>{item.warehouseId?.code || 'Main'}</span>
                      <span style={{ fontSize: '0.8rem', color: '#64748b', marginLeft: '6px' }}>{item.warehouseId?.name}</span>
                    </td>
                    <td style={{ ...styles.td, fontWeight: '700' }}>{item.onHandQuantity}</td>
                    <td style={{ ...styles.td, color: '#9333ea', fontWeight: '600' }}>{item.reservedQuantity}</td>
                    <td style={styles.td}>
                      <span style={{
                        padding: '4px 10px',
                        borderRadius: '16px',
                        fontSize: '0.8rem',
                        fontWeight: '700',
                        backgroundColor: item.availableQuantity > 5 ? '#f0fdf4' : '#fef2f2',
                        color: item.availableQuantity > 5 ? '#16a34a' : '#dc2626',
                        border: `1px solid ${item.availableQuantity > 5 ? '#bbf7d0' : '#fecaca'}`,
                      }}>
                        {item.availableQuantity} Units
                      </span>
                    </td>
                    <td style={styles.td}>
                      {item.quarantinedQuantity > 0 ? (
                        <span style={{ color: '#dc2626', fontWeight: '700', backgroundColor: '#fee2e2', padding: '2px 8px', borderRadius: '4px', fontSize: '0.75rem' }}>
                          ⚠️ {item.quarantinedQuantity} Quarantined
                        </span>
                      ) : (
                        <span style={{ color: '#94a3b8', fontSize: '0.8rem' }}>0</span>
                      )}
                    </td>
                    <td style={{ ...styles.td, fontSize: '0.8rem', color: '#64748b' }}>
                      {item.batchNumber ? <div>Batch: <code>{item.batchNumber}</code></div> : null}
                      {item.expirationDate ? <div>Exp: {new Date(item.expirationDate).toLocaleDateString()}</div> : null}
                      {!item.batchNumber && !item.expirationDate ? '—' : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Immutable Transaction Ledger Table (FR-3.3) */}
      {activeTab === 'ledger' && (
        <div style={styles.card}>
          <div style={styles.tableHeader}>
            <div>
              <h3 style={{ ...styles.cardTitle, marginBottom: '4px' }}>Immutable Transaction Ledger (FR-3.3)</h3>
              <span style={{ fontSize: '0.8rem', color: '#64748b' }}>
                Audit-guarded historical ledger of every stock modification across warehouses.
              </span>
            </div>
          </div>

          <div style={{ overflowX: 'auto' }}>
            <table style={styles.table}>
              <thead>
                <tr>
                  <th style={styles.th}>Timestamp</th>
                  <th style={styles.th}>SKU</th>
                  <th style={styles.th}>Warehouse</th>
                  <th style={styles.th}>Transaction Type</th>
                  <th style={styles.th}>Delta (Change)</th>
                  <th style={styles.th}>Resulting On-Hand</th>
                  <th style={styles.th}>Unit Cost</th>
                  <th style={styles.th}>Reference Document</th>
                  <th style={styles.th}>Performed By</th>
                  <th style={styles.th}>Notes</th>
                </tr>
              </thead>
              <tbody>
                {ledger.length === 0 ? (
                  <tr><td colSpan="10" style={styles.emptyTd}>No ledger transactions recorded yet.</td></tr>
                ) : ledger.map(entry => {
                  const tb = TRANSACTION_BADGES[entry.transactionType] || { bg: '#f1f5f9', color: '#475569', label: entry.transactionType };
                  const isPositive = entry.quantityChange > 0;
                  return (
                    <tr key={entry._id} style={styles.tr}>
                      <td style={{ ...styles.td, fontSize: '0.8rem', color: '#64748b' }}>
                        {new Date(entry.createdAt).toLocaleString()}
                      </td>
                      <td style={{ ...styles.td, fontFamily: 'monospace', fontWeight: '700' }}>{entry.variantSku}</td>
                      <td style={styles.td}><span style={styles.codeBadge}>{entry.warehouseId?.code || 'Main'}</span></td>
                      <td style={styles.td}>
                        <span style={{
                          padding: '3px 8px',
                          borderRadius: '12px',
                          fontSize: '0.75rem',
                          fontWeight: '700',
                          backgroundColor: tb.bg,
                          color: tb.color,
                        }}>
                          {tb.label}
                        </span>
                      </td>
                      <td style={{
                        ...styles.td,
                        fontWeight: '700',
                        color: isPositive ? '#16a34a' : '#dc2626',
                      }}>
                        {isPositive ? `+${entry.quantityChange}` : entry.quantityChange}
                      </td>
                      <td style={{ ...styles.td, fontWeight: '700' }}>{entry.resultingOnHand}</td>
                      <td style={styles.td}>{formatPrice(entry.unitCost)}</td>
                      <td style={styles.td}>
                        {entry.referenceDocumentType ? (
                          <span style={styles.docBadge}>{entry.referenceDocumentType}</span>
                        ) : '—'}
                      </td>
                      <td style={styles.td}>{entry.performedBy?.name || 'System'}</td>
                      <td style={{ ...styles.td, fontSize: '0.8rem', color: '#64748b' }}>{entry.notes || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

const styles = {
  metricsGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '20px', marginBottom: '28px' },
  metricCard: { backgroundColor: '#ffffff', padding: '20px 24px', borderRadius: '12px', border: '1px solid #e2e8f0', boxShadow: '0 1px 3px rgba(0,0,0,0.05)', display: 'flex', flexDirection: 'column', gap: '4px' },
  metricLabel: { fontSize: '0.8rem', color: '#64748b', fontWeight: '500' },
  metricValue: { fontSize: '1.75rem', fontWeight: '800', color: '#0f172a' },
  filterToolbar: { display: 'flex', gap: '12px', marginBottom: '16px', flexWrap: 'wrap' },
  card: { backgroundColor: '#ffffff', borderRadius: '12px', padding: '24px', border: '1px solid #e2e8f0', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' },
  cardTitle: { margin: '0 0 8px 0', fontSize: '1.1rem', fontWeight: '700', color: '#0f172a' },
  formGroup: { display: 'flex', flexDirection: 'column', gap: '12px' },
  label: { fontSize: '0.75rem', fontWeight: '600', color: '#475569', marginBottom: '4px', display: 'block' },
  input: { padding: '10px 14px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.9rem', boxSizing: 'border-box', width: '100%', backgroundColor: '#f8fafc' },
  primaryBtn: { padding: '10px 18px', backgroundColor: '#2563eb', color: '#ffffff', border: 'none', borderRadius: '8px', fontWeight: '600', fontSize: '0.9rem', cursor: 'pointer' },
  secondaryBtn: { padding: '10px 18px', backgroundColor: '#e2e8f0', color: '#334155', border: 'none', borderRadius: '8px', fontWeight: '600', fontSize: '0.9rem', cursor: 'pointer' },
  closeBtn: { border: 'none', background: 'transparent', fontSize: '1.2rem', cursor: 'pointer', color: '#64748b' },
  tableHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' },
  table: { width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.9rem' },
  th: { padding: '12px 16px', backgroundColor: '#f8fafc', color: '#64748b', fontWeight: '600', borderBottom: '1px solid #e2e8f0' },
  td: { padding: '14px 16px', borderBottom: '1px solid #f1f5f9', color: '#334155' },
  tr: { transition: 'background-color 0.15s' },
  emptyTd: { padding: '24px', textAlign: 'center', color: '#94a3b8' },
  codeBadge: { backgroundColor: '#e0f2fe', color: '#0369a1', padding: '2px 8px', borderRadius: '4px', fontSize: '0.75rem', fontWeight: '700', fontFamily: 'monospace' },
  docBadge: { backgroundColor: '#f1f5f9', color: '#475569', padding: '2px 6px', borderRadius: '4px', fontSize: '0.7rem', fontWeight: '700' },
  modalOverlay: { position: 'fixed', inset: 0, backgroundColor: 'rgba(15,23,42,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 },
  modalContent: { backgroundColor: '#ffffff', borderRadius: '12px', padding: '28px', width: '92%', maxWidth: '600px', maxHeight: '90vh', overflowY: 'auto' },
  errorBanner: { padding: '10px 14px', backgroundColor: '#fef2f2', color: '#dc2626', borderRadius: '8px', marginBottom: '16px', fontSize: '0.9rem' },
  successBanner: { padding: '10px 14px', backgroundColor: '#f0fdf4', color: '#16a34a', borderRadius: '8px', marginBottom: '16px', fontSize: '0.9rem' },
};
