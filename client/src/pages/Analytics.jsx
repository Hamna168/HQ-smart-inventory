import { useState, useEffect } from 'react';
import { api } from '../api';
import { useCurrency } from '../context/CurrencyContext';

export default function Analytics() {
  const { formatPrice } = useCurrency();
  const [insights, setInsights] = useState([]);
  const [loading, setLoading] = useState(true);

  async function fetchInsights() {
    try {
      const { data } = await api.get('/analytics/reorder-insights');
      setInsights(data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchInsights();
  }, []);

  if (loading) return <div style={{ color: '#64748b' }}>Analyzing Sales Velocity & Reorder Recommendations...</div>;

  const totalReorderCost = insights.reduce((acc, item) => acc + item.estimatedReorderCost, 0);
  const criticalItems = insights.filter(item => item.status === 'CRITICAL_LOW').length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      {/* Metrics Row */}
      <div style={styles.metricsGrid}>
        <div style={styles.metricCard}>
          <span style={styles.metricLabel}>Total Reorder Recommendations</span>
          <span style={styles.metricValue}>{insights.filter(i => i.recommendedReorderQty > 0).length} Items</span>
        </div>
        <div style={styles.metricCard}>
          <span style={styles.metricLabel}>Est. Total Restock Capital Required</span>
          <span style={{ ...styles.metricValue, color: '#2563eb' }}>{formatPrice(totalReorderCost)}</span>
        </div>
        <div style={styles.metricCard}>
          <span style={styles.metricLabel}>Critical Restock Urgent</span>
          <span style={{ ...styles.metricValue, color: criticalItems > 0 ? '#dc2626' : '#16a34a' }}>
            {criticalItems} Items
          </span>
        </div>
      </div>

      {/* Main Table Card */}
      <div style={styles.card}>
        <div style={styles.tableHeader}>
          <div>
            <h3 style={styles.cardTitle}>HQ Reorder Intelligence</h3>
            <span style={{ fontSize: '0.8rem', color: '#64748b' }}>Predictive Stock Out Runout Estimates (Based on 30-Day Sales Velocity)</span>
          </div>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.th}>SKU</th>
                <th style={styles.th}>Product Name</th>
                <th style={styles.th}>Current Stock</th>
                <th style={styles.th}>30d Sales</th>
                <th style={styles.th}>Daily Rate</th>
                <th style={styles.th}>Runout Est.</th>
                <th style={styles.th}>Reorder Qty</th>
                <th style={styles.th}>Est. Restock Cost</th>
                <th style={styles.th}>Health Status</th>
              </tr>
            </thead>
            <tbody>
              {insights.map(item => {
                const isCritical = item.status === 'CRITICAL_LOW';
                const isWarning = item.status === 'WARNING_RUNOUT_SOON';
                return (
                  <tr key={item._id} style={styles.tr}>
                    <td style={{ ...styles.td, fontFamily: 'monospace', fontWeight: '600' }}>{item.sku}</td>
                    <td style={{ ...styles.td, fontWeight: '600', color: '#0f172a' }}>{item.name}</td>
                    <td style={{ ...styles.td, fontWeight: '700' }}>{item.currentStock}</td>
                    <td style={styles.td}>{item.unitsSold30Days} units</td>
                    <td style={styles.td}>{item.avgDailySales} / day</td>
                    <td style={{ ...styles.td, fontWeight: '600', color: isCritical ? '#dc2626' : '#334155' }}>
                      {item.daysOfStockLeft}
                    </td>
                    <td style={{ ...styles.td, fontWeight: '800', color: item.recommendedReorderQty > 0 ? '#2563eb' : '#64748b' }}>
                      +{item.recommendedReorderQty}
                    </td>
                    <td style={{ ...styles.td, fontWeight: '600' }}>
                      {formatPrice(item.estimatedReorderCost)}
                    </td>
                    <td style={styles.td}>
                      <span style={{
                        ...styles.statusBadge,
                        backgroundColor: isCritical ? '#fef2f2' : isWarning ? '#fffbebf' : '#f0fdf4',
                        color: isCritical ? '#dc2626' : isWarning ? '#b45309' : '#16a34a',
                      }}>
                        {isCritical ? '⚠️ Reorder Now' : isWarning ? '⚡ Low Days Remaining' : '✓ Stock Healthy'}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

const styles = {
  metricsGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
    gap: '20px'
  },
  metricCard: {
    backgroundColor: '#ffffff',
    padding: '20px 24px',
    borderRadius: '12px',
    border: '1px solid #e2e8f0',
    boxShadow: '0 1px 3px rgba(0, 0, 0, 0.05)',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px'
  },
  metricLabel: {
    fontSize: '0.85rem',
    color: '#64748b',
    fontWeight: '500'
  },
  metricValue: {
    fontSize: '1.75rem',
    fontWeight: '800',
    color: '#0f172a'
  },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: '12px',
    padding: '24px',
    border: '1px solid #e2e8f0',
    boxShadow: '0 1px 3px rgba(0, 0, 0, 0.05)'
  },
  cardTitle: {
    margin: '0',
    fontSize: '1.1rem',
    fontWeight: '700',
    color: '#0f172a'
  },
  tableHeader: {
    display: 'flex',
    justify: 'space-between',
    alignItems: 'center',
    marginBottom: '20px'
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
  statusBadge: {
    padding: '4px 10px',
    borderRadius: '20px',
    fontSize: '0.75rem',
    fontWeight: '700',
    display: 'inline-block'
  }
};