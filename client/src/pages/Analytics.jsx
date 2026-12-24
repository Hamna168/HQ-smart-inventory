import { useState, useEffect } from 'react';
import { api } from '../api';
import { useCurrency } from '../context/CurrencyContext';

export default function Analytics({ onNavigate }) {
  const { formatPrice } = useCurrency();
  const [insights, setInsights] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Reorder Now modal state
  const [modalItem, setModalItem] = useState(null);
  const [vendorLoading, setVendorLoading] = useState(false);
  const [detectedVendor, setDetectedVendor] = useState(null);
  const [selectedSupplierId, setSelectedSupplierId] = useState('');
  const [orderQty, setOrderQty] = useState('');
  const [unitCost, setUnitCost] = useState('0');
  const [submitting, setSubmitting] = useState(false);

  async function fetchInsights() {
    try {
      const [insRes, supRes] = await Promise.all([
        api.get('/analytics/reorder-insights'),
        api.get('/suppliers').catch(() => ({ data: [] })),
      ]);
      setInsights(Array.isArray(insRes.data) ? insRes.data : []);
      const supList = Array.isArray(supRes.data) ? supRes.data : (supRes.data?.suppliers || []);
      setSuppliers(supList);
    } catch (err) {
      console.error(err);
      setError('Failed to load reorder insights.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchInsights();
  }, []);

  async function openReorderModal(item) {
    setError('');
    setSuccess('');
    setModalItem(item);
    setDetectedVendor(null);
    setSelectedSupplierId('');
    const defaultQty = item.recommendedReorderQty > 0 ? item.recommendedReorderQty : 10;
    setOrderQty(String(defaultQty));
    setUnitCost(String(Number(item.unitCost) || 0));
    setVendorLoading(true);

    try {
      const { data } = await api.get(`/analytics/product-vendor/${encodeURIComponent(item.sku)}`);
      if (data?.previousVendor) {
        setDetectedVendor(data.previousVendor);
        setSelectedSupplierId(data.previousVendor._id);
      } else if (suppliers.length > 0) {
        setSelectedSupplierId(suppliers[0]._id);
      }
      if (data?.lastUnitCost !== null && data?.lastUnitCost !== undefined) {
        setUnitCost(String(data.lastUnitCost));
      }
    } catch {
      if (suppliers.length > 0) {
        setSelectedSupplierId(suppliers[0]._id);
      }
    } finally {
      setVendorLoading(false);
    }
  }

  async function handleConfirmOrder(e) {
    e.preventDefault();
    if (!modalItem) return;
    const qty = Number(orderQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      setError('Please enter a valid positive quantity.');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const { data } = await api.post('/reorder/create-po', {
        productId: modalItem._id,
        variantSku: modalItem.sku,
        productName: modalItem.name,
        quantity: Math.round(qty),
        unitCost: Number(unitCost) || 0,
        supplierId: selectedSupplierId || undefined,
      });

      setModalItem(null);
      setSuccess(data.message || `Purchase Order ${data.po?.poNumber} created successfully!`);
      fetchInsights();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to place reorder Purchase Order.');
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <div style={{ color: '#64748b' }}>Analyzing Sales Velocity &amp; Reorder Recommendations...</div>;

  const totalReorderCost = insights.reduce((acc, item) => acc + (Number(item.estimatedReorderCost) || 0), 0);
  const criticalItems = insights.filter(item => item.status === 'CRITICAL_LOW').length;
  const estModalTotal = (Number(orderQty) || 0) * (Number(unitCost) || 0);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {error && (
        <div style={{ padding: '12px 16px', background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: '8px', color: '#991b1b', fontSize: '0.88rem' }}>
          {error}
        </div>
      )}
      {success && (
        <div style={{ padding: '12px 16px', background: '#f0fdf4', border: '1px solid #86efac', borderRadius: '8px', color: '#166534', fontSize: '0.88rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <span>{success}</span>
          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('procurement')}
              style={{ padding: '6px 12px', background: '#16a34a', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}
            >
              Open Procurement &amp; GRN →
            </button>
          )}
        </div>
      )}

      {/* Metrics Row */}
      <div style={styles.metricsGrid}>
        <div style={styles.metricCard}>
          <span style={styles.metricLabel}>Total Reorder Recommendations</span>
          <span style={styles.metricValue}>{insights.filter(i => i.recommendedReorderQty > 0).length} Items</span>
        </div>
        <div style={styles.metricCard}>
          <span style={styles.metricLabel}>Est. Total Restock Capital Required</span>
          <span style={{ ...styles.metricValue, color: '#2563eb' }}>{formatPrice(totalReorderCost)}</span>
        </div>
        <div style={styles.metricCard}>
          <span style={styles.metricLabel}>Critical Restock Urgent</span>
          <span style={{ ...styles.metricValue, color: criticalItems > 0 ? '#dc2626' : '#16a34a' }}>
            {criticalItems} Items
          </span>
        </div>
      </div>

      {/* Main Table Card */}
      <div style={styles.card}>
        <div style={styles.tableHeader}>
          <div>
            <h3 style={styles.cardTitle}>Reorder Intelligence</h3>
            <span style={{ fontSize: '0.8rem', color: '#64748b' }}>Predictive Stock Out Runout Estimates (Based on 30-Day Sales Velocity)</span>
          </div>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>SKU</th>
                <th style={styles.th}>Product Name</th>
                <th style={styles.th}>Current Stock</th>
                <th style={styles.th}>30d Sales</th>
                <th style={styles.th}>Daily Rate</th>
                <th style={styles.th}>Runout Est.</th>
                <th style={styles.th}>Reorder Qty</th>
                <th style={styles.th}>Est. Restock Cost</th>
                <th style={styles.th}>Health Status</th>
                <th style={styles.th}>Action</th>
              </tr>
            </thead>
            <tbody>
              {insights.map(item => {
                const isCritical = item.status === 'CRITICAL_LOW';
                const isWarning = item.status === 'WARNING_RUNOUT_SOON';
                return (
                  <tr key={item._id} style={styles.tr}>
                    <td style={{ ...styles.td, fontFamily: 'monospace', fontWeight: '600' }}>{item.sku}</td>
                    <td style={{ ...styles.td, fontWeight: '600', color: '#0f172a' }}>{item.name}</td>
                    <td style={{ ...styles.td, fontWeight: '700' }}>{item.currentStock}</td>
                    <td style={styles.td}>{item.unitsSold30Days} units</td>
                    <td style={styles.td}>{item.avgDailySales} / day</td>
                    <td style={{ ...styles.td, fontWeight: '600', color: isCritical ? '#dc2626' : '#334155' }}>
                      {item.daysOfStockLeft}
                    </td>
                    <td style={{ ...styles.td, fontWeight: '800', color: item.recommendedReorderQty > 0 ? '#2563eb' : '#64748b' }}>
                      +{item.recommendedReorderQty}
                    </td>
                    <td style={{ ...styles.td, fontWeight: '600' }}>
                      {formatPrice(item.estimatedReorderCost)}
                    </td>
                    <td style={styles.td}>
                      <span style={{
                        ...styles.statusBadge,
                        backgroundColor: isCritical ? '#fef2f2' : isWarning ? '#fffbeb' : '#f0fdf4',
                        color: isCritical ? '#dc2626' : isWarning ? '#b45309' : '#16a34a',
                      }}>
                        {isCritical ? '⚠️ Critical Low' : isWarning ? '⚡ Low Days Remaining' : '✓ Stock Healthy'}
                      </span>
                    </td>
                    <td style={styles.td}>
                      <button
                        type="button"
                        onClick={() => openReorderModal(item)}
                        style={{
                          padding: '6px 12px',
                          backgroundColor: isCritical ? '#dc2626' : '#2563eb',
                          color: '#fff',
                          border: 'none',
                          borderRadius: '6px',
                          fontWeight: 700,
                          fontSize: '0.78rem',
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        Reorder Now
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Reorder Now Modal */}
      {modalItem && (
        <div style={styles.modalOverlay}>
          <div style={styles.modal}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '14px' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 800, color: '#0f172a' }}>
                  Place Quick Reorder PO
                </h3>
                <div style={{ fontSize: '0.82rem', color: '#64748b', marginTop: '2px' }}>
                  {modalItem.name} (<code>{modalItem.sku}</code>)
                </div>
              </div>
              <button type="button" onClick={() => setModalItem(null)} style={{ background: 'none', border: 'none', fontSize: '1.2rem', cursor: 'pointer', color: '#64748b' }}>✕</button>
            </div>

            <form onSubmit={handleConfirmOrder} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ padding: '12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
                <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>
                  Supplier / Vendor
                </div>
                {vendorLoading ? (
                  <div style={{ fontSize: '0.86rem', color: '#64748b', marginTop: '4px' }}>Detecting previous vendor...</div>
                ) : detectedVendor ? (
                  <div style={{ fontSize: '0.95rem', fontWeight: 700, color: '#0f172a', marginTop: '4px' }}>
                    {detectedVendor.companyName}
                    <span style={{ marginLeft: '8px', fontSize: '0.72rem', fontWeight: 600, color: '#15803d', background: '#dcfce7', padding: '2px 7px', borderRadius: '9999px' }}>
                      Previous Vendor
                    </span>
                  </div>
                ) : (
                  <select
                    value={selectedSupplierId}
                    onChange={(e) => setSelectedSupplierId(e.target.value)}
                    required
                    style={{ ...styles.input, marginTop: '6px' }}
                  >
                    <option value="">Select Supplier</option>
                    {suppliers.map(s => (
                      <option key={s._id} value={s._id}>{s.companyName}</option>
                    ))}
                  </select>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <div>
                  <label style={styles.label}>Quantity to Order (Units / Sets)</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={orderQty}
                    onChange={(e) => setOrderQty(e.target.value)}
                    style={styles.input}
                  />
                </div>
                <div>
                  <label style={styles.label}>Unit Cost (PKR)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    value={unitCost}
                    onChange={(e) => setUnitCost(e.target.value)}
                    style={styles.input}
                  />
                </div>
              </div>

              <div style={{ padding: '12px', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: '0.84rem', fontWeight: 600, color: '#1e40af' }}>Estimated Total Cost</span>
                <strong style={{ fontSize: '1.15rem', color: '#1e3a8a' }}>{formatPrice(estModalTotal)}</strong>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '4px' }}>
                <button
                  type="button"
                  onClick={() => setModalItem(null)}
                  disabled={submitting}
                  style={{ padding: '9px 16px', background: '#f1f5f9', color: '#334155', border: '1px solid #cbd5e1', borderRadius: '8px', fontWeight: 600, cursor: 'pointer' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || vendorLoading}
                  style={{ padding: '9px 18px', background: '#dc2626', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 700, cursor: 'pointer' }}
                >
                  {submitting ? 'Placing Order...' : 'Confirm & Place Order'}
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
  metricsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
    gap: '20px',
  },
  metricCard: {
    backgroundColor: '#ffffff',
    padding: '20px 24px',
    borderRadius: '12px',
    border: '1px solid #e2e8f0',
    boxShadow: '0 1px 3px rgba(0, 0, 0, 0.05)',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  },
  metricLabel: {
    fontSize: '0.85rem',
    color: '#64748b',
    fontWeight: '500',
  },
  metricValue: {
    fontSize: '1.75rem',
    fontWeight: '800',
    color: '#0f172a',
  },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: '12px',
    padding: '24px',
    border: '1px solid #e2e8f0',
    boxShadow: '0 1px 3px rgba(0, 0, 0, 0.05)',
  },
  cardTitle: {
    margin: '0',
    fontSize: '1.1rem',
    fontWeight: '700',
    color: '#0f172a',
  },
  tableHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: '20px',
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse',
    textAlign: 'left',
    fontSize: '0.9rem',
  },
  th: {
    padding: '12px 16px',
    backgroundColor: '#f8fafc',
    color: '#64748b',
    fontWeight: '600',
    borderBottom: '1px solid #e2e8f0',
    whiteSpace: 'nowrap',
  },
  td: {
    padding: '14px 16px',
    borderBottom: '1px solid #f1f5f9',
    color: '#334155',
  },
  tr: {
    transition: 'background-color 0.15s',
  },
  statusBadge: {
    padding: '4px 10px',
    borderRadius: '20px',
    fontSize: '0.75rem',
    fontWeight: '700',
    display: 'inline-block',
    whiteSpace: 'nowrap',
  },
  modalOverlay: {
    position: 'fixed',
    inset: 0,
    zIndex: 100,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '16px',
  },
  modal: {
    backgroundColor: '#fff',
    borderRadius: '12px',
    padding: '24px',
    width: '100%',
    maxWidth: '480px',
    boxShadow: '0 20px 50px rgba(0,0,0,0.22)',
  },
  label: {
    display: 'block',
    fontSize: '0.8rem',
    fontWeight: 600,
    color: '#475569',
    marginBottom: '5px',
  },
  input: {
    width: '100%',
    boxSizing: 'border-box',
    padding: '9px 12px',
    border: '1px solid #cbd5e1',
    borderRadius: '8px',
    fontSize: '0.9rem',
  },
};
