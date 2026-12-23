import { useState, useEffect } from 'react';
import { api } from '../api';

export default function Users({ currentUser }) {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);

  // Form states
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('SalesRepresentative');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function fetchUsers() {
    try {
      const { data } = await api.get('/users');
      setUsers(data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchUsers();
  }, []);

  async function handleCreateUser(e) {
    e.preventDefault();
    setError('');
    setSuccess('');
    try {
      const { data } = await api.post('/users', { name, email, password, role });
      setUsers([data, ...users]);
      setName('');
      setEmail('');
      setPassword('');
      setRole('SalesRepresentative');
      setSuccess('Staff account created successfully!');
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to create user');
    }
  }

  async function toggleStatus(userId) {
    try {
      const { data } = await api.patch(`/users/${userId}/status`);
      setUsers(users.map(u => u._id === userId ? { ...u, isActive: data.isActive } : u));
    } catch (err) {
      console.error(err);
    }
  }

  if (loading) return <div style={{ color: '#64748b' }}>Loading User Accounts...</div>;

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '340px 1fr', gap: '32px' }}>
      {/* Add User Form */}
      <div>
        <div style={styles.card}>
          <h3 style={styles.cardTitle}>Create Staff Account</h3>
          <form onSubmit={handleCreateUser} style={styles.formGroup}>
            <input
              type="text"
              placeholder="Full Name"
              value={name}
              onChange={e => setName(e.target.value)}
              required
              style={styles.input}
            />
            <input
              type="email"
              placeholder="Email Address"
              value={email}
              onChange={e => setEmail(e.target.value)}
              required
              style={styles.input}
            />
            <input
              type="password"
              placeholder="Initial Password (min 8 chars)"
              value={password}
              onChange={e => setPassword(e.target.value)}
              minLength={8}
              required
              style={styles.input}
            />
            <select
              value={role}
              onChange={e => setRole(e.target.value)}
              style={styles.input}
            >
              <option value="SalesRepresentative">Sales Representative</option>
              <option value="WarehouseManager">Warehouse Manager</option>
              <option value="Accountant">Accountant</option>
              <option value="OrganizationOwner">Organization Owner</option>
            </select>
            <button type="submit" style={styles.primaryBtn}>Register Staff</button>
          </form>
          {error && <div style={styles.errorBanner}>{error}</div>}
          {success && <div style={styles.successBanner}>{success}</div>}
        </div>
      </div>

      {/* Staff List Table */}
      <div style={styles.card}>
        <div style={styles.tableHeader}>
          <h3 style={styles.cardTitle}>Team Accounts</h3>
          <span style={styles.badge}>{users.length} Members</span>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>Name</th>
                <th style={styles.th}>Email</th>
                <th style={styles.th}>Role</th>
                <th style={styles.th}>Status</th>
                <th style={styles.th}>Action</th>
              </tr>
            </thead>
            <tbody>
              {users.map(u => (
                <tr key={u._id} style={styles.tr}>
                  <td style={{ ...styles.td, fontWeight: '600', color: '#0f172a' }}>{u.name}</td>
                  <td style={styles.td}>{u.email}</td>
                  <td style={styles.td}>
                    <span style={styles.roleBadge}>{u.role.toUpperCase()}</span>
                  </td>
                  <td style={styles.td}>
                    <span style={{
                      ...styles.statusBadge,
                      backgroundColor: u.isActive ? '#f0fdf4' : '#fef2f2',
                      color: u.isActive ? '#16a34a' : '#dc2626'
                    }}>
                      {u.isActive ? 'Active' : 'Disabled'}
                    </span>
                  </td>
                  <td style={styles.td}>
                    {['OrganizationOwner', 'admin', 'Admin', 'SuperAdmin'].includes(currentUser.role) && currentUser.id !== u._id && (
                      <button onClick={() => toggleStatus(u._id)} style={styles.actionBtn}>
                        {u.isActive ? 'Disable' : 'Enable'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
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
  actionBtn: {
    padding: '6px 12px',
    backgroundColor: '#f1f5f9',
    color: '#475569',
    border: '1px solid #cbd5e1',
    borderRadius: '6px',
    fontWeight: '600',
    fontSize: '0.8rem',
    cursor: 'pointer'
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
  roleBadge: {
    backgroundColor: '#e0f2fe',
    color: '#0369a1',
    padding: '4px 8px',
    borderRadius: '6px',
    fontSize: '0.75rem',
    fontWeight: '700'
  },
  statusBadge: {
    padding: '4px 10px',
    borderRadius: '20px',
    fontSize: '0.75rem',
    fontWeight: '700'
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