import { useState, useEffect, lazy, Suspense } from 'react';
import Login from './pages/Login';
import { api } from './api';
import { useCurrency, CURRENCIES } from './context/CurrencyContext';
import { OrganizationProvider } from './context/OrganizationContext';
import { BrandLogo, BrandMark } from './components/BrandLogo';
import './App.css';

const Products = lazy(() => import('./pages/Products'));
const Users = lazy(() => import('./pages/Users'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Accounting = lazy(() => import('./pages/Accounting'));
const Warehouses = lazy(() => import('./pages/Warehouses'));
const Analytics = lazy(() => import('./pages/Analytics'));
const Customers = lazy(() => import('./pages/Customers'));
const AuditLogs = lazy(() => import('./pages/AuditLogs'));
const Suppliers = lazy(() => import('./pages/Suppliers'));
const PurchaseOrders = lazy(() => import('./pages/PurchaseOrders'));
const SalesOrders = lazy(() => import('./pages/SalesOrders'));
const InventoryLedger = lazy(() => import('./pages/InventoryLedger'));
const Subscription = lazy(() => import('./pages/Subscription'));
const Settings = lazy(() => import('./pages/Settings'));
const BatchToProfit = lazy(() => import('./pages/BatchToProfit'));
const BuyerPortal = lazy(() => import('./pages/BuyerPortal'));
const WholesalerListing = lazy(() => import('./pages/WholesalerListing'));
const MarketplaceChat = lazy(() => import('./pages/MarketplaceChat'));

export default function App() {
  const [user, setUser] = useState(null);
  const [organization, setOrganization] = useState(null);
  const [subscription, setSubscription] = useState(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState('dashboard');
  const [dashboardRefreshKey, setDashboardRefreshKey] = useState(0);
  const [sidebarWidth, setSidebarWidth] = useState(260);
  const [isResizing, setIsResizing] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const { currencyKey, setCurrencyKey } = useCurrency();

  useEffect(() => {
    if (!isResizing) return;
    const handleMouseMove = (e) => {
      const next = Math.min(440, Math.max(240, e.clientX));
      setSidebarWidth(next);
    };
    const handleMouseUp = () => setIsResizing(false);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizing]);

  useEffect(() => {
    api.get('/auth/me')
      .then(async ({ data }) => {
        setUser(data);
        if (data.organization) {
          setOrganization(data.organization);
        }
        if (data.organizationId) {
          try {
            const [subRes, orgRes] = await Promise.all([
              api.get('/subscription/status'),
              data.organization ? Promise.resolve({ data: data.organization }) : api.get('/organizations/current'),
            ]);
            setSubscription(subRes.data);
            if (orgRes?.data) setOrganization(orgRes.data);
            if (!subRes.data.hasActiveAccess) {
              setActiveTab('subscription');
            }
          } catch {
            // Ignore
          }
        }
      })
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  async function logout() {
    await api.post('/auth/logout');
    setUser(null);
    setOrganization(null);
    setSubscription(null);
  }

  if (loading) {
    return (
      <div style={styles.loadingContainer}>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '14px' }}>
          <BrandMark size={52} />
          <p style={{ color: '#64748b', fontWeight: '600', margin: 0 }}>Loading workspace...</p>
        </div>
      </div>
    );
  }

  const isResetPasswordPath =
    typeof window !== 'undefined' &&
    window.location.pathname === '/reset-password';

  if (!user || isResetPasswordPath) return <Login onLoggedIn={async (newUser) => {
    setUser(newUser);
    if (newUser.organization) {
      setOrganization(newUser.organization);
    }
    if (newUser.organizationId) {
      try {
        const [subRes, orgRes] = await Promise.all([
          api.get('/subscription/status'),
          newUser.organization ? Promise.resolve({ data: newUser.organization }) : api.get('/organizations/current'),
        ]);
        setSubscription(subRes.data);
        if (orgRes?.data) setOrganization(orgRes.data);
        if (!subRes.data.hasActiveAccess) {
          setActiveTab('subscription');
        } else {
          setActiveTab('dashboard');
        }
      } catch {
        if (newUser.subscriptionStatus === 'PENDING_PAYMENT' || (newUser.subscription && !newUser.subscription.hasAccess)) {
          setActiveTab('subscription');
        }
      }
    }
  }} />;

  if (user.role === 'Buyer') {
    return (
      <Suspense fallback={<div style={styles.loadingContainer}>Loading Buyer Portal...</div>}>
        <BuyerPortal
          user={user}
          onUserUpdate={setUser}
          onLogout={logout}
        />
      </Suspense>
    );
  }

  const isSuspended = subscription && !subscription.hasActiveAccess;
  const inGracePeriod = subscription?.inGracePeriod;
  const inTrial = subscription?.status === 'TRIAL' && subscription?.hasActiveAccess;
  const isPaidActive = subscription?.status === 'ACTIVE' && subscription?.hasActiveAccess;
  const activePlanLabel = subscription?.planTier === 'GROWTH' ? 'Growth Plan' : 'Starter Plan';
  const tenantName = organization?.name || user.organizationName || 'My Organization';

  // Normalize user roles according to RBAC separation
  const role = (user.role || '').toLowerCase();
  const isOwnerOrAdmin = role === 'organizationowner' || role === 'admin' || role === 'superadmin';
  const isAdminOrManager = isOwnerOrAdmin || role === 'manager' || role === 'warehousemanager';
  const isSales = role === 'sales' || role === 'salesrepresentative';
  const isAccountant = role === 'accountant';

  const pageLabels = {
    dashboard: 'Dashboard',
    'sales-orders': 'Sales & B2B Credit',
    accounting: 'Financial Accounting & Ledgers',
    subscription: 'Subscription & Billing Portal',
    inventory: 'Catalog & Variants',
    customers: 'B2B Accounts & Balances',
    procurement: 'Procurement & GRN Intake',
    suppliers: 'Suppliers & Vendors',
    'warehouse-ledger': 'Inventory Ledger & Audit',
    analytics: 'Reorder Intelligence',
    'batch-to-profit': 'Batch-to-Profit Intelligence',
    'marketplace-listing': 'Wholesaler Listing & Storefront',
    'buyer-messages': 'Buyer Inquiries & Messages',
    warehouses: 'Warehouses',
    users: 'Team & RBAC',
    audit: 'Audit Trail',
    settings: 'Organization Settings',
  };

  const selectTab = (tab) => {
    if (isSuspended && tab !== 'subscription') {
      setActiveTab('subscription');
      return;
    }
    setActiveTab(tab);
    setMobileNavOpen(false);
  };

  const goHome = () => {
    if (isSuspended) {
      selectTab('subscription');
      return;
    }
    setActiveTab('dashboard');
    setDashboardRefreshKey((k) => k + 1);
    setMobileNavOpen(false);
  };

  return (
    <OrganizationProvider value={{ organization, setOrganization }}>
    <div className="app-shell" style={{ userSelect: isResizing ? 'none' : 'auto' }}>
      <aside className={`sidebar ${mobileNavOpen ? 'sidebar-open' : ''}`} style={{ width: `${sidebarWidth}px` }}>
        <div className="brand" style={{ height: 'auto', minHeight: '72px', padding: '14px 18px' }}>
          <BrandLogo
            size={36}
            wordmark={tenantName}
            subtitle=""
            theme="dark"
            wrap
            onClick={goHome}
          />
        </div>

        <nav className="sidebar-nav" aria-label="Main navigation">
          <button className={activeTab === 'dashboard' ? 'nav-item active' : 'nav-item'} onClick={goHome}>
            Dashboard
          </button>
          <span className="nav-section">Commercial Sales</span>
          {(isAdminOrManager || isSales || isAccountant) && (
            <button className={activeTab === 'sales-orders' ? 'nav-item active' : 'nav-item'} onClick={() => selectTab('sales-orders')}>
              Sales Orders & Credit
            </button>
          )}
          {(isAdminOrManager || isSales || isAccountant) && (
            <button className={activeTab === 'customers' ? 'nav-item active' : 'nav-item'} onClick={() => selectTab('customers')}>
              B2B Customer Accounts
            </button>
          )}
          <button className={activeTab === 'inventory' ? 'nav-item active' : 'nav-item'} onClick={() => selectTab('inventory')}>
            Products & Variants
          </button>

          {(isAdminOrManager || isAccountant) && <span className="nav-section">Supply & Inventory</span>}
          {(isAdminOrManager || isAccountant) && (
            <button className={activeTab === 'procurement' ? 'nav-item active' : 'nav-item'} onClick={() => selectTab('procurement')}>
              Procurement & GRN
            </button>
          )}
          {(isAdminOrManager || isAccountant) && (
            <button className={activeTab === 'suppliers' ? 'nav-item active' : 'nav-item'} onClick={() => selectTab('suppliers')}>
              Suppliers
            </button>
          )}
          {isAdminOrManager && (
            <button className={activeTab === 'warehouse-ledger' ? 'nav-item active' : 'nav-item'} onClick={() => selectTab('warehouse-ledger')}>
              Inventory Ledger
            </button>
          )}

          <span className="nav-section">Finance & Management</span>
          <button className={activeTab === 'subscription' ? 'nav-item active' : 'nav-item'} onClick={() => selectTab('subscription')}>
            Subscription & Billing {isSuspended ? '🔒' : (inGracePeriod ? '⏳' : '')}
          </button>
          {(isAdminOrManager || isAccountant) && (
            <button className={activeTab === 'accounting' ? 'nav-item active' : 'nav-item'} onClick={() => selectTab('accounting')}>
              Financial Accounting
            </button>
          )}
          {(isOwnerOrAdmin || isAccountant) && (
            <button className={activeTab === 'batch-to-profit' ? 'nav-item active' : 'nav-item'} onClick={() => selectTab('batch-to-profit')}>
              Batch-to-Profit
            </button>
          )}
          {isOwnerOrAdmin && (
            <button className={activeTab === 'marketplace-listing' ? 'nav-item active' : 'nav-item'} onClick={() => selectTab('marketplace-listing')}>
              Wholesaler Listing
            </button>
          )}
          {(isOwnerOrAdmin || isSales) && (
            <button className={activeTab === 'buyer-messages' ? 'nav-item active' : 'nav-item'} onClick={() => selectTab('buyer-messages')}>
              Buyer Messages
            </button>
          )}
          <button className={activeTab === 'analytics' ? 'nav-item active' : 'nav-item'} onClick={() => selectTab('analytics')}>
            Reorder Intelligence
          </button>
          {isAdminOrManager && <button className={activeTab === 'warehouses' ? 'nav-item active' : 'nav-item'} onClick={() => selectTab('warehouses')}>Warehouses</button>}
          {isAdminOrManager && <button className={activeTab === 'users' ? 'nav-item active' : 'nav-item'} onClick={() => selectTab('users')}>Team & RBAC</button>}
          {isAdminOrManager && <button className={activeTab === 'audit' ? 'nav-item active' : 'nav-item'} onClick={() => selectTab('audit')}>Audit Trail</button>}
          {isOwnerOrAdmin && <button className={activeTab === 'settings' ? 'nav-item active' : 'nav-item'} onClick={() => selectTab('settings')}>Settings</button>}
        </nav>
        <div
          className="sidebar-resize-handle"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          title="Drag to resize sidebar"
          onMouseDown={(e) => { e.preventDefault(); setIsResizing(true); }}
        />
      </aside>

      {mobileNavOpen && <button className="sidebar-backdrop" aria-label="Close navigation" onClick={() => setMobileNavOpen(false)} />}

      <div className="workspace" style={{ marginLeft: `${sidebarWidth}px` }}>
        <header className="topbar">
          <div className="topbar-left">
            <button className="menu-button" aria-label="Open navigation" onClick={() => setMobileNavOpen(true)}>☰</button>
            <div>
              <h1>{pageLabels[activeTab]}</h1>
              <span>{tenantName}</span>
            </div>
          </div>

          <div className="topbar-actions">
            <select
              className="currency-select"
              aria-label="Display currency"
              value={currencyKey}
              onChange={(e) => setCurrencyKey(e.target.value)}
            >
              {Object.entries(CURRENCIES).map(([key, curr]) => (
                <option key={key} value={key}>{curr.code} ({curr.symbol.trim()})</option>
              ))}
            </select>
            <div className="user-avatar" title={user.name}>{(user.name || 'U').charAt(0).toUpperCase()}</div>
            <div className="topbar-user">
              <strong>{user.name}</strong>
              <span>{(user.role || 'user').replace(/([a-z])([A-Z])/g, '$1 $2')}</span>
            </div>
            <button className="logout-button" onClick={logout}>Log out</button>
          </div>
        </header>

        {/* Global Subscription Status Paywall Alerts */}
        {isSuspended && (
          <div style={{ backgroundColor: '#dc2626', color: '#fff', padding: '0.625rem 1rem', textAlign: 'center', fontSize: '0.85rem', fontWeight: '600', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '0.5rem' }}>
            <span>🔒 Access Suspended: Your paid period and 3-day grace period have elapsed. Catalog and records are safe.</span>
            <button
              onClick={() => selectTab('subscription')}
              style={{ backgroundColor: '#fff', color: '#dc2626', border: 'none', borderRadius: '0.25rem', padding: '0.2rem 0.6rem', fontWeight: '700', cursor: 'pointer' }}
            >
              Renew for PKR {subscription?.amount || 500}
            </button>
          </div>
        )}

        {inGracePeriod && (
          <div style={{ backgroundColor: '#d97706', color: '#fff', padding: '0.625rem 1rem', textAlign: 'center', fontSize: '0.85rem', fontWeight: '600', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '0.5rem' }}>
            <span>⚠️ Grace Period Warning: Paid period ended. You have {subscription?.graceDaysRemaining || 3} calendar days before access is locked.</span>
            <button
              onClick={() => selectTab('subscription')}
              style={{ backgroundColor: '#fff', color: '#d97706', border: 'none', borderRadius: '0.25rem', padding: '0.2rem 0.6rem', fontWeight: '700', cursor: 'pointer' }}
            >
              Pay PKR {subscription?.amount || 500} Now
            </button>
          </div>
        )}

        {inTrial && (
          <div style={{ backgroundColor: '#1e40af', color: '#fff', padding: '0.5rem 1rem', textAlign: 'center', fontSize: '0.82rem', fontWeight: '600', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '0.5rem' }}>
            <span>✨ 14-Day Free Trial Active ({subscription?.daysRemaining || 14} days remaining). All enterprise B2B features unlocked.</span>
            <button
              onClick={() => selectTab('subscription')}
              style={{ backgroundColor: '#fff', color: '#1e40af', border: 'none', borderRadius: '0.25rem', padding: '0.18rem 0.55rem', fontWeight: '700', cursor: 'pointer' }}
            >
              Choose Plan
            </button>
          </div>
        )}

        {isPaidActive && (
          <div style={{ backgroundColor: '#047857', color: '#fff', padding: '0.42rem 1rem', textAlign: 'center', fontSize: '0.8rem', fontWeight: '600', display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '0.5rem' }}>
            <span>✓ {activePlanLabel} Active ({subscription?.daysRemaining || 30} days remaining).</span>
          </div>
        )}

        <main className="main-content">
          <Suspense fallback={<div style={{ padding: '2rem', color: '#64748b' }}>Loading module...</div>}>
            {activeTab === 'dashboard' && <Dashboard currentUser={user} onNavigate={selectTab} refreshKey={dashboardRefreshKey} />}
            {activeTab === 'subscription' && <Subscription onStatusUpdate={setSubscription} />}
            {activeTab === 'sales-orders' && <SalesOrders />}
            {activeTab === 'accounting' && <Accounting />}
            {activeTab === 'batch-to-profit' && (isOwnerOrAdmin || isAccountant) && <BatchToProfit />}
            {activeTab === 'marketplace-listing' && isOwnerOrAdmin && (
              <WholesalerListing onGoToBilling={() => selectTab('subscription')} />
            )}
            {activeTab === 'buyer-messages' && (isOwnerOrAdmin || isSales) && (
              <MarketplaceChat currentUser={user} />
            )}
            {activeTab === 'inventory' && <Products />}
            {activeTab === 'customers' && <Customers />}
            {activeTab === 'procurement' && <PurchaseOrders />}
            {activeTab === 'suppliers' && <Suppliers />}
            {activeTab === 'warehouse-ledger' && <InventoryLedger />}
            {activeTab === 'analytics' && <Analytics onNavigate={selectTab} />}
            {activeTab === 'warehouses' && <Warehouses />}
            {activeTab === 'users' && <Users currentUser={user} />}
            {activeTab === 'audit' && <AuditLogs />}
            {activeTab === 'settings' && (
              <Settings
                currentUser={user}
                onOrgDeleted={() => {
                  setUser(null);
                  setOrganization(null);
                  setSubscription(null);
                  setActiveTab('dashboard');
                  if (typeof window !== 'undefined') {
                    window.history.replaceState({}, '', '/login');
                  }
                }}
              />
            )}
          </Suspense>
        </main>
      </div>
    </div>
    </OrganizationProvider>
  );
}

const styles = {
  appContainer: {
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    backgroundColor: '#f8fafc',
    minHeight: '100vh',
    color: '#0f172a'
  },
  loadingContainer: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '100vh',
    backgroundColor: '#f8fafc'
  },
  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '16px 32px',
    backgroundColor: '#0f172a',
    color: '#ffffff',
    boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)'
  },
  logoSection: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px'
  },
  logoIcon: {
    width: '40px',
    height: '40px',
    backgroundColor: '#2563eb',
    color: '#ffffff',
    fontWeight: '800',
    borderRadius: '8px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: '1.1rem'
  },
  title: {
    margin: 0,
    fontSize: '1.25rem',
    fontWeight: '700',
    letterSpacing: '-0.025em',
    color: '#ffffff'
  },
  subtitle: {
    fontSize: '0.72rem',
    color: '#94a3b8',
    textTransform: 'uppercase',
    letterSpacing: '0.05em'
  },
  userSection: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px'
  },
  currencySelect: {
    backgroundColor: '#1e293b',
    color: '#38bdf8',
    border: '1px solid #334155',
    borderRadius: '6px',
    padding: '6px 10px',
    fontSize: '0.85rem',
    fontWeight: '600',
    outline: 'none',
    cursor: 'pointer'
  },
  avatar: {
    width: '36px',
    height: '36px',
    borderRadius: '50%',
    backgroundColor: '#3b82f6',
    color: '#ffffff',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontWeight: '700'
  },
  userInfo: {
    display: 'flex',
    flexDirection: 'column'
  },
  userName: {
    fontSize: '0.875rem',
    fontWeight: '600',
    color: '#f8fafc'
  },
  userRole: {
    fontSize: '0.7rem',
    color: '#38bdf8',
    fontWeight: '700'
  },
  logoutBtn: {
    marginLeft: '12px',
    padding: '8px 16px',
    backgroundColor: '#334155',
    color: '#f8fafc',
    border: 'none',
    borderRadius: '6px',
    cursor: 'pointer',
    fontWeight: '500',
    fontSize: '0.85rem'
  },
  navBar: {
    backgroundColor: '#ffffff',
    padding: '0 32px',
    borderBottom: '1px solid #e2e8f0',
    display: 'flex',
    gap: '4px',
    overflowX: 'auto',
    whiteSpace: 'nowrap'
  },
  navTab: {
    padding: '14px 16px',
    border: 'none',
    borderBottom: '2px solid transparent',
    backgroundColor: 'transparent',
    color: '#64748b',
    fontWeight: '600',
    fontSize: '0.85rem',
    cursor: 'pointer',
    transition: 'all 0.15s ease'
  },
  activeNavTab: {
    color: '#2563eb',
    borderBottomColor: '#2563eb'
  },
  mainContent: {
    padding: '32px',
    maxWidth: '1600px',
    margin: '0 auto'
  }
};
