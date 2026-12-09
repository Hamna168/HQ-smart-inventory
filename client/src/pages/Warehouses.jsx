import { useState, useEffect } from 'react';
import { api } from '../api';

export default function Warehouses() {
  const [warehouses, setWarehouses] = useState([]);
  const [transfers, setTransfers] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);

  // New Warehouse Form
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [address, setAddress] = useState('');

  // Transfer Form
  const [selectedProduct, setSelectedProduct] = useState('');
  const [fromWarehouse, setFromWarehouse] = useState('');
  const [toWarehouse, setToWarehouse] = useState('');
  const [transferQty, setTransferQty] = useState('');
  const [transferNote, setTransferNote] = useState('');

  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function fetchData() {
    try {
      const [whRes, trfRes, prodRes] = await Promise.all([
        api.get('/warehouses'),
        api.get('/warehouses/transfers'),
        api.get('/products')
      ]);
      setWarehouses(whRes.data);
      setTransfers(trfRes.data);
      setProducts(prodRes.data);

      if (whRes.data.length >= 2) {
        setFromWarehouse(whRes.data[0]._id);
        setToWarehouse(whRes.data[1]._id);
      }
      if (prodRes.data.length > 0) {
        setSelectedProduct(prodRes.data[0]._id);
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

  async function handleCreateWarehouse(e) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      const { data } = await api.post('/warehouses', { name, code, address });
      setWarehouses([...warehouses, data]);
      setName('');
      setCode('');
      setAddress('');
      setSuccess('Warehouse location added!');
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to create warehouse');
    }
  }

  async function handleTransferStock(e) {
    e.preventDefault();
    if (fromWarehouse === toWarehouse) {
      setError('Origin and destination warehouses must be different');
      return;
    }
    setError('');
    setSuccess('');

    try {
      const { data } = await api.post('/warehouses/transfer', {
        productId: selectedProduct,
        fromWarehouseId: fromWarehouse,
        toWarehouseId: toWarehouse,
        quantity: Number(transferQty),
        note: transferNote
      });

      setTransfers([data, ...transfers]);
      setTransferQty('');
      setTransferNote('');
      setSuccess(`Stock transferred successfully! Ref: ${data.transferNumber}`);
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Transfer failed');
    }
  }

  if (loading) return <div style={{ color: '#64748b' }}>Loading Warehouse Locations...</div>;

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '360px 1fr', gap: '32px' }}>
      {/* Forms Column */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
        {/* Create Warehouse Card */}
        <div style={styles.card}>
          <h3 style={styles.cardTitle}>Add Warehouse Branch</h3>
          <form onSubmit={handleCreateWarehouse} style={styles.formGroup}>
            <input
              type="text"
              placeholder="Warehouse Name (e.g. East Branch)"
              value={name}
              onChange={e => setName(e.target.value)}
              required
              style={styles.input}
            />
            <input
              type="text"
              placeholder="Branch Code (e.g. WH-EAST)"
              value={code}
              onChange={e => setCode(e.target.value)}
              required
              style={styles.input}
            />
            <input
              type="text"
              placeholder="Address / Location"
              value={address}
              onChange={e => setAddress(e.target.value)}
              style={styles.input}
            />
            <button type="submit" style={styles.secondaryBtn}>Create Location</button>
          </form>
        </div>

        {/* Stock Transfer Card */}
        <div style={styles.card}>
          <h3 style={styles.cardTitle}>Inter-Warehouse Transfer</h3>
          <form onSubmit={handleTransferStock} style={styles.formGroup}>
            <div>
              <label style={styles.label}>Product</label>
              <select
                value={selectedProduct}
                onChange={e => setSelectedProduct(e.target.value)}
                required
                style={styles.input}
              >
                {products.map(p => (
                  <option key={p._id} value={p._id}>{p.name} ({p.sku}) - Available: {p.stockQuantity}</option>
                ))}
              </select>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div>
                <label style={styles.label}>From</label>
                <select
                  value={fromWarehouse}
                  onChange={e => setFromWarehouse(e.target.value)}
                  required
                  style={styles.input}
                >
                  {warehouses.map(w => (
                    <option key={w._id} value={w._id}>{w.code}</option>
                  ))}
                </select>
              </div>
              <div>
                <label style={styles.label}>To</label>
                <select
                  value={toWarehouse}
                  onChange={e => setToWarehouse(e.target.value)}
                  required
                  style={styles.input}
                >
                  {warehouses.map(w => (
                    <option key={w._id} value={w._id}>{w.code}</option>
                  ))}
                </select>
              </div>
            </div>

            <input
              type="number"
              placeholder="Transfer Quantity"
              value={transferQty}
              onChange={e => setTransferQty(e.target.value)}
              required
              style={styles.input}
            />
            <input
              type="text"
              placeholder="Reason / Reference Note"
              value={transferNote}
              onChange={e => setTransferNote(e.target.value)}
              style={styles.input}
            />
            <button type="submit" style={styles.primaryBtn}>Initiate Transfer</button>
          </form>
          {error && <div style={styles.errorBanner}>{error}</div>}
          {success && <div style={styles.successBanner}>{success}</div>}
        </div>
      </div>

      {/* Main Content Column */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '32px' }}>
        {/* Active Locations Grid */}
        <div style={styles.card}>
          <h3 style={styles.cardTitle}>Warehouse Locations ({warehouses.length})</h3>
          <div style={styles.locationGrid}>
            {warehouses.map(w => (
              <div key={w._id} style={styles.locationCard}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={styles.codeBadge}>{w.code}</span>
                  {w.isMain && <span style={styles.mainBadge}>Main Hub</span>}
                </div>
                <div style={{ fontWeight: '700', fontSize: '1.05rem', color: '#0f172a', marginTop: '8px' }}>{w.name}</div>
                <div style={{ fontSize: '0.85rem', color: '#64748b', marginTop: '4px' }}>{w.address || 'No address provided'}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Transfer History Table */}
        <div style={styles.card}>
          <div style={styles.tableHeader}>
            <h3 style={styles.cardTitle}>Inter-Warehouse Transfer Audit Log</h3>
            <span style={styles.badge}>{transfers.length} Transfers</span>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={styles.table}>
              <thead>
                <tr>
                  <th style={styles.th}>Ref No.</th>
                  <th style={styles.th}>Product</th>
                  <th style={styles.th}>From</th>
                  <th style={styles.th}>To</th>
                  <th style={styles.th}>Qty</th>
                  <th style={styles.th}>Transferred By</th>
                </tr>
              </thead>
              <tbody>
                {transfers.length === 0 ? (
                  <tr>
                    <td colSpan="6" style={styles.emptyTd}>No stock transfers logged yet.</td>
                  </tr>
                ) : (
                  transfers.map(t => (
                    <tr key={t._id} style={styles.tr}>
                      <td style={{ ...styles.td, fontFamily: 'monospace', fontWeight: '700' }}>{t.transferNumber}</td>
                      <td style={{ ...styles.td, fontWeight: '600' }}>{t.product?.name || 'N/A'}</td>
                      <td style={styles.td}><span style={styles.codeBadge}>{t.fromWarehouse?.code || 'N/A'}</span></td>
                      <td style={styles.td}><span style={styles.codeBadge}>{t.toWarehouse?.code || 'N/A'}</span></td>
                      <td style={{ ...styles.td, fontWeight: '700', color: '#2563eb' }}>{t.quantity}</td>
                      <td style={styles.td}>{t.transferredBy?.name || 'User'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

const styles = {
  card: {
    backgroundColor: '#ffffff',
    borderRadius: '12px',
    padding: '24px',
    border: '1px solid #e2e8f0',
    boxShadow: '0 1px 3px rgba(0, 0, 0, 0.05)'
  },
  cardTitle: {
    margin: '0 0 16px 0',
    fontSize: '1.1rem',
    fontWeight: '700',
    color: '#0f172a'
  },
  label: {
    fontSize: '0.8rem',
    fontWeight: '600',
    color: '#475569',
    marginBottom: '4px',
    display: 'block'
  },
  formGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px'
  },
  input: {
    padding: '10px 14px',
    borderRadius: '8px',
    border: '1px solid #cbd5e1',
    fontSize: '0.9rem',
    outline: 'none',
    boxSizing: 'border-box',
    width: '100%',
    backgroundColor: '#f8fafc'
  },
  primaryBtn: {
    padding: '10px 16px',
    backgroundColor: '#2563eb',
    color: '#ffffff',
    border: 'none',
    borderRadius: '8px',
    fontWeight: '600',
    fontSize: '0.9rem',
    cursor: 'pointer'
  },
  secondaryBtn: {
    padding: '10px 16px',
    backgroundColor: '#0f172a',
    color: '#ffffff',
    border: 'none',
    borderRadius: '8px',
    fontWeight: '600',
    fontSize: '0.9rem',
    cursor: 'pointer'
  },
  locationGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
    gap: '16px'
  },
  locationCard: {
    backgroundColor: '#f8fafc',
    padding: '16px',
    borderRadius: '10px',
    border: '1px solid #cbd5e1'
  },
  codeBadge: {
    backgroundColor: '#e0f2fe',
    color: '#0369a1',
    padding: '2px 8px',
    borderRadius: '4px',
    fontSize: '0.75rem',
    fontWeight: '700',
    fontFamily: 'monospace'
  },
  mainBadge: {
    backgroundColor: '#f0fdf4',
    color: '#16a34a',
    padding: '2px 8px',
    borderRadius: '4px',
    fontSize: '0.75rem',
    fontWeight: '700'
  },
  tableHeader: {
    display: 'flex',
    justify: 'space-between',
    alignItems: 'center',
    marginBottom: '16px'
  },
  badge: {
    fontSize: '0.75rem',
    padding: '4px 10px',
    backgroundColor: '#f1f5f9',
    color: '#475569',
    borderRadius: '20px',
    fontWeight: '600'
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse',
    textAlign: 'left',
    fontSize: '0.9rem'
  },
  th: {
    padding: '12px 16px',
    backgroundColor: '#f8fafc',
    color: '#64748b',
    fontWeight: '600',
    borderBottom: '1px solid #e2e8f0'
  },
  td: {
    padding: '14px 16px',
    borderBottom: '1px solid #f1f5f9',
    color: '#334155'
  },
  tr: {
    transition: 'background-color 0.15s'
  },
  emptyTd: {
    padding: '24px',
    textAlign: 'center',
    color: '#94a3b8'
  },
  errorBanner: {
    marginTop: '12px',
    padding: '10px',
    backgroundColor: '#fef2f2',
    color: '#dc2626',
    borderRadius: '6px',
    fontSize: '0.85rem'
  },
  successBanner: {
    marginTop: '12px',
    padding: '10px',
    backgroundColor: '#f0fdf4',
    color: '#16a34a',
    borderRadius: '6px',
    fontSize: '0.85rem'
  }
};