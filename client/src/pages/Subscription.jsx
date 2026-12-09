import { useState, useEffect, useRef } from 'react';
import { api } from '../api';
import { useCurrency } from '../context/CurrencyContext';

export default function Subscription({ onStatusUpdate }) {
  const { formatPrice } = useCurrency();
  const [sub, setSub] = useState(null);
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Renewal & plan selection
  const [renewalMethod, setRenewalMethod] = useState('MANUAL'); // 'MANUAL' or 'AUTO_RENEW'
  const [selectedTier, setSelectedTier] = useState('STARTER');

  // Payment in-progress state
  const [pendingCheckout, setPendingCheckout] = useState(null);
  const pollTimerRef = useRef(null);

  // Offline License input state
  const [offlineKeyInput, setOfflineKeyInput] = useState('');
  const [offlineLoading, setOfflineLoading] = useState(false);

  // Easypaisa direct transfer state (+92 3319300535)
  const [easypaisaTid, setEasypaisaTid] = useState('');
  const [easypaisaSender, setEasypaisaSender] = useState('');
  const [easypaisaLoading, setEasypaisaLoading] = useState(false);

  useEffect(() => {
    fetchSubscriptionData();
    return () => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, []);

  async function fetchSubscriptionData() {
    setLoading(true);
    try {
      const [subRes, pmtRes] = await Promise.all([
        api.get('/subscription/status'),
        api.get('/subscription/payments'),
      ]);
      setSub(subRes.data);
      setPayments(pmtRes.data);
      setRenewalMethod(subRes.data.renewalMethod || 'MANUAL');
      setSelectedTier(subRes.data.planTier || 'STARTER');
      if (onStatusUpdate) {
        onStatusUpdate(subRes.data);
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load subscription details');
    } finally {
      setLoading(false);
    }
  }

  // Toggle Auto-Renew / Manual renewal preferences
  async function handleUpdateRenewalPreference(newMethod) {
    setError('');
    setSuccess('');
    try {
      const { data } = await api.put('/subscription/renewal-preferences', {
        renewalMethod: newMethod,
        autoRenew: newMethod === 'AUTO_RENEW',
      });
      setRenewalMethod(data.renewalMethod);
      setSuccess(data.message);
      await fetchSubscriptionData();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to update renewal preference');
    }
  }

  // Initiate hosted checkout session
  async function handleInitiateCheckout() {
    setError('');
    setSuccess('');
    setCheckoutLoading(true);

    try {
      const { data } = await api.post('/subscription/checkout', {
        renewalMethod,
        planTier: selectedTier,
      });

      setPendingCheckout(data);
      setSuccess('Checkout session created. Complete payment via provider page. Access activates upon server verification.');

      // Start polling for server verification
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
      pollTimerRef.current = setInterval(async () => {
        try {
          const statusRes = await api.get('/subscription/status');
          if (statusRes.data.hasActiveAccess) {
            clearInterval(pollTimerRef.current);
            setPendingCheckout(null);
            setSub(statusRes.data);
            setSuccess('Payment verified successfully! Access is now active.');
            if (onStatusUpdate) onStatusUpdate(statusRes.data);
            await fetchSubscriptionData();
          }
        } catch {
          // Ignore polling errors
        }
      }, 3500);

    } catch (err) {
      setError(err.response?.data?.message || 'Could not initiate checkout session');
    } finally {
      setCheckoutLoading(false);
    }
  }

  // Sandbox Test Simulator (for evaluation / testing without live bank account)
  async function handleSimulateGatewayConfirmation() {
    if (!pendingCheckout?.trackerToken) {
      setError('Please initiate checkout first to generate a payment tracker token');
      return;
    }

    try {
      const { data } = await api.post('/subscription/simulate-confirmation', {
        trackerToken: pendingCheckout.trackerToken,
      });

      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
      setPendingCheckout(null);
      setSuccess(data.message);
      await fetchSubscriptionData();
    } catch (err) {
      setError(err.response?.data?.message || 'Simulation failed');
    }
  }

  // Activate Offline License (for disconnected / on-premise local server deployments)
  async function handleActivateOfflineLicense() {
    if (!offlineKeyInput.trim()) return;
    setError('');
    setSuccess('');
    setOfflineLoading(true);

    try {
      const { data } = await api.post('/subscription/activate-offline-license', {
        licenseKey: offlineKeyInput.trim(),
      });

      setSuccess(data.message);
      setOfflineKeyInput('');
      await fetchSubscriptionData();
    } catch (err) {
      setError(err.response?.data?.message || 'Offline license activation failed');
    } finally {
      setOfflineLoading(false);
    }
  }

  // Submit Easypaisa transfer TID for +92 3319300535
  async function handleSubmitEasypaisa(e) {
    e.preventDefault();
    if (!easypaisaTid.trim()) return;
    setError('');
    setSuccess('');
    setEasypaisaLoading(true);

    try {
      const { data } = await api.post('/subscription/easypaisa-submit', {
        planTier: selectedTier,
        transactionReference: easypaisaTid.trim(),
        senderAccount: easypaisaSender.trim(),
        renewalMethod,
      });

      setSuccess(data.message);
      setEasypaisaTid('');
      setEasypaisaSender('');
      await fetchSubscriptionData();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to submit Easypaisa transfer reference');
    } finally {
      setEasypaisaLoading(false);
    }
  }

  if (loading) {
    return (
      <div style={{ padding: '2rem', textAlign: 'center', color: '#64748b' }}>
        Loading subscription & billing details...
      </div>
    );
  }

  const isSuspended = sub?.status === 'SUSPENDED' || sub?.status === 'PENDING_PAYMENT';
  const inGrace = sub?.inGracePeriod;
  const inTrial = sub?.status === 'TRIAL';
  const isActive = sub?.status === 'ACTIVE';
  const isOffline = sub?.connectivity?.isOfflineMode;
  const easypaisaAccount = sub?.easypaisaAccount || {
    provider: 'EASYPAISA',
    accountNumber: '+92 3319300535',
    accountTitle: 'HQ Smart Inventory',
  };
  const availablePlans = sub?.plans || [
    { tier: 'STARTER', name: 'HQ Starter Wholesale Suite', pricePKR: 500 },
    { tier: 'GROWTH', name: 'HQ Growth Multi-Warehouse', pricePKR: 5000 },
    { tier: 'ENTERPRISE', name: 'HQ Enterprise Wholesale Suite', pricePKR: 15000 },
  ];
  const activePlan = availablePlans.find(p => p.tier === selectedTier) || availablePlans[0];

  return (
    <div style={{ maxWidth: '1000px', margin: '0 auto', padding: '1.5rem' }}>
      {/* Page Header & Connectivity Badge */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.5rem' }}>
        <div>
          <h1 style={{ fontSize: '1.75rem', fontWeight: '800', color: '#0f172a', margin: 0 }}>
            Subscription & Licensing Portal
          </h1>
          <p style={{ color: '#64748b', fontSize: '0.9rem', marginTop: '0.25rem' }}>
            Manage online merchant payment gateways, local server offline licenses, and auto-renewals.
          </p>
        </div>
        <div style={{ textAlign: 'right' }}>
          <span
            style={{
              display: 'inline-block',
              padding: '0.35rem 0.75rem',
              backgroundColor: isOffline ? '#ecfdf5' : '#eff6ff',
              color: isOffline ? '#047857' : '#1d4ed8',
              border: `1px solid ${isOffline ? '#a7f3d0' : '#bfdbfe'}`,
              borderRadius: '9999px',
              fontSize: '0.75rem',
              fontWeight: '700',
            }}
          >
            {isOffline ? '⚡ Local On-Premise Server (Offline Ready)' : '🌐 Cloud Hybrid Server'}
          </span>
          <div style={{ fontSize: '0.7rem', color: '#64748b', marginTop: '0.25rem' }}>
            Target: {sub?.connectivity?.databaseTarget || 'MongoDB'}
          </div>
        </div>
      </div>

      {/* Notifications */}
      {error && (
        <div style={{ padding: '0.75rem 1rem', backgroundColor: '#fef2f2', border: '1px solid #f87171', borderRadius: '0.375rem', color: '#991b1b', marginBottom: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{error}</span>
          <button onClick={() => setError('')} style={{ background: 'none', border: 'none', color: '#991b1b', cursor: 'pointer', fontWeight: 'bold' }}>✕</button>
        </div>
      )}
      {success && (
        <div style={{ padding: '0.75rem 1rem', backgroundColor: '#f0fdf4', border: '1px solid #4ade80', borderRadius: '0.375rem', color: '#166534', marginBottom: '1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{success}</span>
          <button onClick={() => setSuccess('')} style={{ background: 'none', border: 'none', color: '#166534', cursor: 'pointer', fontWeight: 'bold' }}>✕</button>
        </div>
      )}

      {/* Current Status Alert Banners */}
      {isSuspended && (
        <div style={{ padding: '1rem 1.25rem', backgroundColor: '#fef2f2', border: '2px solid #ef4444', borderRadius: '0.5rem', marginBottom: '1.5rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <span style={{ fontSize: '1.5rem' }}>🔒</span>
            <div>
              <strong style={{ color: '#991b1b', fontSize: '1.05rem' }}>Application Access Suspended (Payment Required)</strong>
              <p style={{ color: '#7f1d1d', margin: '0.25rem 0 0 0', fontSize: '0.85rem' }}>
                Your paid period and 3-day grace period have concluded. Normal inventory and sales operations are locked.
                <strong> Note: Your organization catalog, orders, and accounting records are completely preserved.</strong>
                Complete payment or activate an offline license below to immediately restore full access.
              </p>
            </div>
          </div>
        </div>
      )}

      {inGrace && (
        <div style={{ padding: '1rem 1.25rem', backgroundColor: '#fffbeb', border: '2px solid #f59e0b', borderRadius: '0.5rem', marginBottom: '1.5rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <span style={{ fontSize: '1.5rem' }}>⚠️</span>
            <div>
              <strong style={{ color: '#92400e', fontSize: '1.05rem' }}>
                Grace Period Active ({sub?.graceDaysRemaining || 3} Calendar Days Remaining)
              </strong>
              <p style={{ color: '#78350f', margin: '0.25rem 0 0 0', fontSize: '0.85rem' }}>
                Your paid subscription period ended on {new Date(sub.currentPeriodEnd).toLocaleDateString()}.
                You are currently in the 3-day grace period ending on <strong>{new Date(sub.gracePeriodEnd).toLocaleDateString()}</strong>.
                Access remains open. Renew now to avoid operational disruption.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Plan Card & Payment Action */}
      <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 0.8fr', gap: '1.5rem', marginBottom: '2rem' }}>
        {/* Left: Plan Overview */}
        <div style={{ backgroundColor: '#fff', border: '1px solid #e2e8f0', borderRadius: '0.5rem', padding: '1.5rem', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <span style={{ padding: '0.25rem 0.5rem', backgroundColor: '#eff6ff', color: '#2563eb', borderRadius: '0.25rem', fontSize: '0.75rem', fontWeight: '700', textTransform: 'uppercase' }}>
                SaaS Enterprise Wholesale
              </span>
              <h2 style={{ fontSize: '1.5rem', fontWeight: '800', color: '#0f172a', margin: '0.5rem 0 0 0' }}>
                {sub?.planName || 'HQ Enterprise Wholesale Suite'}
              </h2>
            </div>
            <div>
              {isActive && (
                <span style={{ padding: '0.35rem 0.75rem', backgroundColor: '#f0fdf4', color: '#16a34a', border: '1px solid #86efac', borderRadius: '9999px', fontSize: '0.8rem', fontWeight: '700' }}>
                  ✓ ACTIVE
                </span>
              )}
              {inTrial && (
                <span style={{ padding: '0.35rem 0.75rem', backgroundColor: '#eff6ff', color: '#1d4ed8', border: '1px solid #93c5fd', borderRadius: '9999px', fontSize: '0.8rem', fontWeight: '700' }}>
                  ✨ 14-DAY TRIAL
                </span>
              )}
              {inGrace && (
                <span style={{ padding: '0.35rem 0.75rem', backgroundColor: '#fef3c7', color: '#b45309', border: '1px solid #fde68a', borderRadius: '9999px', fontSize: '0.8rem', fontWeight: '700' }}>
                  ⏳ GRACE PERIOD
                </span>
              )}
              {isSuspended && (
                <span style={{ padding: '0.35rem 0.75rem', backgroundColor: '#fef2f2', color: '#dc2626', border: '1px solid #fca5a5', borderRadius: '9999px', fontSize: '0.8rem', fontWeight: '700' }}>
                  ✕ SUSPENDED
                </span>
              )}
            </div>
          </div>

          <div style={{ marginTop: '1.25rem', display: 'flex', alignItems: 'baseline', gap: '0.5rem' }}>
            <span style={{ fontSize: '2.25rem', fontWeight: '900', color: '#0f172a' }}>PKR {activePlan.pricePKR.toLocaleString()}</span>
            <span style={{ fontSize: '0.9rem', color: '#64748b' }}>/ month (billed monthly)</span>
          </div>

          {/* Tier Selection */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.5rem', marginTop: '1rem' }}>
            {availablePlans.map(plan => (
              <button
                key={plan.tier}
                type="button"
                onClick={() => setSelectedTier(plan.tier)}
                style={{
                  padding: '0.6rem',
                  borderRadius: '0.375rem',
                  border: selectedTier === plan.tier ? '2px solid #2563eb' : '1px solid #cbd5e1',
                  backgroundColor: selectedTier === plan.tier ? '#eff6ff' : '#f8fafc',
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                <div style={{ fontSize: '0.7rem', fontWeight: '800', color: selectedTier === plan.tier ? '#2563eb' : '#475569' }}>{plan.tier}</div>
                <div style={{ fontSize: '0.95rem', fontWeight: '800', color: '#0f172a' }}>PKR {plan.pricePKR.toLocaleString()}</div>
              </button>
            ))}
          </div>

          <ul style={{ margin: '1.25rem 0', padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '0.5rem', fontSize: '0.875rem', color: '#334155' }}>
            <li>✓ Full Multi-Warehouse Stock & Quarantined Damaged Goods Tracking</li>
            <li>✓ Pakistani Wholesale Garments & B2B Customer Credit Accounts</li>
            <li>✓ Double-Entry General Ledger, Supplier Payables & Cash/Bank Books</li>
            <li>✓ 3 Calendar Days Grace Period after every billing cycle</li>
            <li>✓ Early renewals automatically extend forward from current period end</li>
            <li>✓ Works 100% Offline with local MongoDB & cryptographic licenses</li>
          </ul>

          {sub?.currentPeriodEnd && (
            <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: '1rem', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', fontSize: '0.85rem' }}>
              <div>
                <span style={{ color: '#64748b' }}>Paid Period Through:</span>
                <div style={{ fontWeight: '700', color: '#0f172a', marginTop: '0.2rem' }}>
                  {new Date(sub.currentPeriodEnd).toLocaleDateString(undefined, { dateStyle: 'long' })}
                  {isActive && <span style={{ color: '#16a34a', marginLeft: '0.3rem' }}>({sub.daysRemaining} days left)</span>}
                </div>
              </div>
              <div>
                <span style={{ color: '#64748b' }}>Grace Period Extension:</span>
                <div style={{ fontWeight: '700', color: '#b45309', marginTop: '0.2rem' }}>
                  {new Date(sub.gracePeriodEnd).toLocaleDateString(undefined, { dateStyle: 'long' })}
                </div>
              </div>
            </div>
          )}

          {sub?.offlineLicense?.licensedUntil && (
            <div style={{ marginTop: '0.75rem', padding: '0.5rem 0.75rem', backgroundColor: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '0.375rem', fontSize: '0.8rem', color: '#166534' }}>
              ⚡ <strong>Local Offline License Active:</strong> Valid until {new Date(sub.offlineLicense.licensedUntil).toLocaleDateString()} without internet access.
            </div>
          )}
        </div>

        {/* Right: Payment & Renewal Controls */}
        <div style={{ backgroundColor: '#fff', border: '1px solid #e2e8f0', borderRadius: '0.5rem', padding: '1.5rem', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
          <div>
            <h3 style={{ fontSize: '1.1rem', fontWeight: '700', margin: '0 0 1rem 0', color: '#0f172a' }}>
              Renewal Method
            </h3>

            {/* Manual vs Auto-Renew Selection */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '0.75rem',
                  padding: '0.75rem',
                  border: renewalMethod === 'MANUAL' ? '2px solid #2563eb' : '1px solid #cbd5e1',
                  borderRadius: '0.375rem',
                  backgroundColor: renewalMethod === 'MANUAL' ? '#eff6ff' : '#fff',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="radio"
                  name="renewalMethod"
                  value="MANUAL"
                  checked={renewalMethod === 'MANUAL'}
                  onChange={() => handleUpdateRenewalPreference('MANUAL')}
                  style={{ marginTop: '0.2rem' }}
                />
                <div>
                  <strong style={{ fontSize: '0.9rem', color: '#0f172a' }}>Manual Renewal (Pay on Demand)</strong>
                  <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.75rem', color: '#64748b' }}>
                    Pay each month through the hosted checkout page. Reminders sent before due date and during 3-day grace.
                  </p>
                </div>
              </label>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '0.75rem',
                  padding: '0.75rem',
                  border: renewalMethod === 'AUTO_RENEW' ? '2px solid #2563eb' : '1px solid #cbd5e1',
                  borderRadius: '0.375rem',
                  backgroundColor: renewalMethod === 'AUTO_RENEW' ? '#eff6ff' : '#fff',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="radio"
                  name="renewalMethod"
                  value="AUTO_RENEW"
                  checked={renewalMethod === 'AUTO_RENEW'}
                  onChange={() => handleUpdateRenewalPreference('AUTO_RENEW')}
                  style={{ marginTop: '0.2rem' }}
                />
                <div>
                  <strong style={{ fontSize: '0.9rem', color: '#0f172a' }}>Automatic Renewal (Recurring PKR {activePlan.pricePKR.toLocaleString()})</strong>
                  <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.75rem', color: '#64748b' }}>
                    Authorizes recurring charge of PKR {activePlan.pricePKR.toLocaleString()} on renewal date. Turn off anytime; access continues through paid period.
                  </p>
                </div>
              </label>
            </div>
          </div>

          {/* Checkout Button */}
          <div style={{ marginTop: '1.5rem' }}>
            <button
              onClick={handleInitiateCheckout}
              disabled={checkoutLoading}
              style={{
                width: '100%',
                padding: '0.875rem',
                backgroundColor: '#2563eb',
                color: '#fff',
                border: 'none',
                borderRadius: '0.375rem',
                fontWeight: '700',
                fontSize: '1rem',
                cursor: 'pointer',
                boxShadow: '0 4px 6px -1px rgba(37, 99, 235, 0.2)',
              }}
            >
              {checkoutLoading ? 'Preparing Hosted Checkout...' : `Pay PKR ${activePlan.pricePKR.toLocaleString()} via Safepay / PayFast`}
            </button>
            <span style={{ display: 'block', fontSize: '0.75rem', color: '#64748b', textAlign: 'center', marginTop: '0.5rem' }}>
              Or pay directly via Easypaisa ({easypaisaAccount.accountNumber}) below.
            </span>
          </div>
        </div>
      </div>

      {/* Easypaisa Direct Subscription Payment Card */}
      <div style={{ backgroundColor: '#fff', border: '1px solid #bbf7d0', borderRadius: '0.5rem', padding: '1.5rem', marginBottom: '2rem', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #f1f5f9', paddingBottom: '0.75rem', marginBottom: '1rem', gap: '1rem', flexWrap: 'wrap' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: '700', color: '#065f46' }}>
              Easypaisa Mobile Account Payment (Pakistan)
            </h3>
            <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.82rem', color: '#475569' }}>
              Send <strong>PKR {activePlan.pricePKR.toLocaleString()}</strong> for <strong>{activePlan.name}</strong> to our official Easypaisa account, then submit your Transaction ID (TID).
            </p>
          </div>
          <div style={{ padding: '0.5rem 0.85rem', backgroundColor: '#ecfdf5', border: '1px solid #6ee7b7', borderRadius: '0.375rem', textAlign: 'right' }}>
            <div style={{ fontSize: '0.7rem', fontWeight: '700', color: '#047857', textTransform: 'uppercase' }}>Official Easypaisa Number</div>
            <div style={{ fontSize: '1.05rem', fontWeight: '800', color: '#064e3b', fontFamily: 'monospace' }}>{easypaisaAccount.accountNumber}</div>
          </div>
        </div>

        <form onSubmit={handleSubmitEasypaisa} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: '0.75rem', alignItems: 'end' }}>
          <div>
            <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: '600', color: '#475569', marginBottom: '0.35rem' }}>
              Easypaisa Transaction ID (TID) *
            </label>
            <input
              type="text"
              required
              minLength={6}
              placeholder="e.g. 241987654321"
              value={easypaisaTid}
              onChange={(e) => setEasypaisaTid(e.target.value)}
              style={{ width: '100%', boxSizing: 'border-box', padding: '0.5rem 0.75rem', border: '1px solid #cbd5e1', borderRadius: '0.375rem', fontSize: '0.85rem' }}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: '600', color: '#475569', marginBottom: '0.35rem' }}>
              Your Easypaisa Number (Optional)
            </label>
            <input
              type="text"
              placeholder="e.g. +92 3XX XXXXXXX"
              value={easypaisaSender}
              onChange={(e) => setEasypaisaSender(e.target.value)}
              style={{ width: '100%', boxSizing: 'border-box', padding: '0.5rem 0.75rem', border: '1px solid #cbd5e1', borderRadius: '0.375rem', fontSize: '0.85rem' }}
            />
          </div>
          <button
            type="submit"
            disabled={easypaisaLoading || !easypaisaTid.trim()}
            style={{
              padding: '0.55rem 1.15rem',
              backgroundColor: '#059669',
              color: '#fff',
              border: 'none',
              borderRadius: '0.375rem',
              fontWeight: '700',
              fontSize: '0.85rem',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            {easypaisaLoading ? 'Submitting...' : 'Submit Easypaisa TID'}
          </button>
        </form>
      </div>

      {/* Offline Cryptographic License Activation Card */}
      <div style={{ backgroundColor: '#fff', border: '1px solid #cbd5e1', borderRadius: '0.5rem', padding: '1.5rem', marginBottom: '2rem', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #f1f5f9', paddingBottom: '0.75rem', marginBottom: '1rem' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: '700', color: '#0f172a' }}>
              ⚡ Local Server Offline Licensing (Zero Internet Required)
            </h3>
            <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.8rem', color: '#64748b' }}>
              Deploy on a local warehouse computer or private LAN without internet access. Activate a bounded, cryptographically verified license.
            </p>
          </div>
          <span style={{ padding: '0.25rem 0.5rem', backgroundColor: '#f1f5f9', borderRadius: '0.25rem', fontSize: '0.75rem', fontWeight: '600', color: '#475569' }}>
            HMAC-SHA256 Signed
          </span>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: '1rem', alignItems: 'center' }}>
          <div>
            <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: '600', color: '#475569', marginBottom: '0.35rem' }}>
              Enter Offline License Key
            </label>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <input
                type="text"
                placeholder="Paste Base64 cryptographic license token..."
                value={offlineKeyInput}
                onChange={(e) => setOfflineKeyInput(e.target.value)}
                style={{ flex: 1, padding: '0.5rem 0.75rem', border: '1px solid #cbd5e1', borderRadius: '0.375rem', fontSize: '0.85rem' }}
              />
              <button
                onClick={() => handleActivateOfflineLicense(false)}
                disabled={offlineLoading || !offlineKeyInput}
                style={{
                  padding: '0.5rem 1rem',
                  backgroundColor: '#0f172a',
                  color: '#fff',
                  border: 'none',
                  borderRadius: '0.375rem',
                  fontWeight: '600',
                  fontSize: '0.85rem',
                  cursor: 'pointer',
                }}
              >
                {offlineLoading ? 'Verifying...' : 'Activate Key'}
              </button>
            </div>
          </div>

          <div>
            <span style={{ display: 'block', fontSize: '0.8rem', color: '#64748b', marginBottom: '0.35rem' }}>
              Vendor Authority Trust Boundary:
            </span>
            <div style={{ padding: '0.625rem 0.85rem', backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '0.375rem', fontSize: '0.8rem', color: '#475569', lineHeight: '1.4' }}>
              🔒 <strong>Cryptographic License Guard:</strong> Offline licenses are bound to this Organization ID (<code>{sub?.organizationId?.slice(-8)}</code>) and signed with the vendor master authority key. To issue a key, run the vendor CLI: <br />
              <code style={{ fontSize: '0.75rem', color: '#0f172a' }}>node src/scripts/vendor_issue_license.js --orgId {sub?.organizationId}</code>
            </div>
          </div>
        </div>
      </div>

      {/* Payment Pending Modal / Verification Tracker */}
      {pendingCheckout && (
        <div style={{ backgroundColor: '#fff', border: '2px solid #3b82f6', borderRadius: '0.5rem', padding: '1.5rem', marginBottom: '2rem', boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #e2e8f0', paddingBottom: '0.75rem', marginBottom: '1rem' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <span className="spinner" style={{ display: 'inline-block', width: '1rem', height: '1rem', border: '2px solid #3b82f6', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 1s linear infinite' }} />
              <h3 style={{ margin: 0, fontSize: '1.15rem', color: '#1e40af' }}>
                Payment Pending Server Verification
              </h3>
            </div>
            <button onClick={() => setPendingCheckout(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748b' }}>✕</button>
          </div>

          <p style={{ color: '#334155', fontSize: '0.875rem' }}>
            A hosted payment session has been generated. Complete checkout through your merchant provider.
            Your server will verify the transaction reference, amount (PKR {pendingCheckout.amount}), and currency via server-to-server webhook before extending access.
          </p>

          <div style={{ backgroundColor: '#f8fafc', padding: '1rem', borderRadius: '0.375rem', fontFamily: 'monospace', fontSize: '0.8rem', color: '#475569', marginBottom: '1rem' }}>
            <div>Tracker Token: <strong>{pendingCheckout.trackerToken}</strong></div>
            <div>Transaction Ref: <strong>{pendingCheckout.transactionReference}</strong></div>
            <div>Amount: <strong>PKR {pendingCheckout.amount}.00</strong></div>
            <div>Renewal Type: <strong>{pendingCheckout.renewalMethod}</strong></div>
          </div>

          <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
            <a
              href={pendingCheckout.checkoutUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                display: 'inline-block',
                padding: '0.625rem 1.25rem',
                backgroundColor: '#10b981',
                color: '#fff',
                textDecoration: 'none',
                borderRadius: '0.375rem',
                fontWeight: '600',
                fontSize: '0.875rem',
              }}
            >
              Open Hosted Checkout Window ↗
            </a>

            {/* Sandbox Simulator Button for Viva & Testing */}
            <button
              onClick={handleSimulateGatewayConfirmation}
              style={{
                padding: '0.625rem 1.25rem',
                backgroundColor: '#f59e0b',
                color: '#fff',
                border: 'none',
                borderRadius: '0.375rem',
                fontWeight: '600',
                fontSize: '0.875rem',
                cursor: 'pointer',
              }}
            >
              ⚡ Simulate Verified Gateway Webhook (Sandbox Test)
            </button>
          </div>
        </div>
      )}

      {/* Billing & Payment History */}
      <div style={{ backgroundColor: '#fff', border: '1px solid #e2e8f0', borderRadius: '0.5rem', overflow: 'hidden', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
        <div style={{ padding: '1rem 1.25rem', backgroundColor: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
          <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: '700', color: '#0f172a' }}>
            Payment History & Invoices
          </h3>
        </div>

        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.875rem' }}>
          <thead>
            <tr style={{ backgroundColor: '#f1f5f9', color: '#475569', borderBottom: '1px solid #e2e8f0' }}>
              <th style={{ padding: '0.75rem 1rem' }}>Transaction Ref</th>
              <th style={{ padding: '0.75rem 1rem' }}>Date</th>
              <th style={{ padding: '0.75rem 1rem' }}>Gateway / Method</th>
              <th style={{ padding: '0.75rem 1rem' }}>Type</th>
              <th style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>Amount</th>
              <th style={{ padding: '0.75rem 1rem', textAlign: 'center' }}>Status</th>
            </tr>
          </thead>
          <tbody>
            {payments.length === 0 ? (
              <tr>
                <td colSpan="6" style={{ padding: '2rem', textAlign: 'center', color: '#94a3b8' }}>
                  No payment records found. Initiate checkout or activate an offline license above.
                </td>
              </tr>
            ) : (
              payments.map((p) => (
                <tr key={p._id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                  <td style={{ padding: '0.75rem 1rem', fontWeight: '600', color: '#0f172a', fontFamily: 'monospace' }}>
                    {p.transactionReference || p.trackerToken || 'N/A'}
                  </td>
                  <td style={{ padding: '0.75rem 1rem', color: '#64748b' }}>
                    {new Date(p.createdAt).toLocaleDateString()}
                  </td>
                  <td style={{ padding: '0.75rem 1rem', color: '#334155' }}>
                    {p.paymentMethod} ({p.gateway})
                  </td>
                  <td style={{ padding: '0.75rem 1rem' }}>
                    <span style={{ fontSize: '0.75rem', padding: '0.15rem 0.4rem', backgroundColor: '#f1f5f9', color: '#475569', borderRadius: '0.25rem' }}>
                      {p.renewalType}
                    </span>
                  </td>
                  <td style={{ padding: '0.75rem 1rem', textAlign: 'right', fontWeight: '700', color: '#0f172a' }}>
                    {formatPrice(p.amount)}
                  </td>
                  <td style={{ padding: '0.75rem 1rem', textAlign: 'center' }}>
                    <span
                      style={{
                        padding: '0.2rem 0.5rem',
                        borderRadius: '9999px',
                        fontSize: '0.75rem',
                        fontWeight: '700',
                        backgroundColor: p.status === 'SUCCESS' ? '#f0fdf4' : (p.status === 'PENDING' ? '#fffbeb' : '#fef2f2'),
                        color: p.status === 'SUCCESS' ? '#16a34a' : (p.status === 'PENDING' ? '#b45309' : '#dc2626'),
                      }}
                    >
                      {p.status}
                    </span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
