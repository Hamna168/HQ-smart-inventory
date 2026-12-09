import { useState, useEffect } from 'react';
import { api } from '../api';
import { exportToCSV, parseCSV } from '../utils/export';
import { useCurrency } from '../context/CurrencyContext';

export default function Customers() {
  const { formatPrice } = useCurrency();
  const [customers, setCustomers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [holdFilter, setHoldFilter] = useState('all'); // 'all', 'hold', 'normal'
  const [error, setError] = useState('');

  // Modals
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState(null);
  const [holdModalCustomer, setHoldModalCustomer] = useState(null);
  const [holdReason, setHoldReason] = useState('');
  const [auditCustomer, setAuditCustomer] = useState(null);
  const [auditLogs, setAuditLogs] = useState([]);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importCsvText, setImportCsvText] = useState('');
  const [importing, setImporting] = useState(false);
  const [importNotice, setImportNotice] = useState('');

  // Form State
  const initialFormData = {
    name: '',
    companyName: '',
    email: '',
    phone: '',
    taxId: '',
    creditLimit: 5000,
    paymentTermsDays: 30,
    notes: '',
    billingAddress: { street: '', city: '', state: '', postalCode: '', country: '' },
    shippingAddress: { street: '', city: '', state: '', postalCode: '', country: '' },
  };
  const [formData, setFormData] = useState(initialFormData);

  useEffect(() => {
    fetchCustomers();
  }, []);

  async function fetchCustomers() {
    setLoading(true);
    try {
      const res = await api.get('/customers');
      setCustomers(res.data.customers || res.data || []);
      setError('');
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load customers');
    } finally {
      setLoading(false);
    }
  }

  function handleOpenCreate() {
    setFormData(initialFormData);
    setShowAddModal(true);
  }

  function handleOpenEdit(cust) {
    setEditingCustomer(cust);
    setFormData({
      name: cust.name || '',
      companyName: cust.companyName || '',
      email: cust.email || '',
      phone: cust.phone || '',
      taxId: cust.taxId || '',
      creditLimit: cust.creditLimit || 0,
      paymentTermsDays: cust.paymentTermsDays || 30,
      notes: cust.notes || '',
      billingAddress: cust.billingAddress || initialFormData.billingAddress,
      shippingAddress: cust.shippingAddress || initialFormData.shippingAddress,
    });
  }

  async function handleSubmitCreate(e) {
    e.preventDefault();
    try {
      await api.post('/customers', {
        ...formData,
        creditLimit: Number(formData.creditLimit) || 0,
        paymentTermsDays: Number(formData.paymentTermsDays) || 30,
      });
      setShowAddModal(false);
      fetchCustomers();
    } catch (err) {
      alert(err.response?.data?.message || 'Failed to create customer');
    }
  }

  async function handleSubmitEdit(e) {
    e.preventDefault();
    if (!editingCustomer) return;
    try {
      await api.put(`/customers/${editingCustomer._id}`, {
        ...formData,
        creditLimit: Number(formData.creditLimit) || 0,
        paymentTermsDays: Number(formData.paymentTermsDays) || 30,
      });
      setEditingCustomer(null);
      fetchCustomers();
    } catch (err) {
      alert(err.response?.data?.message || 'Failed to update customer');
    }
  }

  function handleDownloadSampleCustomersCSV() {
    exportToCSV('sample_customers_import.csv', [
      { name: 'Usman Traders', companyName: 'Usman Garment Distributors', email: 'orders@usmantraders.pk', phone: '0300-1122334', taxId: 'NTN-445511', creditLimit: 250000, paymentTermsDays: 30 },
      { name: 'City Apparel Store', companyName: 'City Apparel Pvt Ltd', email: 'accounts@cityapparel.pk', phone: '0321-9988776', taxId: 'NTN-778899', creditLimit: 150000, paymentTermsDays: 15 },
    ]);
  }

  async function handleImportCustomersSubmit(e) {
    e.preventDefault();
    const parsed = parseCSV(importCsvText);
    if (!parsed.length) {
      alert('No valid CSV rows found.');
      return;
    }

    const rows = parsed.map(r => ({
      name: r.name || r.Name || '',
      companyName: r.companyName || r.Company || '',
      email: r.email || r.Email || '',
      phone: r.phone || r.Phone || '',
      taxId: r.taxId || r.NTN || '',
      creditLimit: Number(r.creditLimit ?? r.CreditLimit ?? 0) || 0,
      paymentTermsDays: Number(r.paymentTermsDays ?? r.PaymentTermsDays ?? 30) || 30,
    })).filter(r => r.name);

    if (!rows.length) {
      alert('Each CSV row must include a "name" column.');
      return;
    }

    setImporting(true);
    try {
      const { data } = await api.post('/customers/bulk-import', { rows });
      setShowImportModal(false);
      setImportCsvText('');
      setImportNotice(`Imported ${data.created} B2B customers (${data.skipped} skipped, ${data.failed} failed).`);
      await fetchCustomers();
    } catch (err) {
      alert(err.response?.data?.message || 'Customer import failed');
    } finally {
      setImporting(false);
    }
  }

  function handleOpenHoldModal(cust) {
    setHoldModalCustomer(cust);
    setHoldReason(cust.creditHoldReason || '');
  }

  async function handleToggleCreditHold() {
    if (!holdModalCustomer) return;
    const targetStatus = !holdModalCustomer.isOnCreditHold;
    try {
      await api.patch(`/customers/${holdModalCustomer._id}/credit-hold`, {
        isOnCreditHold: targetStatus,
        reason: targetStatus ? (holdReason || 'Account placed on credit hold') : '',
      });
      setHoldModalCustomer(null);
      fetchCustomers();
    } catch (err) {
      alert(err.response?.data?.message || 'Failed to update credit hold status');
    }
  }

  async function handleOpenAudit(cust) {
    setAuditCustomer(cust);
    setLoadingAudit(true);
    setAuditLogs([]);
    try {
      const res = await api.get(`/customers/${cust._id}/audit-history`);
      setAuditLogs(res.data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoadingAudit(false);
    }
  }

  // Filter customers
  const filtered = customers.filter(c => {
    const matchSearch =
      (c.name || '').toLowerCase().includes(search.toLowerCase()) ||
      (c.companyName || '').toLowerCase().includes(search.toLowerCase()) ||
      (c.email || '').toLowerCase().includes(search.toLowerCase()) ||
      (c.taxId || '').toLowerCase().includes(search.toLowerCase());

    if (!matchSearch) return false;
    if (holdFilter === 'hold') return c.isOnCreditHold;
    if (holdFilter === 'normal') return !c.isOnCreditHold;
    return true;
  });

  // Calculate aggregates
  const totalReceivables = customers.reduce((sum, c) => sum + (c.currentBalance || 0), 0);
  const totalCreditLine = customers.reduce((sum, c) => sum + (c.creditLimit || 0), 0);
  const onHoldCount = customers.filter(c => c.isOnCreditHold).length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* KPI Top Cards */}
      <div style={styles.kpiGrid}>
        <div style={styles.kpiCard}>
          <span style={styles.kpiLabel}>Total Accounts</span>
          <span style={styles.kpiValue}>{customers.length}</span>
          <span style={styles.kpiSub}>Registered B2B clients</span>
        </div>
        <div style={styles.kpiCard}>
          <span style={styles.kpiLabel}>Outstanding Receivables</span>
          <span style={{ ...styles.kpiValue, color: '#f59e0b' }}>{formatPrice(totalReceivables)}</span>
          <span style={styles.kpiSub}>Total unpaid billed credit</span>
        </div>
        <div style={styles.kpiCard}>
          <span style={styles.kpiLabel}>Total Credit Extended</span>
          <span style={{ ...styles.kpiValue, color: '#3b82f6' }}>{formatPrice(totalCreditLine)}</span>
          <span style={styles.kpiSub}>Approved borrowing limits</span>
        </div>
        <div style={styles.kpiCard}>
          <span style={styles.kpiLabel}>Credit Hold Accounts</span>
          <span style={{ ...styles.kpiValue, color: onHoldCount > 0 ? '#ef4444' : '#10b981' }}>
            {onHoldCount}
          </span>
          <span style={styles.kpiSub}>
            {onHoldCount > 0 ? 'Orders blocked due to hold' : 'All accounts in good standing'}
          </span>
        </div>
      </div>

      {/* Action Bar */}
      <div style={styles.actionBar}>
        <div style={{ display: 'flex', gap: '12px', flex: 1, maxWidth: '640px' }}>
          <input
            type="text"
            placeholder="Search by customer name, company, email, or tax ID..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            style={styles.searchInput}
          />
          <select
            value={holdFilter}
            onChange={e => setHoldFilter(e.target.value)}
            style={styles.filterSelect}
          >
            <option value="all">All Statuses</option>
            <option value="normal">Normal (Good Standing)</option>
            <option value="hold">On Credit Hold</option>
          </select>
        </div>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button onClick={() => setShowImportModal(true)} style={styles.btnSecondary}>
            📤 Import CSV
          </button>
          <button onClick={handleOpenCreate} style={styles.primaryBtn}>
            + Add B2B Customer
          </button>
        </div>
      </div>

      {importNotice && (
        <div style={{ padding: '10px 14px', backgroundColor: '#f0fdf4', border: '1px solid #86efac', color: '#166534', borderRadius: '8px', fontSize: '0.88rem' }}>
          {importNotice}
        </div>
      )}
      {error && <div style={styles.errorBox}>{error}</div>}

      {/* Customer Table */}
      <div style={styles.tableCard}>
        {loading ? (
          <div style={{ padding: '32px', textAlign: 'center', color: '#64748b' }}>
            Loading customer accounts...
          </div>
        ) : filtered.length === 0 ? (
          <div style={{ padding: '48px', textAlign: 'center', color: '#64748b' }}>
            No customers found matching your criteria.
          </div>
        ) : (
          <table style={styles.table}>
            <thead>
              <tr style={styles.thRow}>
                <th style={styles.th}>Customer & Company</th>
                <th style={styles.th}>Contact Info</th>
                <th style={styles.th}>Payment Terms</th>
                <th style={styles.th}>Credit Utilization</th>
                <th style={styles.th}>Status</th>
                <th style={{ ...styles.th, textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(cust => {
                const limit = cust.creditLimit || 0;
                const balance = cust.currentBalance || 0;
                const available = Math.max(0, limit - balance);
                const percent = limit > 0 ? Math.min(100, Math.round((balance / limit) * 100)) : 0;
                const isOverdueOrHold = cust.isOnCreditHold;

                return (
                  <tr key={cust._id} style={styles.tr}>
                    <td style={styles.td}>
                      <div style={{ fontWeight: '600', color: '#0f172a' }}>{cust.name}</div>
                      {cust.companyName && (
                        <div style={{ fontSize: '0.85rem', color: '#64748b' }}>
                          🏢 {cust.companyName}
                        </div>
                      )}
                      {cust.taxId && (
                        <div style={{ fontSize: '0.78rem', color: '#94a3b8' }}>
                          VAT/Tax ID: {cust.taxId}
                        </div>
                      )}
                    </td>
                    <td style={styles.td}>
                      {cust.email && <div style={{ fontSize: '0.88rem' }}>✉️ {cust.email}</div>}
                      {cust.phone && <div style={{ fontSize: '0.88rem', color: '#64748b' }}>📞 {cust.phone}</div>}
                      {!cust.email && !cust.phone && <span style={{ color: '#94a3b8' }}>—</span>}
                    </td>
                    <td style={styles.td}>
                      <span style={styles.badgeTerm}>Net {cust.paymentTermsDays || 30} Days</span>
                    </td>
                    <td style={{ ...styles.td, minWidth: '180px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.85rem', marginBottom: '4px' }}>
                        <span>Used: <strong>{formatPrice(balance)}</strong></span>
                        <span style={{ color: '#64748b' }}>Limit: {formatPrice(limit)}</span>
                      </div>
                      <div style={styles.progressBarTrack}>
                        <div
                          style={{
                            ...styles.progressBarFill,
                            width: `${percent}%`,
                            backgroundColor: percent > 85 ? '#ef4444' : percent > 60 ? '#f59e0b' : '#10b981',
                          }}
                        />
                      </div>
                      <div style={{ fontSize: '0.78rem', color: available > 0 ? '#10b981' : '#ef4444', marginTop: '3px' }}>
                        Available Credit: {formatPrice(available)}
                      </div>
                    </td>
                    <td style={styles.td}>
                      {isOverdueOrHold ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                          <span style={styles.badgeHold}>⛔ CREDIT HOLD</span>
                          {cust.creditHoldReason && (
                            <span style={{ fontSize: '0.75rem', color: '#b91c1c' }}>
                              {cust.creditHoldReason}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span style={styles.badgeActive}>✓ Active</span>
                      )}
                    </td>
                    <td style={{ ...styles.td, textAlign: 'right' }}>
                      <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
                        <button
                          onClick={() => handleOpenHoldModal(cust)}
                          style={isOverdueOrHold ? styles.btnReleaseHold : styles.btnApplyHold}
                          title={isOverdueOrHold ? 'Release credit hold' : 'Place account on credit hold'}
                        >
                          {isOverdueOrHold ? 'Release Hold' : 'Freeze Credit'}
                        </button>
                        <button
                          onClick={() => handleOpenEdit(cust)}
                          style={styles.btnSecondary}
                        >
                          Edit
                        </button>
                        <button
                          onClick={() => handleOpenAudit(cust)}
                          style={styles.btnAudit}
                          title="View audit trail for this customer"
                        >
                          Audit
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Add / Edit Customer Modal */}
      {(showAddModal || editingCustomer) && (
        <div style={styles.modalOverlay}>
          <div style={styles.modalCard}>
            <div style={styles.modalHeader}>
              <h3 style={{ margin: 0 }}>
                {showAddModal ? 'Add New B2B Customer' : `Edit Customer: ${editingCustomer?.name}`}
              </h3>
              <button
                onClick={() => { setShowAddModal(false); setEditingCustomer(null); }}
                style={styles.closeBtn}
              >
                ✕
              </button>
            </div>
            <form onSubmit={showAddModal ? handleSubmitCreate : handleSubmitEdit}>
              <div style={styles.modalBody}>
                <div style={styles.formRow}>
                  <div style={styles.formGroup}>
                    <label style={styles.label}>Contact Name *</label>
                    <input
                      required
                      type="text"
                      placeholder="e.g. John Doe"
                      value={formData.name}
                      onChange={e => setFormData({ ...formData, name: e.target.value })}
                      style={styles.modalInput}
                    />
                  </div>
                  <div style={styles.formGroup}>
                    <label style={styles.label}>Company / Business Name</label>
                    <input
                      type="text"
                      placeholder="e.g. Apex Hardware LLC"
                      value={formData.companyName}
                      onChange={e => setFormData({ ...formData, companyName: e.target.value })}
                      style={styles.modalInput}
                    />
                  </div>
                </div>

                <div style={styles.formRow}>
                  <div style={styles.formGroup}>
                    <label style={styles.label}>Email Address</label>
                    <input
                      type="email"
                      placeholder="billing@apex.com"
                      value={formData.email}
                      onChange={e => setFormData({ ...formData, email: e.target.value })}
                      style={styles.modalInput}
                    />
                  </div>
                  <div style={styles.formGroup}>
                    <label style={styles.label}>Phone Number</label>
                    <input
                      type="text"
                      placeholder="+1 (555) 123-4567"
                      value={formData.phone}
                      onChange={e => setFormData({ ...formData, phone: e.target.value })}
                      style={styles.modalInput}
                    />
                  </div>
                  <div style={styles.formGroup}>
                    <label style={styles.label}>VAT / Tax ID</label>
                    <input
                      type="text"
                      placeholder="TX-9482710"
                      value={formData.taxId}
                      onChange={e => setFormData({ ...formData, taxId: e.target.value })}
                      style={styles.modalInput}
                    />
                  </div>
                </div>

                {/* Credit Control Section */}
                <div style={styles.creditSection}>
                  <h4 style={{ margin: '0 0 12px 0', color: '#1e293b' }}>💳 B2B Credit Parameters</h4>
                  <div style={styles.formRow}>
                    <div style={styles.formGroup}>
                      <label style={styles.label}>Approved Credit Limit ($)</label>
                      <input
                        type="number"
                        min="0"
                        step="100"
                        value={formData.creditLimit}
                        onChange={e => setFormData({ ...formData, creditLimit: e.target.value })}
                        style={styles.modalInput}
                      />
                      <span style={styles.helpText}>Maximum unbilled balance before sales are blocked</span>
                    </div>
                    <div style={styles.formGroup}>
                      <label style={styles.label}>Payment Terms (Days)</label>
                      <input
                        type="number"
                        min="0"
                        value={formData.paymentTermsDays}
                        onChange={e => setFormData({ ...formData, paymentTermsDays: e.target.value })}
                        style={styles.modalInput}
                      />
                      <span style={styles.helpText}>Default invoice due date term (e.g., Net 30)</span>
                    </div>
                  </div>
                </div>

                {/* Address Section */}
                <div style={{ marginTop: '12px' }}>
                  <h4 style={{ margin: '0 0 8px 0', color: '#1e293b' }}>📍 Billing Address</h4>
                  <div style={styles.formRow}>
                    <div style={{ ...styles.formGroup, flex: 2 }}>
                      <input
                        type="text"
                        placeholder="Street Address"
                        value={formData.billingAddress?.street || ''}
                        onChange={e => setFormData({
                          ...formData,
                          billingAddress: { ...formData.billingAddress, street: e.target.value }
                        })}
                        style={styles.modalInput}
                      />
                    </div>
                    <div style={styles.formGroup}>
                      <input
                        type="text"
                        placeholder="City"
                        value={formData.billingAddress?.city || ''}
                        onChange={e => setFormData({
                          ...formData,
                          billingAddress: { ...formData.billingAddress, city: e.target.value }
                        })}
                        style={styles.modalInput}
                      />
                    </div>
                    <div style={styles.formGroup}>
                      <input
                        type="text"
                        placeholder="State / Province"
                        value={formData.billingAddress?.state || ''}
                        onChange={e => setFormData({
                          ...formData,
                          billingAddress: { ...formData.billingAddress, state: e.target.value }
                        })}
                        style={styles.modalInput}
                      />
                    </div>
                  </div>
                </div>

                <div style={{ marginTop: '12px' }}>
                  <label style={styles.label}>Internal Notes / Credit Approval Notes</label>
                  <textarea
                    rows={2}
                    placeholder="e.g. Good trade reference from supplier X; approved by management"
                    value={formData.notes}
                    onChange={e => setFormData({ ...formData, notes: e.target.value })}
                    style={{ ...styles.modalInput, resize: 'vertical' }}
                  />
                </div>
              </div>

              <div style={styles.modalFooter}>
                <button
                  type="button"
                  onClick={() => { setShowAddModal(false); setEditingCustomer(null); }}
                  style={styles.btnSecondary}
                >
                  Cancel
                </button>
                <button type="submit" style={styles.primaryBtn}>
                  {showAddModal ? 'Save Customer' : 'Update Customer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Credit Hold Toggle Modal */}
      {holdModalCustomer && (
        <div style={styles.modalOverlay}>
          <div style={{ ...styles.modalCard, maxWidth: '500px' }}>
            <div style={styles.modalHeader}>
              <h3 style={{ margin: 0, color: holdModalCustomer.isOnCreditHold ? '#10b981' : '#ef4444' }}>
                {holdModalCustomer.isOnCreditHold ? '🔓 Release Credit Hold' : '⛔ Apply Credit Hold'}
              </h3>
              <button onClick={() => setHoldModalCustomer(null)} style={styles.closeBtn}>✕</button>
            </div>
            <div style={styles.modalBody}>
              <p style={{ margin: '0 0 16px 0', color: '#475569' }}>
                {holdModalCustomer.isOnCreditHold ? (
                  <>
                    Are you sure you want to <strong>release the credit hold</strong> for{' '}
                    <strong>{holdModalCustomer.name}</strong>? The customer will be able to place credit orders again.
                  </>
                ) : (
                  <>
                    Placing <strong>{holdModalCustomer.name}</strong> on credit hold will immediately{' '}
                    <strong>block all new orders on credit</strong> at the POS and order processing stages.
                  </>
                )}
              </p>
              {!holdModalCustomer.isOnCreditHold && (
                <div>
                  <label style={styles.label}>Hold Reason (Recorded in Immutable Audit Log) *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Unpaid overdue invoice INV-84920 past 60 days"
                    value={holdReason}
                    onChange={e => setHoldReason(e.target.value)}
                    style={styles.modalInput}
                  />
                </div>
              )}
            </div>
            <div style={styles.modalFooter}>
              <button onClick={() => setHoldModalCustomer(null)} style={styles.btnSecondary}>
                Cancel
              </button>
              <button
                onClick={handleToggleCreditHold}
                style={{
                  ...styles.primaryBtn,
                  backgroundColor: holdModalCustomer.isOnCreditHold ? '#10b981' : '#ef4444',
                }}
              >
                {holdModalCustomer.isOnCreditHold ? 'Confirm Release' : 'Enforce Credit Hold'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Customer Audit Trail Modal */}
      {auditCustomer && (
        <div style={styles.modalOverlay}>
          <div style={{ ...styles.modalCard, maxWidth: '750px' }}>
            <div style={styles.modalHeader}>
              <div>
                <h3 style={{ margin: 0 }}>📜 Audit Trail: {auditCustomer.name}</h3>
                <span style={{ fontSize: '0.82rem', color: '#64748b' }}>
                  Immutable log of all credit limit changes, holds, and mutations
                </span>
              </div>
              <button onClick={() => setAuditCustomer(null)} style={styles.closeBtn}>✕</button>
            </div>
            <div style={{ ...styles.modalBody, maxHeight: '420px', overflowY: 'auto' }}>
              {loadingAudit ? (
                <div style={{ padding: '24px', textAlign: 'center', color: '#64748b' }}>
                  Loading audit events...
                </div>
              ) : auditLogs.length === 0 ? (
                <div style={{ padding: '24px', textAlign: 'center', color: '#64748b' }}>
                  No audit entries recorded for this customer yet.
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {auditLogs.map(log => (
                    <div key={log._id} style={styles.auditCard}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={styles.auditAction}>{log.action}</span>
                        <span style={{ fontSize: '0.78rem', color: '#94a3b8' }}>
                          {new Date(log.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <div style={{ fontSize: '0.9rem', color: '#1e293b', marginTop: '6px' }}>
                        {log.summary}
                      </div>
                      <div style={{ fontSize: '0.8rem', color: '#64748b', marginTop: '4px' }}>
                        Actor: {log.userName || 'System'} {log.userEmail ? `(${log.userEmail})` : ''} {log.ipAddress ? `• IP: ${log.ipAddress}` : ''}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div style={styles.modalFooter}>
              <button onClick={() => setAuditCustomer(null)} style={styles.btnSecondary}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {showImportModal && (
        <div style={styles.modalOverlay}>
          <div style={{ ...styles.modalCard, maxWidth: '640px' }}>
            <div style={styles.modalHeader}>
              <h3 style={{ margin: 0 }}>Bulk Import B2B Customers (CSV)</h3>
              <button onClick={() => setShowImportModal(false)} style={styles.closeBtn}>✕</button>
            </div>
            <form onSubmit={handleImportCustomersSubmit}>
              <div style={styles.modalBody}>
                <p style={{ margin: 0, fontSize: '0.85rem', color: '#64748b' }}>
                  Columns: <code>name,companyName,email,phone,taxId,creditLimit,paymentTermsDays</code>
                </p>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (file) setImportCsvText(await file.text());
                    }}
                  />
                  <button type="button" onClick={handleDownloadSampleCustomersCSV} style={styles.btnSecondary}>
                    Download Sample CSV
                  </button>
                </div>
                <textarea
                  rows="7"
                  value={importCsvText}
                  onChange={e => setImportCsvText(e.target.value)}
                  placeholder="name,companyName,email,phone,taxId,creditLimit,paymentTermsDays"
                  style={{ ...styles.modalInput, fontFamily: 'monospace', fontSize: '0.8rem' }}
                  required
                />
              </div>
              <div style={styles.modalFooter}>
                <button type="button" onClick={() => setShowImportModal(false)} style={styles.btnSecondary}>Cancel</button>
                <button type="submit" disabled={importing} style={styles.primaryBtn}>
                  {importing ? 'Importing...' : 'Import Customers'}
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
  kpiGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
    gap: '16px',
  },
  kpiCard: {
    backgroundColor: '#ffffff',
    borderRadius: '12px',
    padding: '20px',
    border: '1px solid #e2e8f0',
    boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
    display: 'flex',
    flexDirection: 'column',
    gap: '6px',
  },
  kpiLabel: {
    fontSize: '0.82rem',
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
    color: '#64748b',
    fontWeight: '600',
  },
  kpiValue: {
    fontSize: '1.8rem',
    fontWeight: '700',
    color: '#0f172a',
  },
  kpiSub: {
    fontSize: '0.8rem',
    color: '#94a3b8',
  },
  actionBar: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '16px',
    flexWrap: 'wrap',
  },
  searchInput: {
    flex: 1,
    padding: '10px 14px',
    borderRadius: '8px',
    border: '1px solid #cbd5e1',
    fontSize: '0.92rem',
    outline: 'none',
  },
  filterSelect: {
    padding: '10px 14px',
    borderRadius: '8px',
    border: '1px solid #cbd5e1',
    backgroundColor: '#ffffff',
    fontSize: '0.92rem',
    cursor: 'pointer',
  },
  primaryBtn: {
    backgroundColor: '#2563eb',
    color: '#ffffff',
    border: 'none',
    padding: '10px 20px',
    borderRadius: '8px',
    fontWeight: '600',
    cursor: 'pointer',
    fontSize: '0.92rem',
    boxShadow: '0 1px 2px rgba(37,99,235,0.2)',
  },
  errorBox: {
    backgroundColor: '#fef2f2',
    color: '#b91c1c',
    padding: '12px 16px',
    borderRadius: '8px',
    border: '1px solid #fecaca',
  },
  tableCard: {
    backgroundColor: '#ffffff',
    borderRadius: '12px',
    border: '1px solid #e2e8f0',
    boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
    overflow: 'hidden',
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse',
    textAlign: 'left',
  },
  thRow: {
    backgroundColor: '#f8fafc',
    borderBottom: '1px solid #e2e8f0',
  },
  th: {
    padding: '14px 18px',
    fontSize: '0.8rem',
    textTransform: 'uppercase',
    letterSpacing: '0.05em',
    color: '#64748b',
    fontWeight: '600',
  },
  tr: {
    borderBottom: '1px solid #f1f5f9',
  },
  td: {
    padding: '14px 18px',
    fontSize: '0.92rem',
    verticalAlign: 'middle',
  },
  badgeTerm: {
    display: 'inline-block',
    backgroundColor: '#eff6ff',
    color: '#1d4ed8',
    padding: '4px 8px',
    borderRadius: '6px',
    fontSize: '0.8rem',
    fontWeight: '600',
  },
  progressBarTrack: {
    width: '100%',
    height: '6px',
    backgroundColor: '#e2e8f0',
    borderRadius: '3px',
    overflow: 'hidden',
  },
  progressBarFill: {
    height: '100%',
    borderRadius: '3px',
    transition: 'width 0.3s ease',
  },
  badgeActive: {
    display: 'inline-block',
    backgroundColor: '#ecfdf5',
    color: '#059669',
    padding: '4px 10px',
    borderRadius: '6px',
    fontSize: '0.8rem',
    fontWeight: '600',
  },
  badgeHold: {
    display: 'inline-block',
    backgroundColor: '#fef2f2',
    color: '#dc2626',
    padding: '4px 10px',
    borderRadius: '6px',
    fontSize: '0.8rem',
    fontWeight: '700',
  },
  btnSecondary: {
    backgroundColor: '#f1f5f9',
    color: '#334155',
    border: '1px solid #cbd5e1',
    padding: '6px 12px',
    borderRadius: '6px',
    fontSize: '0.84rem',
    fontWeight: '500',
    cursor: 'pointer',
  },
  btnAudit: {
    backgroundColor: '#f8fafc',
    color: '#64748b',
    border: '1px solid #e2e8f0',
    padding: '6px 10px',
    borderRadius: '6px',
    fontSize: '0.84rem',
    fontWeight: '500',
    cursor: 'pointer',
  },
  btnApplyHold: {
    backgroundColor: '#fff1f2',
    color: '#e11d48',
    border: '1px solid #fecdd3',
    padding: '6px 10px',
    borderRadius: '6px',
    fontSize: '0.82rem',
    fontWeight: '600',
    cursor: 'pointer',
  },
  btnReleaseHold: {
    backgroundColor: '#ecfdf5',
    color: '#059669',
    border: '1px solid #a7f3d0',
    padding: '6px 10px',
    borderRadius: '6px',
    fontSize: '0.82rem',
    fontWeight: '600',
    cursor: 'pointer',
  },
  modalOverlay: {
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(15, 23, 42, 0.6)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1000,
    padding: '16px',
  },
  modalCard: {
    backgroundColor: '#ffffff',
    borderRadius: '16px',
    width: '100%',
    maxWidth: '680px',
    boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1)',
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  modalHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '18px 24px',
    borderBottom: '1px solid #e2e8f0',
  },
  closeBtn: {
    background: 'none',
    border: 'none',
    fontSize: '1.2rem',
    cursor: 'pointer',
    color: '#94a3b8',
  },
  modalBody: {
    padding: '20px 24px',
    display: 'flex',
    flexDirection: 'column',
    gap: '14px',
  },
  formRow: {
    display: 'flex',
    gap: '14px',
  },
  formGroup: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    flex: 1,
  },
  label: {
    fontSize: '0.84rem',
    fontWeight: '600',
    color: '#334155',
  },
  helpText: {
    fontSize: '0.75rem',
    color: '#94a3b8',
  },
  modalInput: {
    padding: '8px 12px',
    borderRadius: '6px',
    border: '1px solid #cbd5e1',
    fontSize: '0.9rem',
    outline: 'none',
  },
  creditSection: {
    backgroundColor: '#f8fafc',
    padding: '14px',
    borderRadius: '8px',
    border: '1px solid #e2e8f0',
  },
  modalFooter: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: '12px',
    padding: '16px 24px',
    borderTop: '1px solid #e2e8f0',
    backgroundColor: '#f8fafc',
  },
  auditCard: {
    backgroundColor: '#f8fafc',
    padding: '12px 16px',
    borderRadius: '8px',
    border: '1px solid #e2e8f0',
  },
  auditAction: {
    display: 'inline-block',
    backgroundColor: '#e0e7ff',
    color: '#4338ca',
    padding: '2px 8px',
    borderRadius: '4px',
    fontSize: '0.78rem',
    fontWeight: '700',
  },
};
