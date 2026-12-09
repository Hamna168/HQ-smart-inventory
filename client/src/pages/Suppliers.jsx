import { useState, useEffect } from 'react';
import { api } from '../api';

export default function Suppliers() {
  const [suppliers, setSuppliers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Form State
  const [companyName, setCompanyName] = useState('');
  const [contactName, setContactName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [paymentTermsDays, setPaymentTermsDays] = useState('30');
  const [notes, setNotes] = useState('');

  async function fetchSuppliers() {
    try {
      const { data } = await api.get('/suppliers/all');
      setSuppliers(data);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchSuppliers();
  }, []);

  async function handleCreate(e) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      const { data } = await api.post('/suppliers', {
        companyName,
        contactName,
        email,
        phone,
        address,
        currency,
        paymentTermsDays: Number(paymentTermsDays) || 30,
        notes,
      });
      setSuppliers([data, ...suppliers]);
      setCompanyName('');
      setContactName('');
      setEmail('');
      setPhone('');
      setAddress('');
      setNotes('');
      setSuccess(`Supplier "${data.companyName}" added successfully.`);
    } catch (e) {
      setError(e.response?.data?.message || 'Failed to create supplier');
    }
  }

  async function toggleStatus(supplier) {
    try {
      const { data } = await api.patch(`/suppliers/${supplier._id}/status`);
      setSuppliers(suppliers.map(s => s._id === data._id ? data : s));
    } catch (e) {
      setError(e.response?.data?.message || 'Status toggle failed');
    }
  }

  if (loading) return <div style={{ color: '#64748b' }}>Loading Vendor Network...</div>;

  return (
    <div>
      <div style={styles.metricsGrid}>
        <div style={styles.metricCard}>
          <span style={styles.metricLabel}>Total Vendors</span>
          <span style={styles.metricValue}>{suppliers.length}</span>
        </div>
        <div style={styles.metricCard}>
          <span style={styles.metricLabel}>Active Suppliers</span>
          <span style={{ ...styles.metricValue, color: '#16a34a' }}>
            {suppliers.filter(s => s.isActive).length}
          </span>
        </div>
        <div style={styles.metricCard}>
          <span style={styles.metricLabel}>Settlement Currencies</span>
          <span style={{ ...styles.metricValue, color: '#2563eb' }}>
            {new Set(suppliers.map(s => s.currency)).size}
          </span>
        </div>
      </div>

      <div style={styles.gridContainer}>
        {/* Add Vendor Form */}
        <div style={styles.card}>
          <h3 style={styles.cardTitle}>Add Global Vendor</h3>
          <form onSubmit={handleCreate} style={styles.formGroup}>
            <input
              placeholder="Company / Vendor Name *"
              value={companyName}
              onChange={e => setCompanyName(e.target.value)}
              required
              style={styles.input}
            />
            <input
              placeholder="Contact Person"
              value={contactName}
              onChange={e => setContactName(e.target.value)}
              style={styles.input}
            />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <input
                type="email"
                placeholder="Email Address"
                value={email}
                onChange={e => setEmail(e.target.value)}
                style={styles.input}
              />
              <input
                placeholder="Phone Number"
                value={phone}
                onChange={e => setPhone(e.target.value)}
                style={styles.input}
              />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
              <div>
                <label style={styles.label}>Settlement Currency</label>
                <select
                  value={currency}
                  onChange={e => setCurrency(e.target.value)}
                  style={styles.input}
                >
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
                <label style={styles.label}>Payment Terms</label>
                <input
                  type="number"
                  placeholder="Terms (Days)"
                  value={paymentTermsDays}
                  onChange={e => setPaymentTermsDays(e.target.value)}
                  style={styles.input}
                />
              </div>
            </div>
            <input
              placeholder="Warehouse / Office Address"
              value={address}
              onChange={e => setAddress(e.target.value)}
              style={styles.input}
            />
            <textarea
              placeholder="Notes or Contract Terms (optional)"
              value={notes}
              onChange={e => setNotes(e.target.value)}
              style={{ ...styles.input, minHeight: '60px', resize: 'vertical' }}
            />
            <button type="submit" style={styles.primaryBtn}>Create Vendor Profile</button>
          </form>
          {error && <div style={styles.errorBanner}>{error}</div>}
          {success && <div style={styles.successBanner}>{success}</div>}
        </div>

        {/* Vendors List */}
        <div style={styles.card}>
          <div style={styles.tableHeader}>
            <h3 style={styles.cardTitle}>Vendor Directory ({suppliers.length})</h3>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={styles.table}>
              <thead>
                <tr>
                  <th style={styles.th}>Company</th>
                  <th style={styles.th}>Contact</th>
                  <th style={styles.th}>Email & Phone</th>
                  <th style={styles.th}>Currency</th>
                  <th style={styles.th}>Terms</th>
                  <th style={styles.th}>Status</th>
                  <th style={styles.th}>Action</th>
                </tr>
              </thead>
              <tbody>
                {suppliers.length === 0 ? (
                  <tr><td colSpan="7" style={styles.emptyTd}>No vendors registered yet.</td></tr>
                ) : suppliers.map(s => (
                  <tr key={s._id} style={styles.tr}>
                    <td style={{ ...styles.td, fontWeight: '700', color: '#0f172a' }}>{s.companyName}</td>
                    <td style={styles.td}>{s.contactName || '—'}</td>
                    <td style={styles.td}>
                      <div style={{ fontSize: '0.85rem' }}>{s.email || '—'}</div>
                      <div style={{ fontSize: '0.75rem', color: '#64748b' }}>{s.phone}</div>
                    </td>
                    <td style={styles.td}>
                      <span style={styles.currencyBadge}>{s.currency}</span>
                    </td>
                    <td style={styles.td}>Net {s.paymentTermsDays || 30}d</td>
                    <td style={styles.td}>
                      <span style={{
                        padding: '3px 8px',
                        borderRadius: '12px',
                        fontSize: '0.75rem',
                        fontWeight: '700',
                        backgroundColor: s.isActive ? '#f0fdf4' : '#f1f5f9',
                        color: s.isActive ? '#16a34a' : '#64748b',
                      }}>
                        {s.isActive ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td style={styles.td}>
                      <button
                        onClick={() => toggleStatus(s)}
                        style={{
                          padding: '4px 10px',
                          borderRadius: '6px',
                          border: 'none',
                          cursor: 'pointer',
                          fontWeight: '600',
                          fontSize: '0.75rem',
                          backgroundColor: s.isActive ? '#fee2e2' : '#e0f2fe',
                          color: s.isActive ? '#dc2626' : '#0369a1',
                        }}
                      >
                        {s.isActive ? 'Deactivate' : 'Activate'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

const styles = {
  metricsGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '20px', marginBottom: '32px' },
  metricCard: { backgroundColor: '#ffffff', padding: '20px 24px', borderRadius: '12px', border: '1px solid #e2e8f0', boxShadow: '0 1px 3px rgba(0,0,0,0.05)', display: 'flex', flexDirection: 'column', gap: '4px' },
  metricLabel: { fontSize: '0.85rem', color: '#64748b', fontWeight: '500' },
  metricValue: { fontSize: '1.75rem', fontWeight: '800', color: '#0f172a' },
  gridContainer: { display: 'grid', gridTemplateColumns: '360px 1fr', gap: '32px' },
  card: { backgroundColor: '#ffffff', borderRadius: '12px', padding: '24px', border: '1px solid #e2e8f0', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' },
  cardTitle: { margin: '0 0 16px 0', fontSize: '1.1rem', fontWeight: '700', color: '#0f172a' },
  formGroup: { display: 'flex', flexDirection: 'column', gap: '12px' },
  label: { fontSize: '0.75rem', fontWeight: '600', color: '#475569', marginBottom: '4px', display: 'block' },
  input: { padding: '10px 14px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.9rem', boxSizing: 'border-box', width: '100%', backgroundColor: '#f8fafc' },
  primaryBtn: { padding: '10px 16px', backgroundColor: '#2563eb', color: '#ffffff', border: 'none', borderRadius: '8px', fontWeight: '600', fontSize: '0.9rem', cursor: 'pointer' },
  tableHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' },
  table: { width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.9rem' },
  th: { padding: '12px 16px', backgroundColor: '#f8fafc', color: '#64748b', fontWeight: '600', borderBottom: '1px solid #e2e8f0' },
  td: { padding: '14px 16px', borderBottom: '1px solid #f1f5f9', color: '#334155' },
  tr: { transition: 'background-color 0.15s' },
  emptyTd: { padding: '24px', textAlign: 'center', color: '#94a3b8' },
  currencyBadge: { backgroundColor: '#e0f2fe', color: '#0369a1', padding: '2px 8px', borderRadius: '4px', fontSize: '0.75rem', fontWeight: '700' },
  errorBanner: { marginTop: '12px', padding: '10px', backgroundColor: '#fef2f2', color: '#dc2626', borderRadius: '6px', fontSize: '0.85rem' },
  successBanner: { marginTop: '12px', padding: '10px', backgroundColor: '#f0fdf4', color: '#16a34a', borderRadius: '6px', fontSize: '0.85rem' },
};
