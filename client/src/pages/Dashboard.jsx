import { useState, useEffect, useCallback } from 'react';
import { api } from '../api';
import { useCurrency } from '../context/CurrencyContext';

export default function Dashboard({ currentUser, onNavigate, refreshKey = 0 }) {
  const { formatPrice } = useCurrency();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState({
    totalRevenue: 0,
    inventoryAssetValue: 0,
    openOrdersCount: 0,
    pendingInvoicesCount: 0,
    criticalLowCount: 0,
    recentActivity: [],
  });

  const role = String(currentUser?.role || '').toLowerCase();
  const canSeeFinancial = ['organizationowner', 'accountant', 'admin', 'superadmin'].includes(role);
  const canSeeAudit = ['organizationowner', 'warehousemanager', 'manager', 'admin', 'superadmin'].includes(role);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const [acctRes, ordersRes, invoicesRes, reorderRes, auditRes] = await Promise.all([
        api.get('/accounting/summary').catch(() => ({ data: null })),
        api.get('/sales-orders').catch(() => ({ data: [] })),
        api.get('/sales-orders/invoices/all').catch(() => ({ data: [] })),
        api.get('/analytics/reorder-insights').catch(() => ({ data: [] })),
        canSeeAudit
          ? api.get('/audit-logs?limit=5').catch(() => ({ data: { logs: [] } }))
          : Promise.resolve({ data: { logs: [] } }),
      ]);

      const ordersList = Array.isArray(ordersRes.data)
        ? ordersRes.data
        : (ordersRes.data?.data || ordersRes.data?.orders || []);
      const invoicesList = Array.isArray(invoicesRes.data)
        ? invoicesRes.data
        : (invoicesRes.data?.data || invoicesRes.data?.invoices || []);
      const insightsList = Array.isArray(reorderRes.data) ? reorderRes.data : [];
      const logsList = Array.isArray(auditRes.data?.logs) ? auditRes.data.logs : [];

      const totalRevenueFromOrders = ordersList
        .filter((o) => !['CANCELLED', 'DRAFT'].includes(o.status))
        .reduce((sum, o) => sum + (Number(o.grandTotal) || 0), 0);

      const acct = acctRes.data;
      const totalRevenue = Number(acct?.salesRevenue) || totalRevenueFromOrders || 0;
      const inventoryAssetValue = Number(acct?.balances?.inventoryAsset ?? acct?.inventoryValue ?? 0);
      const openOrdersCount = ordersList.filter((o) => ['DRAFT', 'CONFIRMED', 'ALLOCATED'].includes(o.status)).length;
      const pendingInvoicesCount = invoicesList.filter((i) => ['UNPAID', 'PARTIAL', 'OVERDUE'].includes(i.status)).length;
      const criticalLowCount = insightsList.filter((i) => i.status === 'CRITICAL_LOW' || i.status === 'WARNING_RUNOUT_SOON').length;

      setData({
        totalRevenue,
        inventoryAssetValue,
        openOrdersCount,
        pendingInvoicesCount,
        criticalLowCount,
        recentActivity: logsList.slice(0, 5),
      });
    } finally {
      setLoading(false);
    }
  }, [canSeeAudit]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard, refreshKey]);

  if (loading) {
    return (
      <div style={{ padding: '2rem', textAlign: 'center', color: '#64748b' }}>
        Loading Executive Dashboard...
      </div>
    );
  }

  return (
    <div style={{ maxWidth: '1400px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Welcome Header & Quick Actions */}
      <div style={{ background: '#101828', color: '#fff', borderRadius: '14px', padding: '24px 28px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px' }}>
        <div>
          <div style={{ fontSize: '0.74rem', fontWeight: 700, color: '#93c5fd', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
            Executive Overview
          </div>
          <h2 style={{ margin: '4px 0 0 0', fontSize: '1.5rem', fontWeight: 800 }}>
            Welcome back, {currentUser?.name || 'User'}
          </h2>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          <button type="button" onClick={() => onNavigate('sales-orders')} style={quickBtn('#2563eb', '#fff')}>
            + New Sales Order
          </button>
          <button type="button" onClick={() => onNavigate('procurement')} style={quickBtn('rgba(255,255,255,0.12)', '#fff')}>
            + Receive GRN
          </button>
          <button type="button" onClick={() => onNavigate('analytics')} style={quickBtn('rgba(255,255,255,0.12)', '#fff')}>
            Reorder Intelligence
          </button>
          {canSeeFinancial && (
            <button type="button" onClick={() => onNavigate('batch-to-profit')} style={quickBtn('rgba(255,255,255,0.12)', '#fff')}>
              Batch-to-Profit
            </button>
          )}
        </div>
      </div>

      {/* Live Tenant-Isolated KPI Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: '16px' }}>
        <div style={kpiCard('#eff6ff', '#1d4ed8')}>
          <span style={kpiLabel}>Total Sales / Revenue</span>
          <div style={kpiValue}>{formatPrice(data.totalRevenue)}</div>
          <span style={kpiSub}>Live sales revenue across your organization</span>
        </div>

        <div style={kpiCard('#faf5ff', '#7e22ce')}>
          <span style={kpiLabel}>Active Inventory Asset Value</span>
          <div style={kpiValue}>{formatPrice(data.inventoryAssetValue)}</div>
          <span style={kpiSub}>Current sellable stock valuation</span>
        </div>

        <div style={kpiCard('#f0fdf4', '#15803d')}>
          <span style={kpiLabel}>Open Orders &amp; Pending Invoices</span>
          <div style={kpiValue}>
            {data.openOrdersCount} <span style={{ fontSize: '0.95rem', fontWeight: 600, color: '#64748b' }}>orders</span> / {data.pendingInvoicesCount} <span style={{ fontSize: '0.95rem', fontWeight: 600, color: '#64748b' }}>invoices</span>
          </div>
          <span style={kpiSub}>Awaiting dispatch or settlement</span>
        </div>

        <div style={kpiCard(data.criticalLowCount > 0 ? '#fef2f2' : '#f8fafc', data.criticalLowCount > 0 ? '#dc2626' : '#0f172a')}>
          <span style={kpiLabel}>Low-Stock / Reorder Alerts</span>
          <div style={{ ...kpiValue, color: data.criticalLowCount > 0 ? '#dc2626' : '#0f172a' }}>
            {data.criticalLowCount}
          </div>
          <span style={kpiSub}>SKUs requiring attention or restock</span>
        </div>
      </div>

      {/* Recent Activity */}
      <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden' }}>
        <div style={{ padding: '16px 20px', borderBottom: '1px solid #e2e8f0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700, color: '#0f172a' }}>Recent Activity</h3>
          <button type="button" onClick={loadDashboard} style={{ background: 'none', border: '1px solid #cbd5e1', borderRadius: '6px', padding: '5px 10px', fontSize: '0.78rem', fontWeight: 600, color: '#334155', cursor: 'pointer' }}>
            Refresh
          </button>
        </div>
        {data.recentActivity.length === 0 ? (
          <div style={{ padding: '28px 20px', textAlign: 'center', color: '#64748b', fontSize: '0.88rem' }}>
            No recent activity recorded yet. Start by adding products, creating a Purchase Order, or placing a Sales Order.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.86rem', textAlign: 'left' }}>
              <thead>
                <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0', color: '#64748b' }}>
                  <th style={{ padding: '10px 16px' }}>Time</th>
                  <th style={{ padding: '10px 16px' }}>Action</th>
                  <th style={{ padding: '10px 16px' }}>Actor</th>
                  <th style={{ padding: '10px 16px' }}>Summary</th>
                </tr>
              </thead>
              <tbody>
                {data.recentActivity.map((log) => (
                  <tr key={log._id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '11px 16px', color: '#64748b', whiteSpace: 'nowrap' }}>
                      {new Date(log.createdAt || log.timestamp).toLocaleString()}
                    </td>
                    <td style={{ padding: '11px 16px' }}>
                      <span style={{ padding: '2px 8px', background: '#eff6ff', color: '#1d4ed8', borderRadius: '6px', fontSize: '0.72rem', fontWeight: 700 }}>
                        {log.action}
                      </span>
                    </td>
                    <td style={{ padding: '11px 16px', color: '#0f172a', fontWeight: 600 }}>
                      {log.userName || 'System'}
                    </td>
                    <td style={{ padding: '11px 16px', color: '#334155' }}>
                      {log.summary}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function quickBtn(bg, color) {
  return {
    padding: '8px 14px',
    background: bg,
    color,
    border: '1px solid rgba(255,255,255,0.18)',
    borderRadius: '8px',
    fontWeight: 600,
    fontSize: '0.82rem',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  };
}

function kpiCard(bg, accent) {
  return {
    background: bg,
    border: '1px solid #e2e8f0',
    borderLeft: `4px solid ${accent}`,
    borderRadius: '12px',
    padding: '18px 20px',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  };
}

const kpiLabel = { fontSize: '0.75rem', fontWeight: 700, color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' };
const kpiValue = { fontSize: '1.55rem', fontWeight: 800, color: '#0f172a', marginTop: '2px' };
const kpiSub = { fontSize: '0.76rem', color: '#64748b' };
