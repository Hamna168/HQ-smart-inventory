import { useState } from 'react';
import { api } from '../api';

export default function Login({ onLoggedIn }) {
  const initialResetToken = new URLSearchParams(window.location.search).get('resetToken') || '';
  const [mode, setMode] = useState(initialResetToken ? 'reset' : 'login'); // 'login' | 'register' | 'forgot' | 'reset'
  const [name, setName] = useState('');
  const [organizationName, setOrganizationName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [resetToken, setResetToken] = useState(initialResetToken);
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError('');
    setInfo('');
    setLoading(true);

    try {
      if (mode === 'register') {
        const { data } = await api.post('/auth/register', {
          name,
          organizationName,
          email,
          password,
        });
        onLoggedIn(data);
      } else if (mode === 'login') {
        const { data } = await api.post('/auth/login', { email, password });
        onLoggedIn(data);
      } else if (mode === 'forgot') {
        const { data } = await api.post('/auth/forgot-password', { email });
        setInfo(data.message);
        if (data.devResetToken) {
          setResetToken(data.devResetToken);
          setMode('reset');
          setInfo(`${data.message} (Sandbox token pre-filled below.)`);
        }
      } else if (mode === 'reset') {
        const { data } = await api.post('/auth/reset-password', { token: resetToken, newPassword });
        setInfo(data.message);
        setPassword('');
        setNewPassword('');
        setMode('login');
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Request failed. Please check your inputs.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-page">
      <section className="login-aside" aria-hidden="true">
        <div className="login-aside-brand"><span>HQ</span> Smart Inventory</div>
        <div className="login-aside-copy">
          <p>Enterprise Wholesale Workspace</p>
          <h1>Everything your inventory and wholesale business needs.</h1>
          <ul>
            <li>Multi-warehouse batched stock & quarantined returns</li>
            <li>B2B credit control & double-entry ledgers</li>
            <li>14-day free trial & Pakistani PKR payment gateway</li>
          </ul>
        </div>
      </section>

      <main className="login-panel">
        <div className="login-card">
          <div className="login-mobile-brand"><span>HQ</span> Smart Inventory</div>

          {(mode === 'login' || mode === 'register') && (
            <div style={{ display: 'flex', borderBottom: '1px solid #e2e8f0', marginBottom: '1.25rem' }}>
              <button
                type="button"
                onClick={() => { setMode('login'); setError(''); setInfo(''); }}
                style={{
                  flex: 1,
                  padding: '0.625rem',
                  border: 'none',
                  background: 'none',
                  borderBottom: mode === 'login' ? '2px solid #2563eb' : '2px solid transparent',
                  fontWeight: mode === 'login' ? '700' : '500',
                  color: mode === 'login' ? '#2563eb' : '#64748b',
                  cursor: 'pointer',
                }}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => { setMode('register'); setError(''); setInfo(''); }}
                style={{
                  flex: 1,
                  padding: '0.625rem',
                  border: 'none',
                  background: 'none',
                  borderBottom: mode === 'register' ? '2px solid #2563eb' : '2px solid transparent',
                  fontWeight: mode === 'register' ? '700' : '500',
                  color: mode === 'register' ? '#2563eb' : '#64748b',
                  cursor: 'pointer',
                }}
              >
                Register Organization
              </button>
            </div>
          )}

          <h2>
            {mode === 'register' && 'Create Your Business Account'}
            {mode === 'login' && 'Welcome back'}
            {mode === 'forgot' && 'Reset Your Password'}
            {mode === 'reset' && 'Set a New Password'}
          </h2>
          <p className="login-subtitle">
            {mode === 'register' && 'Start with a 14-day full-access free trial. No credit card required.'}
            {mode === 'login' && 'Sign in to continue to your workspace'}
            {mode === 'forgot' && 'Enter your account email to receive a 30-minute reset link'}
            {mode === 'reset' && 'Enter your reset token and choose a new password (8+ characters)'}
          </p>

          <form onSubmit={submit} className="login-form">
            {mode === 'register' && (
              <>
                <div className="login-field">
                  <label>Full Name</label>
                  <input
                    type="text"
                    value={name}
                    onChange={e => setName(e.target.value)}
                    placeholder="e.g. Tariq Mehmood"
                    required
                  />
                </div>
                <div className="login-field">
                  <label>Company / Organization Name</label>
                  <input
                    type="text"
                    value={organizationName}
                    onChange={e => setOrganizationName(e.target.value)}
                    placeholder="e.g. Tariq Mehmood Wholesale Ltd"
                    required
                  />
                </div>
              </>
            )}

            {(mode === 'login' || mode === 'register' || mode === 'forgot') && (
              <div className="login-field">
                <label>Email address</label>
                <input
                  type="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  required
                />
              </div>
            )}

            {(mode === 'login' || mode === 'register') && (
              <div className="login-field">
                <label>Password</label>
                <input
                  type="password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="••••••••"
                  minLength={mode === 'register' ? 8 : 1}
                  required
                />
              </div>
            )}

            {mode === 'reset' && (
              <>
                <div className="login-field">
                  <label>Reset Token</label>
                  <input
                    type="text"
                    value={resetToken}
                    onChange={e => setResetToken(e.target.value)}
                    placeholder="Paste reset token from email"
                    required
                  />
                </div>
                <div className="login-field">
                  <label>New Password (min 8 chars)</label>
                  <input
                    type="password"
                    value={newPassword}
                    onChange={e => setNewPassword(e.target.value)}
                    placeholder="••••••••"
                    minLength={8}
                    required
                  />
                </div>
              </>
            )}

            {error && <div className="login-error">{error}</div>}
            {info && (
              <div style={{ padding: '0.75rem', backgroundColor: '#f0fdf4', border: '1px solid #86efac', borderRadius: '0.375rem', color: '#166534', fontSize: '0.85rem' }}>
                {info}
              </div>
            )}

            <button type="submit" className="login-submit" disabled={loading}>
              {loading ? 'Please wait...' : (
                mode === 'register' ? 'Start 14-Day Free Trial' :
                mode === 'forgot' ? 'Send Reset Instructions' :
                mode === 'reset' ? 'Update Password' : 'Sign in'
              )}
            </button>
          </form>

          <div style={{ marginTop: '0.9rem', display: 'flex', justifyContent: 'space-between', fontSize: '0.8rem' }}>
            {mode === 'login' && (
              <>
                <button
                  type="button"
                  onClick={() => { setMode('forgot'); setError(''); setInfo(''); }}
                  style={{ background: 'none', border: 'none', color: '#2563eb', cursor: 'pointer', padding: 0, fontWeight: '600' }}
                >
                  Forgot password?
                </button>
                <button
                  type="button"
                  onClick={() => { setMode('reset'); setError(''); setInfo(''); }}
                  style={{ background: 'none', border: 'none', color: '#64748b', cursor: 'pointer', padding: 0 }}
                >
                  Have a reset token?
                </button>
              </>
            )}
            {(mode === 'forgot' || mode === 'reset') && (
              <button
                type="button"
                onClick={() => { setMode('login'); setError(''); setInfo(''); }}
                style={{ background: 'none', border: 'none', color: '#2563eb', cursor: 'pointer', padding: 0, fontWeight: '600' }}
              >
                ← Back to Sign In
              </button>
            )}
          </div>

          {mode === 'register' && (
            <p style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '1rem', textAlign: 'center' }}>
              Includes 14 days full access free. Paid plans start at <strong>PKR 500 / month</strong> with a 3-day grace period.
            </p>
          )}
        </div>
      </main>
    </div>
  );
}
