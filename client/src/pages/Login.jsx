import { useState } from 'react';
import { api } from '../api';
import { BrandLogo } from '../components/BrandLogo';

export default function Login({ onLoggedIn }) {
  const params = new URLSearchParams(window.location.search);
  const initialResetToken = params.get('token') || params.get('resetToken') || '';
  const isResetRoute = window.location.pathname === '/reset-password' || Boolean(initialResetToken);
  const [mode, setMode] = useState(isResetRoute ? 'reset' : 'login'); // 'login' | 'register' | 'buyer-register' | 'forgot' | 'reset'
  const [name, setName] = useState('');
  const [organizationName, setOrganizationName] = useState('');
  const [buyerCity, setBuyerCity] = useState('');
  const [buyerBusiness, setBuyerBusiness] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [resetToken, setResetToken] = useState(initialResetToken);
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [loading, setLoading] = useState(false);

  const resetToLogin = () => {
    setMode('login');
    setError('');
    setInfo('');
    if (window.location.pathname === '/reset-password' || window.location.search.includes('resetToken') || window.location.search.includes('token=')) {
      window.history.replaceState({}, '', '/');
    }
  };

  function formatApiError(err) {
    const data = err?.response?.data;
    if (data?.issues && Array.isArray(data.issues) && data.issues.length > 0) {
      return data.issues.map(i => i.message).join(' • ');
    }
    return data?.message || 'Request failed. Please verify your details and try again.';
  }

  async function submit(e) {
    e.preventDefault();
    setError('');
    setInfo('');

    // Client-side validation for crisp inline feedback
    if (mode === 'register') {
      if (name.trim().length < 2) {
        setError('Full name must be at least 2 characters.');
        return;
      }
      if (organizationName.trim().length < 2) {
        setError('Company / Organization name must be at least 2 characters.');
        return;
      }
      if (password.length < 8) {
        setError('Password must be at least 8 characters long.');
        return;
      }
    }

    setLoading(true);

    try {
      if (mode === 'register') {
        const { data } = await api.post('/auth/register', {
          name: name.trim(),
          organizationName: organizationName.trim(),
          email: email.trim(),
          password,
        });
        onLoggedIn(data);
      } else if (mode === 'buyer-register') {
        const { data } = await api.post('/auth/register-buyer', {
          name: name.trim(),
          email: email.trim(),
          password,
          city: buyerCity.trim(),
          businessName: buyerBusiness.trim(),
        });
        onLoggedIn(data);
      } else if (mode === 'login') {
        const { data } = await api.post('/auth/login', {
          email: email.trim(),
          password,
        });
        onLoggedIn(data);
      } else if (mode === 'forgot') {
        const { data } = await api.post('/auth/forgot-password', { email: email.trim() });
        setInfo(data.message);
        if (data.devResetToken) {
          setResetToken(data.devResetToken);
          setMode('reset');
          setInfo(`${data.message} (Sandbox token pre-filled below.)`);
        }
      } else if (mode === 'reset') {
        if (newPassword.length < 8) {
          setError('New password must be at least 8 characters long.');
          setLoading(false);
          return;
        }
        if (confirmNewPassword && newPassword !== confirmNewPassword) {
          setError('Passwords do not match.');
          setLoading(false);
          return;
        }
        const { data } = await api.post('/auth/reset-password', { token: resetToken, newPassword });
        setInfo(data.message);
        setPassword('');
        setNewPassword('');
        setConfirmNewPassword('');
        if (window.location.pathname === '/reset-password' || window.location.search.includes('token=')) {
          window.history.replaceState({}, '', '/');
        }
        setMode('login');
      }
    } catch (err) {
      setError(formatApiError(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-page">
      <section className="login-aside">
        <div className="login-aside-brand">
          <BrandLogo
            size={38}
            wordmark="HQ Smart Inventory"
            badge="Enterprise"
            theme="dark"
            onClick={resetToLogin}
          />
        </div>
        <div className="login-aside-copy">
          <p>Enterprise Operations Workspace</p>
          <h1>Enterprise Inventory Intelligence. Built for Zero-Error Operations.</h1>
          <ul>
            <li><strong>Multi-warehouse batched stock &amp; quarantined returns</strong></li>
            <li><strong>B2B credit control &amp; double-entry ledgers</strong></li>
            <li><strong>14-day free trial &amp; Pakistani PKR payment gateway</strong></li>
          </ul>
        </div>
      </section>

      <main className="login-panel">
        <div className="login-card">
          <div className="login-mobile-brand">
            <BrandLogo
              size={34}
              wordmark="HQ Smart Inventory"
              subtitle=""
              theme="light"
              onClick={resetToLogin}
            />
          </div>

          {(mode === 'login' || mode === 'register' || mode === 'buyer-register') && (
            <div style={{ display: 'flex', borderBottom: '1px solid #e2e8f0', marginBottom: '1.25rem' }}>
              <button
                type="button"
                onClick={() => { setMode('login'); setError(''); setInfo(''); }}
                style={{
                  flex: 1,
                  padding: '0.625rem',
                  border: 'none',
                  background: 'none',
                  borderBottom: mode === 'login' ? '2px solid #4f46e5' : '2px solid transparent',
                  fontWeight: mode === 'login' ? '700' : '500',
                  color: mode === 'login' ? '#4f46e5' : '#64748b',
                  cursor: 'pointer',
                }}
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => { setMode('register'); setError(''); setInfo(''); }}
                style={{
                  flex: 1,
                  padding: '0.625rem',
                  border: 'none',
                  background: 'none',
                  borderBottom: mode === 'register' ? '2px solid #4f46e5' : '2px solid transparent',
                  fontWeight: mode === 'register' ? '700' : '500',
                  color: mode === 'register' ? '#4f46e5' : '#64748b',
                  cursor: 'pointer',
                }}
              >
                Sign up
              </button>
              <button
                type="button"
                onClick={() => { setMode('buyer-register'); setError(''); setInfo(''); }}
                style={{
                  flex: 1,
                  padding: '0.625rem',
                  border: 'none',
                  background: 'none',
                  borderBottom: mode === 'buyer-register' ? '2px solid #4f46e5' : '2px solid transparent',
                  fontWeight: mode === 'buyer-register' ? '700' : '500',
                  color: mode === 'buyer-register' ? '#4f46e5' : '#64748b',
                  cursor: 'pointer',
                  fontSize: '0.84rem',
                  whiteSpace: 'nowrap',
                }}
              >
                Find Wholesalers
              </button>
            </div>
          )}

          <h2>
            {mode === 'register' && 'Create Your Business Account'}
            {mode === 'buyer-register' && 'Join as a Wholesale Buyer'}
            {mode === 'login' && 'Welcome back'}
            {mode === 'forgot' && 'Reset Your Password'}
            {mode === 'reset' && 'Set a New Password'}
          </h2>
          <p className="login-subtitle">
            {mode === 'register' && 'Start with a 14-day full-access free trial. No credit card required.'}
            {mode === 'buyer-register' && 'Discover verified Pakistani wholesalers and chat directly — 100% free for buyers.'}
            {mode === 'login' && 'Sign in to continue to your workspace'}
            {mode === 'forgot' && 'Enter your account email to receive a 30-minute reset link'}
            {mode === 'reset' && 'Enter your reset token and choose a new password (8+ characters)'}
          </p>

          <form onSubmit={submit} className="login-form">
            {mode === 'buyer-register' && (
              <>
                <div className="login-field">
                  <label>Full Name</label>
                  <input
                    type="text"
                    value={name}
                    onChange={e => setName(e.target.value)}
                    placeholder="e.g. Aisha Khan"
                    minLength={2}
                    required
                  />
                </div>
                <div className="login-field">
                  <label>Online Store / Business Name (Optional)</label>
                  <input
                    type="text"
                    value={buyerBusiness}
                    onChange={e => setBuyerBusiness(e.target.value)}
                    placeholder="e.g. Aisha Boutique"
                  />
                </div>
                <div className="login-field">
                  <label>City</label>
                  <input
                    type="text"
                    value={buyerCity}
                    onChange={e => setBuyerCity(e.target.value)}
                    placeholder="e.g. Peshawar"
                  />
                </div>
              </>
            )}

            {mode === 'register' && (
              <>
                <div className="login-field">
                  <label>Full Name</label>
                  <input
                    type="text"
                    value={name}
                    onChange={e => setName(e.target.value)}
                    placeholder="e.g. Tariq Mehmood"
                    minLength={2}
                    required
                  />
                </div>
                <div className="login-field">
                  <label>Company / Organization Name</label>
                  <input
                    type="text"
                    value={organizationName}
                    onChange={e => setOrganizationName(e.target.value)}
                    placeholder="e.g. Tariq Mehmood Distribution Ltd"
                    minLength={2}
                    required
                  />
                </div>
              </>
            )}

            {(mode === 'login' || mode === 'register' || mode === 'buyer-register' || mode === 'forgot') && (
              <div className="login-field">
                <label>Email address</label>
                <input
                  type="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder="abc.com"
                  required
                />
              </div>
            )}

            {(mode === 'login' || mode === 'register' || mode === 'buyer-register') && (
              <div className="login-field">
                <label>Password</label>
                <input
                  type="password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder="••••••••"
                  minLength={mode === 'login' ? 1 : 8}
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
                <div className="login-field">
                  <label>Confirm New Password</label>
                  <input
                    type="password"
                    value={confirmNewPassword}
                    onChange={e => setConfirmNewPassword(e.target.value)}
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
                mode === 'buyer-register' ? 'Create Buyer Account' :
                mode === 'forgot' ? 'Send Reset Instructions' :
                mode === 'reset' ? 'Update Password' : 'Sign in'
              )}
            </button>
          </form>

          <div style={{ marginTop: '0.9rem', display: 'flex', justifyContent: 'flex-start', fontSize: '0.8rem' }}>
            {mode === 'login' && (
              <button
                type="button"
                onClick={() => { setMode('forgot'); setError(''); setInfo(''); }}
                style={{ background: 'none', border: 'none', color: '#4f46e5', cursor: 'pointer', padding: 0, fontWeight: '600' }}
              >
                Forgot password?
              </button>
            )}
            {(mode === 'forgot' || mode === 'reset') && (
              <button
                type="button"
                onClick={resetToLogin}
                style={{ background: 'none', border: 'none', color: '#4f46e5', cursor: 'pointer', padding: 0, fontWeight: '600' }}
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
