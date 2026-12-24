import { useState, useEffect } from 'react';
import { api } from '../api';
import { useOrganization } from '../context/OrganizationContext';

export default function Settings({ currentUser, onOrgDeleted }) {
  const { organization, setOrganization } = useOrganization();
  const isPlatformAdmin = ['SuperAdmin', 'Admin', 'admin'].includes(currentUser?.role);
  const isOwner = currentUser?.role === 'OrganizationOwner';

  const [name, setName] = useState(organization?.name || '');
  const [ntn, setNtn] = useState(organization?.ntn || '');
  const [strn, setStrn] = useState(organization?.strn || '');
  const [phone, setPhone] = useState(organization?.phone || '');
  const [contactEmail, setContactEmail] = useState(organization?.contactEmail || '');
  const [city, setCity] = useState(organization?.address?.city || '');
  const [street, setStreet] = useState(organization?.address?.street || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Platform admin org directory & pending EasyPaisa approvals
  const [allOrgs, setAllOrgs] = useState([]);
  const [pendingPayments, setPendingPayments] = useState([]);
  const [decidingPaymentId, setDecidingPaymentId] = useState(null);

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [confirmName, setConfirmName] = useState('');
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (organization) {
      setName(organization.name || '');
      setNtn(organization.ntn || '');
      setStrn(organization.strn || '');
      setPhone(organization.phone || '');
      setContactEmail(organization.contactEmail || '');
      setCity(organization.address?.city || '');
      setStreet(organization.address?.street || '');
    }
  }, [organization]);

  useEffect(() => {
    if (isPlatformAdmin) {
      api.get('/organizations')
        .then(({ data }) => setAllOrgs(Array.isArray(data) ? data : []))
        .catch(() => {});
      api.get('/subscription/admin/pending')
        .then(({ data }) => setPendingPayments(Array.isArray(data) ? data : []))
        .catch(() => {});
    }
  }, [isPlatformAdmin]);

  async function handlePaymentDecision(paymentId, decision) {
    setDecidingPaymentId(paymentId);
    setError('');
    setSuccess('');
    try {
      const { data } = await api.post(`/subscription/admin/payments/${paymentId}/decision`, { decision });
      setPendingPayments(prev => prev.filter(p => String(p._id) !== String(paymentId)));
      setSuccess(data.message || `Payment ${decision.toLowerCase()}d.`);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to update payment status.');
    } finally {
      setDecidingPaymentId(null);
    }
  }

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const { data } = await api.put('/organizations/current', {
        name: name.trim(),
        ntn: ntn.trim(),
        strn: strn.trim(),
        phone: phone.trim(),
        contactEmail: contactEmail.trim(),
        address: {
          ...(organization?.address || {}),
          street: street.trim(),
          city: city.trim(),
        },
      });
      setOrganization(data);
      setSuccess('Organization profile saved.');
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to update organization settings.');
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || confirmName.trim() !== deleteTarget.name) return;
    setDeleting(true);
    setError('');
    try {
      const { data } = await api.delete(`/organizations/${deleteTarget._id}`);
      const wasSelf = String(deleteTarget._id) === String(currentUser?.organizationId);
      setDeleteTarget(null);
      setConfirmName('');

      if (data.loggedOut || wasSelf) {
        if (onOrgDeleted) onOrgDeleted();
        return;
      }

      setAllOrgs(prev => prev.filter(o => String(o._id) !== String(deleteTarget._id)));
      setSuccess(data.message || `Deleted "${deleteTarget.name}".`);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to delete organization.');
    } finally {
      setDeleting(false);
    }
  }

  const currentOrgId = organization?._id || currentUser?.organizationId;
  const currentOrgName = organization?.name || currentUser?.organizationName || '';

  return (
    <div style={{ maxWidth: '880px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {error && (
        <div style={{ padding: '12px 16px', background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: '8px', color: '#991b1b', fontSize: '0.88rem' }}>
          {error}
        </div>
      )}
      {success && (
        <div style={{ padding: '12px 16px', background: '#f0fdf4', border: '1px solid #86efac', borderRadius: '8px', color: '#166534', fontSize: '0.88rem' }}>
          {success}
        </div>
      )}

      {/* Organization Profile Form */}
      <div style={styles.card}>
        <h3 style={styles.cardTitle}>Organization Profile &amp; Branding</h3>
        <p style={styles.cardSub}>
          These details appear in your workspace header and on printed invoices, delivery notes, and receipts.
        </p>

        <form onSubmit={handleSave} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px', marginTop: '16px' }}>
          <div style={{ gridColumn: '1 / -1' }}>
            <label style={styles.label}>Company / Organization Name</label>
            <input style={styles.input} value={name} onChange={e => setName(e.target.value)} required />
          </div>
          <div>
            <label style={styles.label}>NTN</label>
            <input style={styles.input} value={ntn} onChange={e => setNtn(e.target.value)} placeholder="e.g. 1234567-8" />
          </div>
          <div>
            <label style={styles.label}>STRN</label>
            <input style={styles.input} value={strn} onChange={e => setStrn(e.target.value)} placeholder="Optional" />
          </div>
          <div>
            <label style={styles.label}>Phone</label>
            <input style={styles.input} value={phone} onChange={e => setPhone(e.target.value)} placeholder="+92 3XX XXXXXXX" />
          </div>
          <div>
            <label style={styles.label}>Contact Email</label>
            <input style={styles.input} type="email" value={contactEmail} onChange={e => setContactEmail(e.target.value)} placeholder="billing@company.com" />
          </div>
          <div>
            <label style={styles.label}>Street Address</label>
            <input style={styles.input} value={street} onChange={e => setStreet(e.target.value)} />
          </div>
          <div>
            <label style={styles.label}>City</label>
            <input style={styles.input} value={city} onChange={e => setCity(e.target.value)} />
          </div>
          <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end' }}>
            <button type="submit" disabled={saving} style={styles.primaryBtn}>
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>

      {/* Platform Admin Pending EasyPaisa Approvals */}
      {isPlatformAdmin && (
        <div style={styles.card}>
          <h3 style={styles.cardTitle}>Pending EasyPaisa Approvals ({pendingPayments.length})</h3>
          <p style={styles.cardSub}>
            Approve verified EasyPaisa TIDs with one click to immediately activate the tenant&apos;s subscription (+30 days).
          </p>
          <div style={{ overflowX: 'auto', marginTop: '14px' }}>
            {pendingPayments.length === 0 ? (
              <div style={{ fontSize: '0.86rem', color: '#64748b' }}>No pending EasyPaisa payments right now.</div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.86rem' }}>
                <thead>
                  <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0', color: '#64748b' }}>
                    <th style={styles.th}>Organization</th>
                    <th style={styles.th}>TID / Tracker</th>
                    <th style={styles.th}>Plan</th>
                    <th style={styles.th}>Amount</th>
                    <th style={{ ...styles.th, textAlign: 'right' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {pendingPayments.map(p => (
                    <tr key={p._id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ ...styles.td, fontWeight: 600 }}>{p.organizationId?.name || 'Organization'}</td>
                      <td style={styles.td}><code>{p.transactionReference || p.trackerToken}</code></td>
                      <td style={styles.td}>{p.planTier}</td>
                      <td style={styles.td}>PKR {Number(p.amount || 0).toLocaleString()}</td>
                      <td style={{ ...styles.td, textAlign: 'right', display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                        <button
                          type="button"
                          disabled={decidingPaymentId === p._id}
                          onClick={() => handlePaymentDecision(p._id, 'APPROVE')}
                          style={{ padding: '6px 12px', background: '#16a34a', color: '#fff', border: 'none', borderRadius: '6px', fontWeight: 700, fontSize: '0.78rem', cursor: 'pointer' }}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={decidingPaymentId === p._id}
                          onClick={() => handlePaymentDecision(p._id, 'REJECT')}
                          style={styles.dangerOutlineBtn}
                        >
                          Reject
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* Platform Admin Directory */}
      {isPlatformAdmin && (
        <div style={styles.card}>
          <h3 style={styles.cardTitle}>Platform Tenant Organizations</h3>
          <p style={styles.cardSub}>
            Platform SuperAdmin directory. Delete test or demo tenant organizations permanently with full cascading cleanup.
          </p>
          <div style={{ overflowX: 'auto', marginTop: '14px' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.88rem' }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0', color: '#64748b' }}>
                  <th style={styles.th}>Organization</th>
                  <th style={styles.th}>Code</th>
                  <th style={styles.th}>Currency</th>
                  <th style={{ ...styles.th, textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {allOrgs.map(org => {
                  const isCurrentHost = String(org._id) === String(currentUser?.organizationId);
                  return (
                    <tr key={org._id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ ...styles.td, fontWeight: 600 }}>{org.name}</td>
                      <td style={styles.td}><code>{org.code}</code></td>
                      <td style={styles.td}>{org.currency || 'PKR'}</td>
                      <td style={{ ...styles.td, textAlign: 'right' }}>
                        {isCurrentHost ? (
                          <span style={{ fontSize: '0.78rem', color: '#64748b' }}>Platform Host</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => { setDeleteTarget({ _id: org._id, name: org.name }); setConfirmName(''); setError(''); }}
                            style={styles.dangerOutlineBtn}
                          >
                            Delete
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
      )}

      {/* Danger Zone for OrganizationOwner */}
      {isOwner && currentOrgId && (
        <div style={{ ...styles.card, border: '1px solid #fca5a5', background: '#fef2f2' }}>
          <h3 style={{ margin: 0, fontSize: '1.08rem', fontWeight: 700, color: '#991b1b' }}>
            Danger Zone — Delete Organization
          </h3>
          <p style={{ margin: '6px 0 16px 0', fontSize: '0.86rem', color: '#7f1d1d' }}>
            Permanently delete <strong>{currentOrgName}</strong> along with all users, inventory, ledgers, invoices, customers, suppliers, and audit logs. This action cannot be undone.
          </p>
          <button
            type="button"
            onClick={() => { setDeleteTarget({ _id: currentOrgId, name: currentOrgName }); setConfirmName(''); setError(''); }}
            style={styles.dangerBtn}
          >
            Delete Organization
          </button>
        </div>
      )}

      {/* Confirmation Modal */}
      {deleteTarget && (
        <div style={styles.modalBackdrop}>
          <div style={styles.modal}>
            <h3 style={{ margin: '0 0 8px 0', fontSize: '1.15rem', fontWeight: 800, color: '#991b1b' }}>
              Permanently Delete Organization
            </h3>
            <p style={{ margin: '0 0 14px 0', fontSize: '0.88rem', color: '#334155', lineHeight: 1.5 }}>
              This will permanently remove <strong>{deleteTarget.name}</strong> and every associated record from the database.
              To confirm, type <strong>{deleteTarget.name}</strong> below:
            </p>
            <input
              type="text"
              value={confirmName}
              onChange={e => setConfirmName(e.target.value)}
              placeholder={deleteTarget.name}
              style={{ ...styles.input, marginBottom: '16px' }}
              autoFocus
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                type="button"
                disabled={deleting}
                onClick={() => { setDeleteTarget(null); setConfirmName(''); }}
                style={styles.cancelBtn}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting || confirmName.trim() !== deleteTarget.name}
                onClick={handleConfirmDelete}
                style={{
                  ...styles.dangerBtn,
                  opacity: deleting || confirmName.trim() !== deleteTarget.name ? 0.5 : 1,
                  cursor: deleting || confirmName.trim() !== deleteTarget.name ? 'not-allowed' : 'pointer',
                }}
              >
                {deleting ? 'Deleting...' : 'Delete Permanently'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const styles = {
  card: {
    background: '#fff',
    border: '1px solid #e2e8f0',
    borderRadius: '12px',
    padding: '24px',
  },
  cardTitle: {
    margin: 0,
    fontSize: '1.1rem',
    fontWeight: 700,
    color: '#0f172a',
  },
  cardSub: {
    margin: '4px 0 0 0',
    fontSize: '0.84rem',
    color: '#64748b',
  },
  label: {
    display: 'block',
    fontSize: '0.8rem',
    fontWeight: 600,
    color: '#475569',
    marginBottom: '6px',
  },
  input: {
    width: '100%',
    boxSizing: 'border-box',
    padding: '10px 12px',
    border: '1px solid #cbd5e1',
    borderRadius: '8px',
    fontSize: '0.9rem',
  },
  primaryBtn: {
    padding: '10px 18px',
    background: '#4f46e5',
    color: '#fff',
    border: 'none',
    borderRadius: '8px',
    fontWeight: 600,
    fontSize: '0.88rem',
    cursor: 'pointer',
  },
  dangerBtn: {
    padding: '10px 18px',
    background: '#dc2626',
    color: '#fff',
    border: 'none',
    borderRadius: '8px',
    fontWeight: 700,
    fontSize: '0.88rem',
    cursor: 'pointer',
  },
  dangerOutlineBtn: {
    padding: '6px 12px',
    background: '#fff',
    color: '#dc2626',
    border: '1px solid #fca5a5',
    borderRadius: '6px',
    fontWeight: 600,
    fontSize: '0.8rem',
    cursor: 'pointer',
  },
  cancelBtn: {
    padding: '10px 16px',
    background: '#f1f5f9',
    color: '#334155',
    border: '1px solid #cbd5e1',
    borderRadius: '8px',
    fontWeight: 600,
    fontSize: '0.88rem',
    cursor: 'pointer',
  },
  th: { padding: '10px 12px', fontWeight: 600 },
  td: { padding: '12px', color: '#334155' },
  modalBackdrop: {
    position: 'fixed',
    inset: 0,
    zIndex: 100,
    background: 'rgba(15, 23, 42, 0.55)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '16px',
  },
  modal: {
    background: '#fff',
    borderRadius: '12px',
    padding: '24px',
    width: '100%',
    maxWidth: '460px',
    boxShadow: '0 20px 50px rgba(0,0,0,0.2)',
  },
};
