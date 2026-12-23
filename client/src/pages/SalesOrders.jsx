import { useState, useEffect } from 'react';
import { api } from '../api';
import { useCurrency } from '../context/CurrencyContext';
import { useOrganization } from '../context/OrganizationContext';
import { generateInvoicePDF } from '../utils/pdf';
import { printThermalReceipt } from '../utils/thermalPrint';
import { useBarcodeScanner } from '../hooks/useBarcodeScanner';

const SO_STATUS_COLORS = {
  DRAFT: { bg: '#f1f5f9', color: '#475569' },
  CONFIRMED: { bg: '#eff6ff', color: '#2563eb' },
  ALLOCATED: { bg: '#fdf4ff', color: '#9333ea' },
  DISPATCHED: { bg: '#fffbeb', color: '#b45309' },
  INVOICED: { bg: '#f0fdf4', color: '#16a34a' },
  COMPLETED: { bg: '#f0fdf4', color: '#16a34a' },
  CANCELLED: { bg: '#fef2f2', color: '#dc2626' },
};

export default function SalesOrders() {
  const { formatPrice, activeCurrency } = useCurrency();
  const { organization } = useOrganization();
  const [activeTab, setActiveTab] = useState('orders');
  const [orders, setOrders] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [rmas, setRmas] = useState([]);
  const [payments, setPayments] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Modals / forms visibility
  const [showCreateSO, setShowCreateSO] = useState(false);
  const [showCreateRMA, setShowCreateRMA] = useState(false);
  const [showCreatePayment, setShowCreatePayment] = useState(false);

  // New SO state
  const [soCustomerId, setSoCustomerId] = useState('');
  const [soWarehouseId, setSoWarehouseId] = useState('');
  const [soTaxRate, setSoTaxRate] = useState('5');
  const [soPaymentMethod, setSoPaymentMethod] = useState('credit');
  const [soNotes, setSoNotes] = useState('');
  const [soItems, setSoItems] = useState([
    { variantSku: '', productName: '', quantity: '1', unitPrice: '0.00' },
  ]);

  // RMA state
  const [rmaCustomerId, setRmaCustomerId] = useState('');
  const [rmaWarehouseId, setRmaWarehouseId] = useState('');
  const [rmaSalesOrderId, setRmaSalesOrderId] = useState('');
  const [rmaReason, setRmaReason] = useState('');
  const [rmaItems, setRmaItems] = useState([
    { variantSku: '', productName: '', returnedQuantity: '1', unitPrice: '0.00', disposition: 'RETURN_TO_STOCK' },
  ]);

  // Payment state
  const [payCustomerId, setPayCustomerId] = useState('');
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState('transfer');
  const [payNotes, setPayNotes] = useState('');
  const [payAllocations, setPayAllocations] = useState([
    { invoiceId: '', amountAllocated: '' },
  ]);

  // Universal Hardware Barcode Scanner (SRS NFR-4.1)
  useBarcodeScanner((barcode) => {
    const match = products.find(p =>
      (p.sku || '').toUpperCase() === barcode.toUpperCase() ||
      p.variants?.some(v => (v.sku || '').toUpperCase() === barcode.toUpperCase() || (v.barcode || '') === barcode)
    );

    if (match) {
      const variant = match.variants?.find(v => (v.sku || '').toUpperCase() === barcode.toUpperCase() || (v.barcode || '') === barcode);
      const skuToAdd = variant?.sku || match.sku || barcode;
      const nameToAdd = variant?.variantName ? `${match.name || match.productName} - ${variant.variantName}` : (match.name || match.productName);
      const priceToAdd = String(variant?.standardWholesalePrice || match.sellingPrice || '0.00');

      if (showCreateSO) {
        setSoItems(prev => {
          const emptyIdx = prev.findIndex(it => !it.variantSku);
          if (emptyIdx !== -1) {
            return prev.map((it, idx) => idx === emptyIdx ? { ...it, variantSku: skuToAdd, productName: nameToAdd, unitPrice: priceToAdd } : it);
          }
          return [...prev, { variantSku: skuToAdd, productName: nameToAdd, quantity: '1', unitPrice: priceToAdd }];
        });
        setSuccess(`⚡ Barcode Scanned: Added "${nameToAdd}" (${skuToAdd}) to line items`);
        setTimeout(() => setSuccess(''), 4000);
      } else {
        setSuccess(`⚡ Hardware Barcode Intercept: Identified "${nameToAdd}" (${skuToAdd})`);
        setTimeout(() => setSuccess(''), 4000);
      }
    } else {
      setSuccess(`⚡ Hardware Barcode Intercept: "${barcode}"`);
      setTimeout(() => setSuccess(''), 3000);
    }
  });

  useEffect(() => {
    fetchData();
  }, []);

  async function fetchData() {
    setError('');
    try {
      const [ordRes, invRes, rmaRes, payRes, custRes, whRes, prodRes] = await Promise.all([
        api.get('/sales-orders'),
        api.get('/sales-orders/invoices/all'),
        api.get('/rma'),
        api.get('/payments'),
        api.get('/customers'),
        api.get('/warehouses'),
        api.get('/products'),
      ]);
      const customerData = Array.isArray(custRes.data) ? custRes.data : (custRes.data?.customers || []);
      setOrders(ordRes.data);
      setInvoices(invRes.data);
      setRmas(rmaRes.data);
      setPayments(payRes.data);
      setCustomers(customerData);
      setWarehouses(whRes.data);
      setProducts(prodRes.data);

      if (customerData.length > 0 && !soCustomerId) {
        setSoCustomerId(customerData[0]._id);
        setRmaCustomerId(customerData[0]._id);
        setPayCustomerId(customerData[0]._id);
      }
      if (whRes.data.length > 0 && !soWarehouseId) {
        setSoWarehouseId(whRes.data[0]._id);
        setRmaWarehouseId(whRes.data[0]._id);
      }
    } catch (e) {
      console.error(e);
      setError(e.response?.data?.message || 'Failed to load sales order data. Please refresh and try again.');
    } finally {
      setLoading(false);
    }
  }

  function handleQuickSelectProduct(idx, prod) {
    if (!prod) return;
    setSoItems(soItems.map((item, i) => {
      if (i !== idx) return item;
      return {
        ...item,
        variantSku: prod.sku || (prod.variants && prod.variants[0]?.sku) || '',
        productName: prod.name || prod.productName || '',
        unitPrice: prod.sellingPrice?.toString() || '0.00',
      };
    }));
  }

  async function handleCreateSO(e) {
    e.preventDefault();
    setError('');
    setSuccess('');

    try {
      const items = soItems.map(i => ({
        variantSku: i.variantSku.trim(),
        productName: i.productName.trim(),
        quantity: Number(i.quantity),
        unitPrice: Number(i.unitPrice),
      }));

      const { data } = await api.post('/sales-orders', {
        customerId: soCustomerId,
        warehouseId: soWarehouseId,
        taxRate: Number(soTaxRate) || 0,
        paymentMethod: soPaymentMethod,
        notes: soNotes,
        items,
      });

      setOrders([data, ...orders]);
      setShowCreateSO(false);
      setSoItems([{ variantSku: '', productName: '', quantity: '1', unitPrice: '0.00' }]);
      setSuccess(`B2B Sales Order ${data.orderNumber} created (FR-5.1 Credit Guardrail Passed).`);
    } catch (e) {
      setError(e.response?.data?.message || 'Order creation failed');
    }
  }

  async function confirmOrder(order) {
    try {
      const { data } = await api.patch(`/sales-orders/${order._id}/confirm`);
      setOrders(orders.map(o => o._id === data._id ? data : o));
      setSuccess(`Order ${order.orderNumber} confirmed.`);
    } catch (e) {
      setError(e.response?.data?.message || 'Confirmation failed');
    }
  }

  async function allocateOrder(order) {
    try {
      const { data } = await api.patch(`/sales-orders/${order._id}/allocate`);
      setOrders(orders.map(o => o._id === data._id ? data : o));
      setSuccess(`Order ${order.orderNumber} allocated. Stock reserved.`);
    } catch (e) {
      setError(e.response?.data?.message || 'Allocation failed');
    }
  }

  async function dispatchOrder(order) {
    try {
      const { data } = await api.patch(`/sales-orders/${order._id}/dispatch`);
      setOrders(orders.map(o => o._id === data.order._id ? data.order : o));
      setInvoices([data.invoice, ...invoices]);
      setSuccess(`Order ${order.orderNumber} dispatched! Invoice ${data.invoice.invoiceNumber} generated. Historical COGS recorded (FR-5.3, FR-5.4).`);
      fetchData();
    } catch (e) {
      setError(e.response?.data?.message || 'Dispatch failed');
    }
  }

  async function handleCreateRMA(e) {
    e.preventDefault();
    setError('');
    setSuccess('');

    try {
      const items = rmaItems.map(i => ({
        variantSku: i.variantSku.trim(),
        productName: i.productName.trim(),
        returnedQuantity: Number(i.returnedQuantity),
        unitPrice: Number(i.unitPrice),
        disposition: i.disposition,
      }));

      const { data } = await api.post('/rma', {
        customerId: rmaCustomerId,
        salesOrderId: rmaSalesOrderId || undefined,
        warehouseId: rmaWarehouseId,
        items,
        reason: rmaReason,
      });

      setRmas([data, ...rmas]);
      setShowCreateRMA(false);
      setRmaItems([{ variantSku: '', productName: '', returnedQuantity: '1', unitPrice: '0.00', disposition: 'RETURN_TO_STOCK' }]);
      setSuccess(`RMA ${data.rmaNumber} authorized.`);
    } catch (e) {
      setError(e.response?.data?.message || 'RMA creation failed');
    }
  }

  async function processRMA(rma) {
    try {
      const { data } = await api.patch(`/rma/${rma._id}/process`);
      setRmas(rmas.map(r => r._id === data._id ? data : r));
      setSuccess(`RMA ${rma.rmaNumber} processed. Credit Note ${data.creditNoteNumber} issued. Customer balance reduced by $${data.creditNoteAmount} (FR-5.5).`);
      fetchData();
    } catch (e) {
      setError(e.response?.data?.message || 'Processing failed');
    }
  }

  async function handleRecordPayment(e) {
    e.preventDefault();
    setError('');
    setSuccess('');

    try {
      const allocations = payAllocations
        .filter(a => a.invoiceId && a.amountAllocated)
        .map(a => ({
          invoiceId: a.invoiceId,
          amountAllocated: Number(a.amountAllocated),
        }));

      const { data } = await api.post('/payments', {
        customerId: payCustomerId,
        totalAmount: Number(payAmount),
        paymentMethod: payMethod,
        notes: payNotes,
        allocations,
      });

      setPayments([data, ...payments]);
      setShowCreatePayment(false);
      setPayAmount('');
      setPayNotes('');
      setPayAllocations([{ invoiceId: '', amountAllocated: '' }]);
      setSuccess(`Lump-sum payment ${data.paymentNumber} of $${data.totalAmount} settled across ${allocations.length} invoices (FR-5.6).`);
      fetchData();
    } catch (e) {
      setError(e.response?.data?.message || 'Payment allocation failed');
    }
  }

  if (loading) return <div style={{ color: '#64748b' }}>Loading B2B Sales & Credit Operations...</div>;

  const openInvoicesForSelectedCustomer = invoices.filter(
    inv => inv.customerId?._id === payCustomerId && inv.status !== 'PAID'
  );

  return (
    <div>
      {/* Navigation Tabs */}
      <div style={{ display: 'flex', gap: '8px', marginBottom: '24px', borderBottom: '2px solid #e2e8f0', flexWrap: 'wrap' }}>
        {[
          ['orders', `📄 Sales Orders (${orders.length})`],
          ['invoices', `🧾 Invoices & Bills (${invoices.length})`],
          ['rma', `↩️ RMA Returns & Credit Notes (${rmas.length})`],
          ['payments', `💳 Payment Allocations (${payments.length})`],
        ].map(([tab, label]) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            style={{
              padding: '12px 20px',
              border: 'none',
              cursor: 'pointer',
              fontWeight: '600',
              fontSize: '0.9rem',
              borderBottom: activeTab === tab ? '2px solid #2563eb' : '2px solid transparent',
              color: activeTab === tab ? '#2563eb' : '#64748b',
              backgroundColor: 'transparent',
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <div style={styles.errorBanner}>{error}</div>}
      {success && <div style={styles.successBanner}>{success}</div>}

      {/* ====== TAB 1: SALES ORDERS ====== */}
      {activeTab === 'orders' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '16px' }}>
            <button
              onClick={() => setShowCreateSO(!showCreateSO)}
              style={styles.primaryBtn}
            >
              {showCreateSO ? 'Close Order Form' : '+ New B2B Sales Order'}
            </button>
          </div>

          {showCreateSO && (
            <div style={{ ...styles.card, marginBottom: '24px' }}>
              <h3 style={styles.cardTitle}>Create B2B Sales Order (FR-5.1 Credit Guardrails)</h3>
              <form onSubmit={handleCreateSO} style={styles.formGroup}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
                  <div>
                    <label style={styles.label}>Customer Account *</label>
                    <select
                      value={soCustomerId}
                      onChange={e => setSoCustomerId(e.target.value)}
                      required
                      style={styles.input}
                    >
                      <option value="" disabled>
                        {customers.length ? 'Select a customer account' : 'No customer accounts available'}
                      </option>
                      {customers.map(c => (
                        <option key={c._id} value={c._id}>
                          {c.companyName || c.name} {c.isOnCreditHold ? '🔒 (ON CREDIT HOLD)' : `(Avail: $${(c.creditLimit - c.currentBalance).toFixed(0)})`}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label style={styles.label}>Fulfillment Warehouse *</label>
                    <select
                      value={soWarehouseId}
                      onChange={e => setSoWarehouseId(e.target.value)}
                      required
                      style={styles.input}
                    >
                      <option value="" disabled>
                        {warehouses.length ? 'Select a fulfillment warehouse' : 'No warehouses available'}
                      </option>
                      {warehouses.map(w => (
                        <option key={w._id} value={w._id}>{w.name} ({w.code})</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label style={styles.label}>Payment Term / Method</label>
                    <select
                      value={soPaymentMethod}
                      onChange={e => setSoPaymentMethod(e.target.value)}
                      style={styles.input}
                    >
                      <option value="credit">Net Terms Credit (Invoiced)</option>
                      <option value="transfer">Direct Bank Transfer</option>
                      <option value="card">Corporate Card</option>
                      <option value="cash">Cash on Delivery</option>
                    </select>
                  </div>
                  <div>
                    <label style={styles.label}>Sales Tax Rate (%)</label>
                    <input
                      type="number"
                      value={soTaxRate}
                      onChange={e => setSoTaxRate(e.target.value)}
                      style={styles.input}
                    />
                  </div>
                </div>

                {/* Line items */}
                <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <label style={styles.label}>B2B Line Items (Supports Tiered Pricing FR-2.3)</label>
                    <button
                      type="button"
                      onClick={() => setSoItems([...soItems, { variantSku: '', productName: '', quantity: '1', unitPrice: '0.00' }])}
                      style={styles.addRowBtn}
                    >
                      + Add Item
                    </button>
                  </div>

                  {soItems.map((item, idx) => (
                    <div key={idx} style={styles.itemRowCard}>
                      {products.length > 0 && (
                        <select
                          onChange={e => handleQuickSelectProduct(idx, products.find(p => p._id === e.target.value))}
                          style={{ ...styles.input, marginBottom: '8px' }}
                        >
                          <option value="">Quick Select Product from Catalog...</option>
                          {products.map(p => (
                            <option key={p._id} value={p._id}>{p.name} ({p.sku}) - Stock: {p.stockQuantity}</option>
                          ))}
                        </select>
                      )}

                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr 1fr 1fr auto', gap: '8px', alignItems: 'center' }}>
                        <input
                          placeholder="SKU *"
                          value={item.variantSku}
                          onChange={e => setSoItems(soItems.map((x, j) => j === idx ? { ...x, variantSku: e.target.value } : x))}
                          required
                          style={styles.input}
                        />
                        <input
                          placeholder="Product Name *"
                          value={item.productName}
                          onChange={e => setSoItems(soItems.map((x, j) => j === idx ? { ...x, productName: e.target.value } : x))}
                          required
                          style={styles.input}
                        />
                        <input
                          type="number"
                          placeholder="Quantity"
                          value={item.quantity}
                          onChange={e => setSoItems(soItems.map((x, j) => j === idx ? { ...x, quantity: e.target.value } : x))}
                          required
                          style={styles.input}
                        />
                        <input
                          type="number"
                          step="0.01"
                          placeholder="Unit Price"
                          value={item.unitPrice}
                          onChange={e => setSoItems(soItems.map((x, j) => j === idx ? { ...x, unitPrice: e.target.value } : x))}
                          required
                          style={styles.input}
                        />
                        {soItems.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setSoItems(soItems.filter((_, j) => j !== idx))}
                            style={styles.delBtn}
                          >
                            ✕
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                <textarea
                  placeholder="Order notes, customer purchase reference..."
                  value={soNotes}
                  onChange={e => setSoNotes(e.target.value)}
                  style={{ ...styles.input, minHeight: '50px' }}
                />

                <button type="submit" style={styles.primaryBtn}>Create & Verify Credit Limit</button>
              </form>
            </div>
          )}

          {/* Orders Table */}
          <div style={styles.card}>
            <div style={styles.tableHeader}>
              <h3 style={styles.cardTitle}>B2B Sales Order Records</h3>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    <th style={styles.th}>Order Number</th>
                    <th style={styles.th}>Customer</th>
                    <th style={styles.th}>Warehouse</th>
                    <th style={styles.th}>Grand Total</th>
                    <th style={styles.th}>Status (Figure 2)</th>
                    <th style={styles.th}>Payment Method</th>
                    <th style={styles.th}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {orders.length === 0 ? (
                    <tr><td colSpan="7" style={styles.emptyTd}>No sales orders created yet.</td></tr>
                  ) : orders.map(ord => {
                    const sc = SO_STATUS_COLORS[ord.status] || SO_STATUS_COLORS.DRAFT;
                    return (
                      <tr key={ord._id} style={styles.tr}>
                        <td style={{ ...styles.td, fontFamily: 'monospace', fontWeight: '700' }}>{ord.orderNumber}</td>
                        <td style={styles.td}>
                          <div><strong>{ord.customerId?.companyName || ord.customerId?.name || 'Walk-in'}</strong></div>
                          {ord.customerId?.isOnCreditHold && (
                            <span style={{ fontSize: '0.7rem', color: '#dc2626', fontWeight: '700' }}>🔒 Credit Hold</span>
                          )}
                        </td>
                        <td style={styles.td}><span style={styles.codeBadge}>{ord.warehouseId?.code || 'Main'}</span></td>
                        <td style={{ ...styles.td, fontWeight: '700', color: '#16a34a' }}>{formatPrice(ord.grandTotal)}</td>
                        <td style={styles.td}>
                          <span style={{
                            padding: '3px 8px',
                            borderRadius: '12px',
                            fontSize: '0.75rem',
                            fontWeight: '700',
                            backgroundColor: sc.bg,
                            color: sc.color,
                          }}>
                            {ord.status}
                          </span>
                        </td>
                        <td style={styles.td}>{ord.paymentMethod?.toUpperCase()}</td>
                        <td style={{ ...styles.td, display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                          {ord.status === 'DRAFT' && (
                            <button onClick={() => confirmOrder(ord)} style={styles.actionBtn}>
                              Confirm
                            </button>
                          )}
                          {ord.status === 'CONFIRMED' && (
                            <button onClick={() => allocateOrder(ord)} style={{ ...styles.actionBtn, backgroundColor: '#fdf4ff', color: '#9333ea', borderColor: '#f0abfc' }}>
                              Allocate Stock
                            </button>
                          )}
                          {['CONFIRMED', 'ALLOCATED'].includes(ord.status) && (
                            <button onClick={() => dispatchOrder(ord)} style={styles.dispatchBtn}>
                              🚀 Dispatch & Invoice
                            </button>
                          )}
                          {ord.invoiceId && (
                            <button onClick={() => generateInvoicePDF(ord, activeCurrency.symbol, organization)} style={styles.pdfBtn}>
                              📄 PDF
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
        </div>
      )}

      {/* ====== TAB 2: INVOICES ====== */}
      {activeTab === 'invoices' && (
        <div style={styles.card}>
          <div style={styles.tableHeader}>
            <h3 style={styles.cardTitle}>Accounts Receivable — Invoices ({invoices.length})</h3>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={styles.table}>
              <thead>
                <tr>
                  <th style={styles.th}>Invoice No.</th>
                  <th style={styles.th}>Customer</th>
                  <th style={styles.th}>Amount Due</th>
                  <th style={styles.th}>Amount Paid</th>
                  <th style={styles.th}>Balance</th>
                  <th style={styles.th}>Status</th>
                  <th style={styles.th}>Due Date</th>
                  <th style={styles.th}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {invoices.length === 0 ? (
                  <tr><td colSpan="8" style={styles.emptyTd}>No invoices issued yet. Dispatched orders generate invoices automatically.</td></tr>
                ) : invoices.map(inv => {
                  const balance = Math.max(0, inv.amountDue - inv.amountPaid);
                  return (
                    <tr key={inv._id} style={styles.tr}>
                      <td style={{ ...styles.td, fontFamily: 'monospace', fontWeight: '700' }}>{inv.invoiceNumber}</td>
                      <td style={styles.td}>{inv.customerName || inv.customerId?.companyName}</td>
                      <td style={{ ...styles.td, fontWeight: '700' }}>{formatPrice(inv.amountDue)}</td>
                      <td style={{ ...styles.td, color: '#16a34a' }}>{formatPrice(inv.amountPaid)}</td>
                      <td style={{ ...styles.td, fontWeight: '700', color: balance > 0 ? '#b45309' : '#16a34a' }}>
                        {formatPrice(balance)}
                      </td>
                      <td style={styles.td}>
                        <span style={{
                          padding: '3px 8px',
                          borderRadius: '12px',
                          fontSize: '0.75rem',
                          fontWeight: '700',
                          backgroundColor: inv.status === 'PAID' ? '#f0fdf4' : inv.status === 'PARTIAL' ? '#fffbeb' : '#fef2f2',
                          color: inv.status === 'PAID' ? '#16a34a' : inv.status === 'PARTIAL' ? '#b45309' : '#dc2626',
                        }}>
                          {inv.status}
                        </span>
                      </td>
                      <td style={styles.td}>{inv.dueDate ? new Date(inv.dueDate).toLocaleDateString() : '—'}</td>
                      <td style={{ ...styles.td, display: 'flex', gap: '6px' }}>
                        <button onClick={() => generateInvoicePDF(inv, activeCurrency.symbol, organization)} style={styles.pdfBtn}>
                          📄 PDF
                        </button>
                        <button onClick={() => printThermalReceipt(inv, activeCurrency.symbol, organization)} style={styles.thermalBtn}>
                          🖨️ Thermal
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ====== TAB 3: RMA RETURNS ====== */}
      {activeTab === 'rma' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '16px' }}>
            <button onClick={() => setShowCreateRMA(!showCreateRMA)} style={styles.warningBtn}>
              {showCreateRMA ? 'Close Form' : '+ Authorize Customer Return (RMA)'}
            </button>
          </div>

          {showCreateRMA && (
            <div style={{ ...styles.card, marginBottom: '24px' }}>
              <h3 style={styles.cardTitle}>Authorize Return Merchandise (RMA) — FR-5.5</h3>
              <form onSubmit={handleCreateRMA} style={styles.formGroup}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
                  <div>
                    <label style={styles.label}>Customer *</label>
                    <select
                      value={rmaCustomerId}
                      onChange={e => setRmaCustomerId(e.target.value)}
                      required
                      style={styles.input}
                    >
                      {customers.map(c => (
                        <option key={c._id} value={c._id}>{c.companyName || c.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label style={styles.label}>Receiving Warehouse *</label>
                    <select
                      value={rmaWarehouseId}
                      onChange={e => setRmaWarehouseId(e.target.value)}
                      required
                      style={styles.input}
                    >
                      {warehouses.map(w => (
                        <option key={w._id} value={w._id}>{w.name} ({w.code})</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label style={styles.label}>Sales Order Reference</label>
                    <select
                      value={rmaSalesOrderId}
                      onChange={e => setRmaSalesOrderId(e.target.value)}
                      style={styles.input}
                    >
                      <option value="">No linked order (direct return)</option>
                      {orders.filter(o => o.customerId?._id === rmaCustomerId || o.customerId === rmaCustomerId).map(o => (
                        <option key={o._id} value={o._id}>{o.orderNumber} (${o.grandTotal})</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '16px' }}>
                  <label style={styles.label}>Returned Product Lines & Disposition</label>
                  {rmaItems.map((item, idx) => (
                    <div key={idx} style={{ display: 'grid', gridTemplateColumns: '1fr 2fr 1fr 1fr 1.5fr auto', gap: '8px', marginBottom: '8px', alignItems: 'center' }}>
                      <input
                        placeholder="SKU *"
                        value={item.variantSku}
                        onChange={e => setRmaItems(rmaItems.map((x, j) => j === idx ? { ...x, variantSku: e.target.value } : x))}
                        required
                        style={styles.input}
                      />
                      <input
                        placeholder="Product Name"
                        value={item.productName}
                        onChange={e => setRmaItems(rmaItems.map((x, j) => j === idx ? { ...x, productName: e.target.value } : x))}
                        required
                        style={styles.input}
                      />
                      <input
                        type="number"
                        placeholder="Qty"
                        value={item.returnedQuantity}
                        onChange={e => setRmaItems(rmaItems.map((x, j) => j === idx ? { ...x, returnedQuantity: e.target.value } : x))}
                        required
                        style={styles.input}
                      />
                      <input
                        type="number"
                        placeholder="Unit Price"
                        value={item.unitPrice}
                        onChange={e => setRmaItems(rmaItems.map((x, j) => j === idx ? { ...x, unitPrice: e.target.value } : x))}
                        required
                        style={styles.input}
                      />
                      <select
                        value={item.disposition}
                        onChange={e => setRmaItems(rmaItems.map((x, j) => j === idx ? { ...x, disposition: e.target.value } : x))}
                        style={styles.input}
                      >
                        <option value="RETURN_TO_STOCK">Restock to Active Stock</option>
                        <option value="QUARANTINE">Route to Quarantine (Damaged)</option>
                        <option value="SCRAPPED">Scrapped / Write-off</option>
                      </select>
                      {rmaItems.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setRmaItems(rmaItems.filter((_, j) => j !== idx))}
                          style={styles.delBtn}
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <input
                  placeholder="Reason for return / Defect details..."
                  value={rmaReason}
                  onChange={e => setRmaReason(e.target.value)}
                  style={styles.input}
                />

                <button type="submit" style={styles.warningBtn}>Authorize Return & Issue RMA</button>
              </form>
            </div>
          )}

          <div style={styles.card}>
            <div style={styles.tableHeader}>
              <h3 style={styles.cardTitle}>RMA Returns & Credit Notes Log</h3>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    <th style={styles.th}>RMA Ref</th>
                    <th style={styles.th}>Customer</th>
                    <th style={styles.th}>Credit Note Value</th>
                    <th style={styles.th}>Credit Note #</th>
                    <th style={styles.th}>Status</th>
                    <th style={styles.th}>Reason</th>
                    <th style={styles.th}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {rmas.length === 0 ? (
                    <tr><td colSpan="7" style={styles.emptyTd}>No RMAs filed yet.</td></tr>
                  ) : rmas.map(r => (
                    <tr key={r._id} style={styles.tr}>
                      <td style={{ ...styles.td, fontFamily: 'monospace', fontWeight: '700' }}>{r.rmaNumber}</td>
                      <td style={styles.td}>{r.customerId?.companyName || r.customerId?.name}</td>
                      <td style={{ ...styles.td, fontWeight: '700', color: '#dc2626' }}>
                        {formatPrice(r.creditNoteAmount)}
                      </td>
                      <td style={{ ...styles.td, fontFamily: 'monospace' }}>{r.creditNoteNumber || '—'}</td>
                      <td style={styles.td}>
                        <span style={{
                          padding: '3px 8px',
                          borderRadius: '12px',
                          fontSize: '0.75rem',
                          fontWeight: '700',
                          backgroundColor: r.status === 'COMPLETED' ? '#f0fdf4' : '#fffbeb',
                          color: r.status === 'COMPLETED' ? '#16a34a' : '#b45309',
                        }}>
                          {r.status}
                        </span>
                      </td>
                      <td style={{ ...styles.td, fontSize: '0.85rem', color: '#64748b' }}>{r.reason || '—'}</td>
                      <td style={styles.td}>
                        {r.status === 'PENDING' && (
                          <button onClick={() => processRMA(r)} style={styles.successBtn}>
                            Process & Issue Credit Note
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
      )}

      {/* ====== TAB 4: PAYMENT ALLOCATION ====== */}
      {activeTab === 'payments' && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '16px' }}>
            <button onClick={() => setShowCreatePayment(!showCreatePayment)} style={styles.primaryBtn}>
              {showCreatePayment ? 'Close' : '+ Allocate Lump-Sum Payment (FR-5.6)'}
            </button>
          </div>

          {showCreatePayment && (
            <div style={{ ...styles.card, marginBottom: '24px' }}>
              <h3 style={styles.cardTitle}>Lump-Sum Payment Allocation Across Open Invoices (FR-5.6)</h3>
              <form onSubmit={handleRecordPayment} style={styles.formGroup}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '16px' }}>
                  <div>
                    <label style={styles.label}>Customer Account *</label>
                    <select
                      value={payCustomerId}
                      onChange={e => setPayCustomerId(e.target.value)}
                      required
                      style={styles.input}
                    >
                      {customers.map(c => (
                        <option key={c._id} value={c._id}>
                          {c.companyName || c.name} (Balance Due: ${c.currentBalance?.toFixed(2)})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label style={styles.label}>Total Settlement Amount *</label>
                    <input
                      type="number"
                      step="0.01"
                      placeholder="Total received ($)"
                      value={payAmount}
                      onChange={e => setPayAmount(e.target.value)}
                      required
                      style={styles.input}
                    />
                  </div>
                  <div>
                    <label style={styles.label}>Payment Method</label>
                    <select
                      value={payMethod}
                      onChange={e => setPayMethod(e.target.value)}
                      style={styles.input}
                    >
                      <option value="transfer">Bank Transfer / Wire</option>
                      <option value="check">Company Check</option>
                      <option value="card">Credit Card</option>
                      <option value="cash">Cash Settlement</option>
                    </select>
                  </div>
                </div>

                <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '16px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                    <label style={styles.label}>Invoice Allocation Splits</label>
                    <button
                      type="button"
                      onClick={() => setPayAllocations([...payAllocations, { invoiceId: '', amountAllocated: '' }])}
                      style={styles.addRowBtn}
                    >
                      + Add Invoice Split
                    </button>
                  </div>

                  {openInvoicesForSelectedCustomer.length === 0 && (
                    <div style={{ fontSize: '0.85rem', color: '#64748b', fontStyle: 'italic', marginBottom: '8px' }}>
                      Tip: You can manually input or select from invoices below.
                    </div>
                  )}

                  {payAllocations.map((alloc, idx) => (
                    <div key={idx} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr auto', gap: '8px', marginBottom: '8px', alignItems: 'center' }}>
                      <select
                        value={alloc.invoiceId}
                        onChange={e => setPayAllocations(payAllocations.map((a, j) => j === idx ? { ...a, invoiceId: e.target.value } : a))}
                        required
                        style={styles.input}
                      >
                        <option value="">Select Invoice to settle...</option>
                        {invoices.filter(i => i.status !== 'PAID').map(inv => (
                          <option key={inv._id} value={inv._id}>
                            {inv.invoiceNumber} — {inv.customerName} (Due: ${inv.amountDue}, Remaining: ${(inv.amountDue - inv.amountPaid).toFixed(2)})
                          </option>
                        ))}
                      </select>

                      <input
                        type="number"
                        step="0.01"
                        placeholder="Amount to allocate ($)"
                        value={alloc.amountAllocated}
                        onChange={e => setPayAllocations(payAllocations.map((a, j) => j === idx ? { ...a, amountAllocated: e.target.value } : a))}
                        required
                        style={styles.input}
                      />

                      {payAllocations.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setPayAllocations(payAllocations.filter((_, j) => j !== idx))}
                          style={styles.delBtn}
                        >
                          ✕
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <input
                  placeholder="Payment reference (e.g., Bank Ref, Check #, Memo)..."
                  value={payNotes}
                  onChange={e => setPayNotes(e.target.value)}
                  style={styles.input}
                />

                <button type="submit" style={styles.successBtn}>Apply Payment Allocation & Rebalance</button>
              </form>
            </div>
          )}

          <div style={styles.card}>
            <div style={styles.tableHeader}>
              <h3 style={styles.cardTitle}>Payment Allocation Records</h3>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    <th style={styles.th}>Payment Number</th>
                    <th style={styles.th}>Customer</th>
                    <th style={styles.th}>Total Amount</th>
                    <th style={styles.th}>Method</th>
                    <th style={styles.th}>Invoices Settled</th>
                    <th style={styles.th}>Recorded By</th>
                    <th style={styles.th}>Date</th>
                  </tr>
                </thead>
                <tbody>
                  {payments.length === 0 ? (
                    <tr><td colSpan="7" style={styles.emptyTd}>No payment records found.</td></tr>
                  ) : payments.map(p => (
                    <tr key={p._id} style={styles.tr}>
                      <td style={{ ...styles.td, fontFamily: 'monospace', fontWeight: '700' }}>{p.paymentNumber}</td>
                      <td style={styles.td}>{p.customerName || p.customerId?.companyName}</td>
                      <td style={{ ...styles.td, fontWeight: '700', color: '#16a34a' }}>{formatPrice(p.totalAmount)}</td>
                      <td style={styles.td}><span style={styles.codeBadge}>{p.paymentMethod?.toUpperCase()}</span></td>
                      <td style={styles.td}>{p.allocations?.length || 0} invoice allocations</td>
                      <td style={styles.td}>{p.recordedBy?.name || 'Accountant'}</td>
                      <td style={styles.td}>{new Date(p.createdAt).toLocaleDateString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const styles = {
  card: { backgroundColor: '#ffffff', borderRadius: '12px', padding: '24px', border: '1px solid #e2e8f0', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' },
  cardTitle: { margin: '0 0 16px 0', fontSize: '1.1rem', fontWeight: '700', color: '#0f172a' },
  formGroup: { display: 'flex', flexDirection: 'column', gap: '12px' },
  label: { fontSize: '0.75rem', fontWeight: '600', color: '#475569', marginBottom: '4px', display: 'block' },
  input: { padding: '10px 14px', borderRadius: '8px', border: '1px solid #cbd5e1', fontSize: '0.9rem', boxSizing: 'border-box', width: '100%', backgroundColor: '#f8fafc' },
  primaryBtn: { padding: '10px 16px', backgroundColor: '#2563eb', color: '#ffffff', border: 'none', borderRadius: '8px', fontWeight: '600', fontSize: '0.9rem', cursor: 'pointer' },
  successBtn: { padding: '10px 16px', backgroundColor: '#16a34a', color: '#ffffff', border: 'none', borderRadius: '8px', fontWeight: '600', fontSize: '0.9rem', cursor: 'pointer' },
  warningBtn: { padding: '10px 16px', backgroundColor: '#b45309', color: '#ffffff', border: 'none', borderRadius: '8px', fontWeight: '600', fontSize: '0.9rem', cursor: 'pointer' },
  dispatchBtn: { padding: '4px 10px', backgroundColor: '#eff6ff', color: '#2563eb', border: '1px solid #bfdbfe', borderRadius: '6px', fontSize: '0.75rem', fontWeight: '700', cursor: 'pointer' },
  actionBtn: { padding: '4px 10px', backgroundColor: '#f8fafc', color: '#334155', border: '1px solid #cbd5e1', borderRadius: '6px', fontSize: '0.75rem', fontWeight: '600', cursor: 'pointer' },
  pdfBtn: { padding: '4px 8px', backgroundColor: '#f8fafc', color: '#dc2626', border: '1px solid #fecaca', borderRadius: '6px', fontSize: '0.75rem', fontWeight: '600', cursor: 'pointer' },
  thermalBtn: { padding: '4px 8px', backgroundColor: '#f8fafc', color: '#0284c7', border: '1px solid #bae6fd', borderRadius: '6px', fontSize: '0.75rem', fontWeight: '600', cursor: 'pointer' },
  addRowBtn: { padding: '4px 10px', backgroundColor: '#eff6ff', color: '#2563eb', border: '1px solid #bfdbfe', borderRadius: '6px', fontSize: '0.75rem', fontWeight: '600', cursor: 'pointer' },
  delBtn: { padding: '8px', backgroundColor: '#fee2e2', color: '#dc2626', border: 'none', borderRadius: '6px', cursor: 'pointer', fontWeight: '700' },
  itemRowCard: { border: '1px solid #e2e8f0', borderRadius: '8px', padding: '12px', marginBottom: '8px', backgroundColor: '#ffffff' },
  tableHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' },
  table: { width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.9rem' },
  th: { padding: '12px 16px', backgroundColor: '#f8fafc', color: '#64748b', fontWeight: '600', borderBottom: '1px solid #e2e8f0' },
  td: { padding: '14px 16px', borderBottom: '1px solid #f1f5f9', color: '#334155' },
  tr: { transition: 'background-color 0.15s' },
  emptyTd: { padding: '24px', textAlign: 'center', color: '#94a3b8' },
  codeBadge: { backgroundColor: '#e0f2fe', color: '#0369a1', padding: '2px 8px', borderRadius: '4px', fontSize: '0.75rem', fontWeight: '700', fontFamily: 'monospace' },
  errorBanner: { padding: '10px 14px', backgroundColor: '#fef2f2', color: '#dc2626', borderRadius: '8px', marginBottom: '16px', fontSize: '0.9rem' },
  successBanner: { padding: '10px 14px', backgroundColor: '#f0fdf4', color: '#16a34a', borderRadius: '8px', marginBottom: '16px', fontSize: '0.9rem' },
};
