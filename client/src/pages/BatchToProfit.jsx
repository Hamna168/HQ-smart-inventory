import { useState, useEffect, useCallback } from 'react';
import { api } from '../api';
import { useCurrency } from '../context/CurrencyContext';

const STAGES = [
  { key: 'purchaseBatches', num: 1, title: 'Purchase Batch', desc: 'GRN receipt, supplier & quantity' },
  { key: 'supplierPricing', num: 2, title: 'Supplier Price', desc: 'Unit cost & total landed cost' },
  { key: 'warehouseMovements', num: 3, title: 'Warehouse Movement', desc: 'Transfers, on-hand & quarantine' },
  { key: 'packagingConversions', num: 4, title: 'Packaging Conversion', desc: 'Carton/pack ratios & unit cost' },
  { key: 'customerSales', num: 5, title: 'Customer Sales', desc: 'Sales orders, invoices & payments' },
  { key: 'profitCalculation', num: 6, title: 'Profit Calculation', desc: 'Revenue, COGS, margin & stock value' },
  { key: 'auditHistory', num: 7, title: 'Financial Audit History', desc: 'Immutable tenant-scoped logs' },
];

export default function BatchToProfit() {
  const { formatPrice } = useCurrency();
  const [options, setOptions] = useState({ products: [], purchaseBatches: [], hasData: false });
  const [selectedProductId, setSelectedProductId] = useState('');
  const [selectedBatchId, setSelectedBatchId] = useState('');
  const [searchFilter, setSearchFilter] = useState('');
  const [trace, setTrace] = useState(null);
  const [expandedStages, setExpandedStages] = useState({ purchaseBatches: true, profitCalculation: true });
  const [loading, setLoading] = useState(true);
  const [tracing, setTracing] = useState(false);
  const [error, setError] = useState('');

  const runTrace = useCallback(async (productId = '', batchId = '') => {
    setTracing(true);
    setError('');
    try {
      const params = new URLSearchParams();
      if (productId) params.set('productId', productId);
      if (batchId) params.set('batchId', batchId);
      const { data } = await api.get(`/intelligence/batch-to-profit/trace?${params.toString()}`);
      setTrace(data);
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to load batch-to-profit trace.');
    } finally {
      setTracing(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const { data } = await api.get('/intelligence/batch-to-profit/options');
        if (!active) return;
        setOptions(data || { products: [], purchaseBatches: [], hasData: false });
        await runTrace('', '');
      } catch (err) {
        if (active) setError(err.response?.data?.message || 'Failed to load traceability options.');
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => { active = false; };
  }, [runTrace]);

  const toggleStage = (key) => {
    setExpandedStages((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleProductChange = (val) => {
    setSelectedProductId(val);
    setSelectedBatchId('');
    runTrace(val, '');
  };

  const handleBatchChange = (val) => {
    setSelectedBatchId(val);
    runTrace(selectedProductId, val);
  };

  const q = searchFilter.trim().toLowerCase();
  const filteredProducts = (options.products || []).filter(
    (p) => !q || p.name.toLowerCase().includes(q) || (p.sku || '').toLowerCase().includes(q)
  );
  const filteredBatches = (options.purchaseBatches || []).filter(
    (b) =>
      !q ||
      b.batchNumber.toLowerCase().includes(q) ||
      b.grnNumber.toLowerCase().includes(q) ||
      b.productName.toLowerCase().includes(q) ||
      b.variantSku.toLowerCase().includes(q)
  );

  const kpis = trace?.kpis || {
    batchCostCogs: 0,
    totalRevenueNet: 0,
    grossProfit: 0,
    profitMarginPercent: 0,
  };
  const stages = trace?.stages || {};
  const isPositiveProfit = Number(kpis.grossProfit || 0) >= 0;
  const isPositiveMargin = Number(kpis.profitMarginPercent || 0) >= 0;

  if (loading) {
    return (
      <div style={{ padding: '2rem', textAlign: 'center', color: '#64748b' }}>
        Loading Batch-to-Profit Intelligence...
      </div>
    );
  }

  return (
    <div style={{ maxWidth: '1400px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header & Controls */}
      <div style={styles.card}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '14px' }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '1.35rem', fontWeight: 800, color: '#0f172a' }}>
              Batch-to-Profit Intelligence (BPI)
            </h2>
            <p style={{ margin: '4px 0 0 0', fontSize: '0.86rem', color: '#64748b' }}>
              Trace any product or purchase batch from supplier receipt through warehouse movement, packaging conversion, customer sales, actual net profit, and audit history.
            </p>
          </div>
          <button
            type="button"
            onClick={() => runTrace(selectedProductId, selectedBatchId)}
            disabled={tracing}
            style={styles.refreshBtn}
          >
            {tracing ? 'Tracing...' : 'Refresh Trace'}
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px', marginTop: '16px' }}>
          <div>
            <label style={styles.label}>Search Products / Batches</label>
            <input
              type="text"
              value={searchFilter}
              onChange={(e) => setSearchFilter(e.target.value)}
              placeholder="Filter by SKU, name, GRN, batch..."
              style={styles.input}
            />
          </div>
          <div>
            <label style={styles.label}>Product Filter</label>
            <select
              value={selectedProductId}
              onChange={(e) => handleProductChange(e.target.value)}
              style={styles.input}
            >
              <option value="">All Products</option>
              {filteredProducts.map((p) => (
                <option key={p._id} value={p._id}>
                  {p.name} {p.sku ? `(${p.sku})` : ''}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label style={styles.label}>Purchase Batch / GRN</label>
            <select
              value={selectedBatchId}
              onChange={(e) => handleBatchChange(e.target.value)}
              style={styles.input}
            >
              <option value="">All Purchase Batches</option>
              {filteredBatches.map((b) => (
                <option key={b.batchId} value={b.batchId}>
                  {b.batchNumber} — {b.grnNumber} ({b.variantSku})
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {error && (
        <div style={{ padding: '12px 16px', background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: '8px', color: '#991b1b', fontSize: '0.88rem' }}>
          {error}
        </div>
      )}

      {/* 4 KPI Summary Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px' }}>
        <div style={kpiCard('#f8fafc', '#0f172a')}>
          <span style={styles.kpiLabel}>Batch Cost (COGS)</span>
          <div style={styles.kpiValue}>{formatPrice(kpis.batchCostCogs || 0)}</div>
          <span style={styles.kpiSub}>Actual supplier batch cost</span>
        </div>

        <div style={kpiCard('#eff6ff', '#1e40af')}>
          <span style={styles.kpiLabel}>Total Revenue (Net of RMA)</span>
          <div style={styles.kpiValue}>{formatPrice(kpis.totalRevenueNet || 0)}</div>
          <span style={styles.kpiSub}>Completed &amp; invoiced sales</span>
        </div>

        <div style={kpiCard(isPositiveProfit ? '#f0fdf4' : '#fef2f2', isPositiveProfit ? '#15803d' : '#b91c1c')}>
          <span style={styles.kpiLabel}>Actual Gross Profit</span>
          <div style={{ ...styles.kpiValue, color: isPositiveProfit ? '#15803d' : '#b91c1c' }}>
            {formatPrice(kpis.grossProfit || 0)}
          </div>
          <span style={styles.kpiSub}>Revenue minus COGS</span>
        </div>

        <div style={kpiCard(isPositiveMargin ? '#f0fdf4' : '#fef2f2', isPositiveMargin ? '#15803d' : '#b91c1c')}>
          <span style={styles.kpiLabel}>Profit Margin %</span>
          <div style={{ ...styles.kpiValue, color: isPositiveMargin ? '#15803d' : '#b91c1c' }}>
            {Number(kpis.profitMarginPercent || 0).toFixed(2)}%
          </div>
          <span style={styles.kpiSub}>Net gross margin percentage</span>
        </div>
      </div>

      {/* Empty State */}
      {!trace?.hasData && (
        <div style={{ ...styles.card, textAlign: 'center', padding: '40px 24px', borderStyle: 'dashed' }}>
          <div style={{ fontSize: '1.05rem', fontWeight: 700, color: '#0f172a', marginBottom: '6px' }}>
            No purchase batches or sales recorded yet.
          </div>
          <p style={{ margin: 0, fontSize: '0.88rem', color: '#64748b' }}>
            Create a Purchase Order / GRN and complete a sale to trace your first batch-to-profit journey.
          </p>
        </div>
      )}

      {/* 7-Stage Visual Traceability Pipeline Strip */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '8px' }}>
        {STAGES.map((stage) => {
          const isOpen = Boolean(expandedStages[stage.key]);
          return (
            <button
              key={stage.key}
              type="button"
              onClick={() => toggleStage(stage.key)}
              style={{
                padding: '12px',
                borderRadius: '10px',
                border: isOpen ? '2px solid #2563eb' : '1px solid #cbd5e1',
                background: isOpen ? '#101828' : '#ffffff',
                color: isOpen ? '#ffffff' : '#0f172a',
                textAlign: 'left',
                cursor: 'pointer',
              }}
            >
              <div style={{ fontSize: '0.7rem', fontWeight: 800, color: isOpen ? '#60a5fa' : '#2563eb', textTransform: 'uppercase' }}>
                Stage {stage.num}
              </div>
              <div style={{ fontSize: '0.86rem', fontWeight: 700, marginTop: '4px' }}>{stage.title}</div>
              <div style={{ fontSize: '0.72rem', color: isOpen ? '#cbd5e1' : '#64748b', marginTop: '2px' }}>
                {stage.desc}
              </div>
            </button>
          );
        })}
      </div>

      {/* Expandable Stage Details */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {/* Stage 1: Purchase Batch */}
        <StageSection stage={STAGES[0]} open={expandedStages.purchaseBatches} onToggle={() => toggleStage('purchaseBatches')}>
          <SimpleTable
            headers={['Batch #', 'GRN #', 'PO #', 'Supplier', 'Warehouse', 'SKU', 'Received Qty', 'Damaged', 'Received Date']}
            rows={(stages.purchaseBatches || []).map((b) => [
              b.batchNumber,
              b.grnNumber,
              b.poNumber || '—',
              b.supplierName,
              b.warehouseName,
              b.variantSku,
              b.quantityReceived,
              b.damagedQuantity,
              b.receivedDate ? new Date(b.receivedDate).toLocaleDateString() : '—',
            ])}
            emptyText="No purchase batches found for this selection."
          />
        </StageSection>

        {/* Stage 2: Supplier Purchase Price */}
        <StageSection stage={STAGES[1]} open={expandedStages.supplierPricing} onToggle={() => toggleStage('supplierPricing')}>
          <SimpleTable
            headers={['GRN #', 'Batch #', 'SKU', 'Supplier', 'Unit Cost', 'Qty', 'Total Batch Cost', 'Currency']}
            rows={(stages.supplierPricing || []).map((p) => [
              p.grnNumber,
              p.batchNumber,
              p.variantSku,
              p.supplierName,
              formatPrice(p.unitCost),
              p.quantity,
              formatPrice(p.totalBatchCost),
              p.currency,
            ])}
            emptyText="No supplier pricing records found."
          />
        </StageSection>

        {/* Stage 3: Warehouse Stock Movement */}
        <StageSection stage={STAGES[2]} open={expandedStages.warehouseMovements} onToggle={() => toggleStage('warehouseMovements')}>
          <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap', marginBottom: '12px', fontSize: '0.84rem', color: '#334155' }}>
            <span><strong>On Hand:</strong> {stages.warehouseMovements?.summary?.totalOnHand || 0}</span>
            <span><strong>Reserved:</strong> {stages.warehouseMovements?.summary?.totalReserved || 0}</span>
            <span><strong>Available:</strong> {stages.warehouseMovements?.summary?.totalAvailable || 0}</span>
            <span><strong>Quarantined:</strong> {stages.warehouseMovements?.summary?.totalQuarantined || 0}</span>
          </div>
          <SimpleTable
            headers={['Date', 'Type', 'Warehouse', 'SKU', 'Batch #', 'Change', 'On Hand', 'Performed By']}
            rows={(stages.warehouseMovements?.ledger || []).map((l) => [
              new Date(l.date).toLocaleString(),
              l.transactionType,
              l.warehouseName,
              l.variantSku,
              l.batchNumber,
              l.quantityChange > 0 ? `+${l.quantityChange}` : l.quantityChange,
              l.resultingOnHand,
              l.performedBy,
            ])}
            emptyText="No warehouse stock movements recorded."
          />
        </StageSection>

        {/* Stage 4: Packaging Conversion */}
        <StageSection stage={STAGES[3]} open={expandedStages.packagingConversions} onToggle={() => toggleStage('packagingConversions')}>
          <SimpleTable
            headers={['Product', 'SKU', 'Packaging Unit', 'Conversion Ratio', 'Base Unit Cost', 'Packaging Unit Cost']}
            rows={(stages.packagingConversions || []).map((c) => [
              c.productName,
              c.variantSku,
              c.packagingUnit,
              c.ratioLabel,
              formatPrice(c.baseUnitCost),
              formatPrice(c.packagingUnitCost),
            ])}
            emptyText="No multi-unit packaging conversions configured for this selection."
          />
        </StageSection>

        {/* Stage 5: Customer Sales */}
        <StageSection stage={STAGES[4]} open={expandedStages.customerSales} onToggle={() => toggleStage('customerSales')}>
          <SimpleTable
            headers={['Order #', 'Invoice #', 'Customer', 'SKU', 'Qty Sold', 'Selling Price', 'Revenue', 'Status', 'Date']}
            rows={(stages.customerSales || []).map((s) => [
              s.orderNumber,
              s.invoiceNumber,
              s.customerName,
              s.variantSku,
              s.quantitySold,
              formatPrice(s.sellingPricePerUnit),
              formatPrice(s.lineRevenue),
              s.paymentStatus,
              s.saleDate ? new Date(s.saleDate).toLocaleDateString() : '—',
            ])}
            emptyText="No customer sales linked to this selection yet."
          />
        </StageSection>

        {/* Stage 6: Profit Calculation */}
        <StageSection stage={STAGES[5]} open={expandedStages.profitCalculation} onToggle={() => toggleStage('profitCalculation')}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '12px' }}>
            <MiniMetric label="Gross Revenue" value={formatPrice(stages.profitCalculation?.grossRevenue || 0)} />
            <MiniMetric label="RMA Returns Deducted" value={formatPrice(stages.profitCalculation?.rmaReturnsValue || 0)} />
            <MiniMetric label="Net Revenue" value={formatPrice(stages.profitCalculation?.netRevenue || 0)} />
            <MiniMetric label="Actual COGS" value={formatPrice(stages.profitCalculation?.cogs || 0)} />
            <MiniMetric label="Gross Profit" value={formatPrice(stages.profitCalculation?.grossProfit || 0)} highlight={isPositiveProfit ? '#15803d' : '#b91c1c'} />
            <MiniMetric label="Profit Margin" value={`${Number(stages.profitCalculation?.profitMarginPercent || 0).toFixed(2)}%`} highlight={isPositiveMargin ? '#15803d' : '#b91c1c'} />
            <MiniMetric label="Remaining Stock Qty" value={stages.profitCalculation?.remainingQty || 0} />
            <MiniMetric label="Unrealized Stock Value" value={formatPrice(stages.profitCalculation?.unrealizedStockValue || 0)} />
          </div>
        </StageSection>

        {/* Stage 7: Financial Audit History */}
        <StageSection stage={STAGES[6]} open={expandedStages.auditHistory} onToggle={() => toggleStage('auditHistory')}>
          <SimpleTable
            headers={['Timestamp', 'Action', 'Entity', 'Actor', 'Summary']}
            rows={(stages.auditHistory || []).map((a) => [
              new Date(a.timestamp).toLocaleString(),
              a.action,
              a.entityType,
              a.userName,
              a.summary,
            ])}
            emptyText="No audit events linked to this selection yet."
          />
        </StageSection>
      </div>
    </div>
  );
}

function StageSection({ stage, open, onToggle, children }) {
  return (
    <div style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: '10px', overflow: 'hidden' }}>
      <button
        type="button"
        onClick={onToggle}
        style={{
          width: '100%',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '14px 18px',
          background: open ? '#f8fafc' : '#fff',
          border: 'none',
          borderBottom: open ? '1px solid #e2e8f0' : 'none',
          cursor: 'pointer',
          textAlign: 'left',
        }}
      >
        <div>
          <strong style={{ fontSize: '0.95rem', color: '#0f172a' }}>
            {stage.num}. {stage.title}
          </strong>
          <span style={{ marginLeft: '10px', fontSize: '0.8rem', color: '#64748b' }}>{stage.desc}</span>
        </div>
        <span style={{ fontSize: '0.8rem', color: '#2563eb', fontWeight: 700 }}>
          {open ? 'Hide' : 'Expand'}
        </span>
      </button>
      {open && <div style={{ padding: '16px 18px', overflowX: 'auto' }}>{children}</div>}
    </div>
  );
}

function SimpleTable({ headers, rows, emptyText }) {
  if (!rows || rows.length === 0) {
    return <div style={{ color: '#64748b', fontSize: '0.86rem', padding: '6px 0' }}>{emptyText}</div>;
  }
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.84rem', textAlign: 'left' }}>
      <thead>
        <tr style={{ background: '#f1f5f9', borderBottom: '1px solid #e2e8f0', color: '#475569' }}>
          {headers.map((h) => (
            <th key={h} style={{ padding: '8px 10px', fontWeight: 600, whiteSpace: 'nowrap' }}>{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, idx) => (
          <tr key={idx} style={{ borderBottom: '1px solid #f1f5f9' }}>
            {r.map((cell, ci) => (
              <td key={ci} style={{ padding: '9px 10px', color: '#1e293b' }}>{cell}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function MiniMetric({ label, value, highlight }) {
  return (
    <div style={{ padding: '12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px' }}>
      <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#64748b', textTransform: 'uppercase' }}>{label}</div>
      <div style={{ fontSize: '1.1rem', fontWeight: 800, color: highlight || '#0f172a', marginTop: '4px' }}>{value}</div>
    </div>
  );
}

function kpiCard(bg, accent) {
  return {
    background: bg,
    border: '1px solid #e2e8f0',
    borderLeft: `4px solid ${accent}`,
    borderRadius: '10px',
    padding: '16px',
  };
}

const styles = {
  card: {
    background: '#fff',
    border: '1px solid #e2e8f0',
    borderRadius: '12px',
    padding: '20px',
  },
  label: {
    display: 'block',
    fontSize: '0.78rem',
    fontWeight: 600,
    color: '#475569',
    marginBottom: '5px',
  },
  input: {
    width: '100%',
    boxSizing: 'border-box',
    padding: '9px 12px',
    border: '1px solid #cbd5e1',
    borderRadius: '8px',
    fontSize: '0.88rem',
    background: '#fff',
  },
  refreshBtn: {
    padding: '9px 16px',
    background: '#2563eb',
    color: '#fff',
    border: 'none',
    borderRadius: '8px',
    fontWeight: 600,
    fontSize: '0.85rem',
    cursor: 'pointer',
  },
  kpiLabel: {
    fontSize: '0.74rem',
    fontWeight: 700,
    color: '#475569',
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
  },
  kpiValue: {
    fontSize: '1.45rem',
    fontWeight: 800,
    color: '#0f172a',
    marginTop: '4px',
  },
  kpiSub: {
    fontSize: '0.74rem',
    color: '#64748b',
  },
};
