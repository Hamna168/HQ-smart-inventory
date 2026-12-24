import { useState, useEffect, useRef } from 'react';
import { api } from '../api';
import { useCurrency } from '../context/CurrencyContext';

export default function Subscription({ onStatusUpdate }) {
  const { formatPrice } = useCurrency();
  const [sub, setSub] = useState(null);
  const [payments, setPayments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Renewal & plan selection
  const [renewalMethod, setRenewalMethod] = useState('MANUAL');
  const [selectedTier, setSelectedTier] = useState('STARTER');

  // Easypaisa Pay (+92 3319300535) state
  const [easypaisaTid, setEasypaisaTid] = useState('');
  const [easypaisaSender, setEasypaisaSender] = useState('');
  const [easypaisaLoading, setEasypaisaLoading] = useState(false);
  const [pendingPayment, setPendingPayment] = useState(null);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [copiedNumber, setCopiedNumber] = useState(false);
  const pollTimerRef = useRef(null);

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
      if (['STARTER', 'GROWTH'].includes(subRes.data.planTier)) {
        setSelectedTier(subRes.data.planTier);
      } else {
        setSelectedTier('STARTER');
      }
      const latestPending = (pmtRes.data || []).find(p => ['PENDING', 'PAYMENT_PENDING'].includes(p.status) && p.gateway === 'EASYPAISA');
      setPendingPayment(latestPending || null);
      if (onStatusUpdate) {
        onStatusUpdate(subRes.data);
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load subscription details');
    } finally {
      setLoading(false);
    }
  }

  function startAutoVerifyPolling() {
    if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    pollTimerRef.current = setInterval(async () => {
      try {
        const { data } = await api.post('/subscription/easypaisa-check');
        if (data.verified) {
          clearInterval(pollTimerRef.current);
          setPendingPayment(null);
          setSuccess('Easypaisa payment automatically verified! Your subscription is now active.');
          await fetchSubscriptionData();
        }
      } catch {
        // Ignore transient polling errors
      }
    }, 4000);
  }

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

      setEasypaisaTid('');
      setEasypaisaSender('');
      setSuccess(data.message);

      if (!data.autoVerified) {
        setPendingPayment({
          trackerToken: data.trackerToken,
          transactionReference: data.transactionReference,
          amount: data.amount,
          renewalType: renewalMethod,
        });
        startAutoVerifyPolling();
      } else {
        setPendingPayment(null);
      }

      await fetchSubscriptionData();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to submit Easypaisa transfer reference');
    } finally {
      setEasypaisaLoading(false);
    }
  }

  async function handleCheckNow() {
    const tid = pendingPayment?.transactionReference || pendingPayment?.trackerToken;
    setError('');
    setSuccess('');
    setCheckingStatus(true);
    try {
      const endpoint = tid
        ? `/subscriptions/payment-status/${encodeURIComponent(tid)}`
        : '/subscription/easypaisa-check';
      const { data } = tid
        ? await api.get(endpoint)
        : await api.post(endpoint);

      const isApproved =
        data.status === 'APPROVED' ||
        data.verified === true ||
        data.subscriptionStatus === 'ACTIVE';

      if (isApproved) {
        if (pollTimerRef.current) clearInterval(pollTimerRef.current);
        setPendingPayment(null);
        setSuccess(`APPROVED / ACTIVE: EasyPaisa payment ${tid || ''} verified! Your ${data.planTier || 'Starter'} plan is now active.`);
        await fetchSubscriptionData();
      } else if (data.status === 'REJECTED') {
        if (pollTimerRef.current) clearInterval(pollTimerRef.current);
        setPendingPayment(null);
        setError(`REJECTED: ${data.failureReason || 'Payment could not be verified. Please double-check your TID and resubmit.'}`);
        await fetchSubscriptionData();
      } else {
        setSuccess(`Status: PENDING — TID ${tid || ''} is awaiting verification or Platform Admin approval.`);
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Verification check failed');
    } finally {
      setCheckingStatus(false);
    }
  }

  async function handleInitiateEasypaisa() {
    setError('');
    setSuccess('');
    setEasypaisaLoading(true);
    try {
      const { data } = await api.post('/subscription/easypaisa-initiate', {
        planTier: selectedTier,
        renewalMethod,
      });
      setPendingPayment({
        trackerToken: data.gatewayTrackerToken,
        gatewayTrackerToken: data.gatewayTrackerToken,
        transactionReference: data.gatewayTrackerToken,
        amount: data.amount,
        status: data.status,
        renewalType: renewalMethod,
      });
      setSuccess(data.message);
      await fetchSubscriptionData();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to initiate EasyPaisa payment session');
    } finally {
      setEasypaisaLoading(false);
    }
  }

  async function handleSimulateSandboxConfirmation() {
    const token = pendingPayment?.gatewayTrackerToken || pendingPayment?.trackerToken;
    if (!token) return;
    try {
      const { data } = await api.post('/subscription/easypaisa-mock-webhook', {
        gatewayTrackerToken: token,
      });
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
      setPendingPayment(null);
      setSuccess(data.message);
      await fetchSubscriptionData();
    } catch (err) {
      setError(err.response?.data?.message || 'Sandbox webhook trigger failed');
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
  const isDev = Boolean(sub?.connectivity?.isDevelopment);
  const easypaisaAccount = sub?.easypaisaAccount || {
    provider: 'EASYPAISA',
    accountNumber: '+92 3319300535',
    accountTitle: 'HQ Smart Inventory',
  };

  const availablePlans = sub?.plans || [
    { tier: 'STARTER', name: 'Starter B2B Suite', pricePKR: 500, available: true, comingSoon: false },
    { tier: 'GROWTH', name: 'Growth B2B & Marketplace Suite', pricePKR: 1500, available: true, comingSoon: false },
    { tier: 'ENTERPRISE', name: 'Enterprise B2B Suite', pricePKR: null, available: false, comingSoon: true, statusLabel: 'Coming Soon' },
  ];
  const activePlan = availablePlans.find(p => p.tier === selectedTier && p.available) || availablePlans[0];

  return (
    <div style={{ maxWidth: '1000px', margin: '0 auto', padding: '1.5rem' }}>
      {/* Page Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.5rem', gap: '1rem', flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ fontSize: '1.75rem', fontWeight: '800', color: '#0f172a', margin: 0 }}>
            Subscription & Easypaisa Billing
          </h1>
          <p style={{ color: '#64748b', fontSize: '0.9rem', marginTop: '0.25rem' }}>
            Subscribe and renew securely via Easypaisa Pay ({easypaisaAccount.accountNumber}) with automatic payment verification.
          </p>
        </div>
        <span
          style={{
            display: 'inline-block',
            padding: '0.35rem 0.75rem',
            backgroundColor: '#ecfdf5',
            color: '#047857',
            border: '1px solid #a7f3d0',
            borderRadius: '9999px',
            fontSize: '0.75rem',
            fontWeight: '700',
          }}
        >
          Easypaisa Pay Only ({easypaisaAccount.accountNumber})
        </span>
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

      {/* Status Alert Banners */}
      {isSuspended && (
        <div style={{ padding: '1rem 1.25rem', backgroundColor: '#fef2f2', border: '2px solid #ef4444', borderRadius: '0.5rem', marginBottom: '1.5rem' }}>
          <strong style={{ color: '#991b1b', fontSize: '1.05rem' }}>🔒 Application Access Suspended (Payment Required)</strong>
          <p style={{ color: '#7f1d1d', margin: '0.25rem 0 0 0', fontSize: '0.85rem' }}>
            Your paid period and 3-day grace period have concluded. Your inventory, orders, and accounting records are safely preserved.
            Send your plan fee via Easypaisa to <strong>{easypaisaAccount.accountNumber}</strong> and submit your TID below to restore access.
          </p>
        </div>
      )}

      {inGrace && (
        <div style={{ padding: '1rem 1.25rem', backgroundColor: '#fffbeb', border: '2px solid #f59e0b', borderRadius: '0.5rem', marginBottom: '1.5rem' }}>
          <strong style={{ color: '#92400e', fontSize: '1.05rem' }}>
            ⏳ Grace Period Active ({sub?.graceDaysRemaining || 3} Calendar Days Remaining)
          </strong>
          <p style={{ color: '#78350f', margin: '0.25rem 0 0 0', fontSize: '0.85rem' }}>
            Your paid subscription period ended on {new Date(sub.currentPeriodEnd).toLocaleDateString()}.
            Your 3-day grace period ends on <strong>{new Date(sub.gracePeriodEnd).toLocaleDateString()}</strong>. Renew via Easypaisa now to avoid interruption.
          </p>
        </div>
      )}

      {/* Plan Card & Renewal Controls */}
      <div style={{ display: 'grid', gridTemplateColumns: '1.25fr 0.75fr', gap: '1.5rem', marginBottom: '2rem' }}>
        {/* Left: Plans */}
        <div style={{ backgroundColor: '#fff', border: '1px solid #e2e8f0', borderRadius: '0.5rem', padding: '1.5rem', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <span style={{ padding: '0.25rem 0.5rem', backgroundColor: '#ecfdf5', color: '#047857', borderRadius: '0.25rem', fontSize: '0.75rem', fontWeight: '700', textTransform: 'uppercase' }}>
                SaaS Subscription Plans
              </span>
              <h2 style={{ fontSize: '1.45rem', fontWeight: '800', color: '#0f172a', margin: '0.5rem 0 0 0' }}>
                {activePlan.name}
              </h2>
            </div>
            <div>
              {isActive && <span style={{ padding: '0.35rem 0.75rem', backgroundColor: '#f0fdf4', color: '#16a34a', border: '1px solid #86efac', borderRadius: '9999px', fontSize: '0.8rem', fontWeight: '700' }}>✓ ACTIVE</span>}
              {inTrial && <span style={{ padding: '0.35rem 0.75rem', backgroundColor: '#eff6ff', color: '#1d4ed8', border: '1px solid #93c5fd', borderRadius: '9999px', fontSize: '0.8rem', fontWeight: '700' }}>✨ 14-DAY TRIAL</span>}
              {inGrace && <span style={{ padding: '0.35rem 0.75rem', backgroundColor: '#fef3c7', color: '#b45309', border: '1px solid #fde68a', borderRadius: '9999px', fontSize: '0.8rem', fontWeight: '700' }}>⏳ GRACE PERIOD</span>}
              {isSuspended && <span style={{ padding: '0.35rem 0.75rem', backgroundColor: '#fef2f2', color: '#dc2626', border: '1px solid #fca5a5', borderRadius: '9999px', fontSize: '0.8rem', fontWeight: '700' }}>✕ SUSPENDED</span>}
            </div>
          </div>

          <div style={{ marginTop: '1.25rem', display: 'flex', alignItems: 'baseline', gap: '0.5rem' }}>
            <span style={{ fontSize: '2.25rem', fontWeight: '900', color: '#0f172a' }}>PKR {activePlan.pricePKR.toLocaleString()}</span>
            <span style={{ fontSize: '0.9rem', color: '#64748b' }}>/ month</span>
          </div>

          {/* Tier Selection */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.5rem', marginTop: '1rem' }}>
            {availablePlans.map(plan => {
              const isSelected = selectedTier === plan.tier && plan.available;
              const isDisabled = !plan.available || plan.comingSoon;
              return (
                <button
                  key={plan.tier}
                  type="button"
                  disabled={isDisabled}
                  onClick={() => !isDisabled && setSelectedTier(plan.tier)}
                  style={{
                    padding: '0.65rem',
                    borderRadius: '0.375rem',
                    border: isSelected ? '2px solid #059669' : '1px solid #cbd5e1',
                    backgroundColor: isDisabled ? '#f1f5f9' : (isSelected ? '#ecfdf5' : '#f8fafc'),
                    cursor: isDisabled ? 'not-allowed' : 'pointer',
                    opacity: isDisabled ? 0.75 : 1,
                    textAlign: 'left',
                  }}
                >
                  <div style={{ fontSize: '0.7rem', fontWeight: '800', color: isDisabled ? '#64748b' : (isSelected ? '#059669' : '#475569') }}>
                    {plan.tier}
                  </div>
                  <div style={{ fontSize: '0.92rem', fontWeight: '800', color: isDisabled ? '#64748b' : '#0f172a', marginTop: '0.15rem' }}>
                    {isDisabled ? 'Coming Soon' : `PKR ${plan.pricePKR.toLocaleString()}`}
                  </div>
                </button>
              );
            })}
          </div>

          <ul style={{ margin: '1.25rem 0', padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '0.45rem', fontSize: '0.875rem', color: '#334155' }}>
            {(activePlan.features || []).map((feat, idx) => (
              <li key={idx}>✓ {feat}</li>
            ))}
            <li>✓ 3 Calendar Days Grace Period after every billing cycle</li>
            <li>✓ Early renewals automatically extend forward from current period end</li>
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
        </div>

        {/* Right: Renewal Preference */}
        <div style={{ backgroundColor: '#fff', border: '1px solid #e2e8f0', borderRadius: '0.5rem', padding: '1.5rem', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
          <div>
            <h3 style={{ fontSize: '1.1rem', fontWeight: '700', margin: '0 0 1rem 0', color: '#0f172a' }}>
              Renewal Preference
            </h3>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <label
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '0.75rem',
                  padding: '0.75rem',
                  border: renewalMethod === 'MANUAL' ? '2px solid #059669' : '1px solid #cbd5e1',
                  borderRadius: '0.375rem',
                  backgroundColor: renewalMethod === 'MANUAL' ? '#ecfdf5' : '#fff',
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
                  <strong style={{ fontSize: '0.9rem', color: '#0f172a' }}>Manual Easypaisa Renewal</strong>
                  <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.75rem', color: '#64748b' }}>
                    Send PKR {activePlan.pricePKR.toLocaleString()} via Easypaisa each month and submit your TID.
                  </p>
                </div>
              </label>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '0.75rem',
                  padding: '0.75rem',
                  border: renewalMethod === 'AUTO_RENEW' ? '2px solid #059669' : '1px solid #cbd5e1',
                  borderRadius: '0.375rem',
                  backgroundColor: renewalMethod === 'AUTO_RENEW' ? '#ecfdf5' : '#fff',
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
                  <strong style={{ fontSize: '0.9rem', color: '#0f172a' }}>Auto-Renew Reminder / Recurring (PKR {activePlan.pricePKR.toLocaleString()})</strong>
                  <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.75rem', color: '#64748b' }}>
                    Automatically renews when Easypaisa recurring API is linked, or prompts during grace period.
                  </p>
                </div>
              </label>
            </div>
          </div>

          <div style={{ marginTop: '1.25rem', padding: '0.75rem', backgroundColor: '#f8fafc', borderRadius: '0.375rem', fontSize: '0.78rem', color: '#475569' }}>
            <strong>Plans:</strong> Starter (PKR 500/month) and Growth (PKR 1,500/month with Wholesaler Directory &amp; Buyer Chat) are live now via Easypaisa Pay. Enterprise is coming soon.
          </div>
        </div>
      </div>

      {/* Easypaisa Pay Card (+92 3319300535) */}
      <div style={{ backgroundColor: '#fff', border: '2px solid #10b981', borderRadius: '0.5rem', padding: '1.5rem', marginBottom: '2rem', boxShadow: '0 2px 6px rgba(16,185,129,0.08)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #e2e8f0', paddingBottom: '0.85rem', marginBottom: '1rem', gap: '1rem', flexWrap: 'wrap' }}>
          <div>
            <h3 style={{ margin: 0, fontSize: '1.2rem', fontWeight: '800', color: '#065f46' }}>
              Pay via Easypaisa Mobile Account
            </h3>
            <p style={{ margin: '0.25rem 0 0 0', fontSize: '0.84rem', color: '#475569' }}>
              Send <strong>PKR {activePlan.pricePKR.toLocaleString()}</strong> for <strong>{activePlan.name}</strong> from your Easypaisa App to the account below, then submit your Transaction ID (TID) for automatic verification.
            </p>
          </div>
            <button
              type="button"
              onClick={handleInitiateEasypaisa}
              disabled={easypaisaLoading}
              style={{
                padding: '0.55rem 1rem',
                backgroundColor: '#4f46e5',
                color: '#fff',
                border: 'none',
                borderRadius: '0.375rem',
                fontWeight: '700',
                fontSize: '0.84rem',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {easypaisaLoading ? 'Starting...' : 'Subscribe / Renew with EasyPaisa'}
            </button>
            <div style={{ padding: '0.6rem 0.9rem', backgroundColor: '#ecfdf5', border: '1px solid #6ee7b7', borderRadius: '0.375rem', display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <div>
              <div style={{ fontSize: '0.68rem', fontWeight: '700', color: '#047857', textTransform: 'uppercase' }}>Official Easypaisa Account</div>
              <div style={{ fontSize: '1.1rem', fontWeight: '800', color: '#064e3b', fontFamily: 'monospace' }}>{easypaisaAccount.accountNumber}</div>
            </div>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(easypaisaAccount.accountNumber);
                setCopiedNumber(true);
                setTimeout(() => setCopiedNumber(false), 2000);
              }}
              style={{ padding: '0.35rem 0.6rem', backgroundColor: '#059669', color: '#fff', border: 'none', borderRadius: '0.25rem', fontSize: '0.75rem', fontWeight: '700', cursor: 'pointer' }}
            >
              {copiedNumber ? 'Copied' : 'Copy'}
            </button>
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
              style={{ width: '100%', boxSizing: 'border-box', padding: '0.55rem 0.75rem', border: '1px solid #cbd5e1', borderRadius: '0.375rem', fontSize: '0.88rem' }}
            />
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: '600', color: '#475569', marginBottom: '0.35rem' }}>
              Sender Easypaisa Number (Optional)
            </label>
            <input
              type="text"
              placeholder="e.g. +92 3XX XXXXXXX"
              value={easypaisaSender}
              onChange={(e) => setEasypaisaSender(e.target.value)}
              style={{ width: '100%', boxSizing: 'border-box', padding: '0.55rem 0.75rem', border: '1px solid #cbd5e1', borderRadius: '0.375rem', fontSize: '0.88rem' }}
            />
          </div>
          <button
            type="submit"
            disabled={easypaisaLoading || !easypaisaTid.trim()}
            style={{
              padding: '0.6rem 1.25rem',
              backgroundColor: '#059669',
              color: '#fff',
              border: 'none',
              borderRadius: '0.375rem',
              fontWeight: '700',
              fontSize: '0.88rem',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            {easypaisaLoading ? 'Verifying...' : `Pay & Verify PKR ${activePlan.pricePKR}`}
          </button>
        </form>

        {/* Automatic Verification Status Box */}
        {pendingPayment && (
          <div style={{ marginTop: '1rem', padding: '1rem', backgroundColor: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '0.375rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
              <div>
                <strong style={{ color: '#0f172a', fontSize: '0.92rem' }}>
                  ⏳ Automatic Verification in Progress — TID: <code>{pendingPayment.transactionReference}</code>
                </strong>
                <div style={{ fontSize: '0.8rem', color: '#64748b', marginTop: '0.2rem' }}>
                  Amount: PKR {pendingPayment.amount} • Account: {easypaisaAccount.accountNumber}. Your subscription activates automatically as soon as Easypaisa confirmation is received.
                </div>
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  onClick={handleCheckNow}
                  disabled={checkingStatus}
                  style={{ padding: '0.45rem 0.85rem', backgroundColor: '#0f172a', color: '#fff', border: 'none', borderRadius: '0.375rem', fontSize: '0.8rem', fontWeight: '600', cursor: checkingStatus ? 'wait' : 'pointer', opacity: checkingStatus ? 0.7 : 1 }}
                >
                  {checkingStatus ? 'Checking...' : 'Check Status Now'}
                </button>
                {isDev && (
                  <button
                    type="button"
                    onClick={handleSimulateSandboxConfirmation}
                    style={{ padding: '0.45rem 0.85rem', backgroundColor: '#f59e0b', color: '#fff', border: 'none', borderRadius: '0.375rem', fontSize: '0.8rem', fontWeight: '600', cursor: 'pointer' }}
                  >
                    Trigger Sandbox Webhook (Dev)
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Billing & Payment History */}
      <div style={{ backgroundColor: '#fff', border: '1px solid #e2e8f0', borderRadius: '0.5rem', overflow: 'hidden', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
        <div style={{ padding: '1rem 1.25rem', backgroundColor: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
          <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: '700', color: '#0f172a' }}>
            Easypaisa Payment History
          </h3>
        </div>

        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.875rem' }}>
          <thead>
            <tr style={{ backgroundColor: '#f1f5f9', color: '#475569', borderBottom: '1px solid #e2e8f0' }}>
              <th style={{ padding: '0.75rem 1rem' }}>Easypaisa TID</th>
              <th style={{ padding: '0.75rem 1rem' }}>Date</th>
              <th style={{ padding: '0.75rem 1rem' }}>Method / Account</th>
              <th style={{ padding: '0.75rem 1rem' }}>Plan</th>
              <th style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>Amount</th>
              <th style={{ padding: '0.75rem 1rem', textAlign: 'center' }}>Status</th>
            </tr>
          </thead>
          <tbody>
            {payments.length === 0 ? (
              <tr>
                <td colSpan="6" style={{ padding: '2rem', textAlign: 'center', color: '#94a3b8' }}>
                  No Easypaisa payment records yet. Send your subscription amount to {easypaisaAccount.accountNumber} and submit your TID above.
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
                    Easypaisa ({p.merchantAccount || easypaisaAccount.accountNumber})
                  </td>
                  <td style={{ padding: '0.75rem 1rem' }}>
                    <span style={{ fontSize: '0.75rem', padding: '0.15rem 0.4rem', backgroundColor: '#f1f5f9', color: '#475569', borderRadius: '0.25rem' }}>
                      {p.planTier || 'STARTER'}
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
                        backgroundColor: p.status === 'SUCCESS' ? '#f0fdf4' : (['PENDING', 'PAYMENT_PENDING'].includes(p.status) ? '#fffbeb' : '#fef2f2'),
                        color: p.status === 'SUCCESS' ? '#16a34a' : (['PENDING', 'PAYMENT_PENDING'].includes(p.status) ? '#b45309' : '#dc2626'),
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
