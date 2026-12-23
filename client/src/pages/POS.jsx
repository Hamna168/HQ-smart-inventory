import { useState, useEffect } from 'react';
import { api } from '../api';
import { generateInvoicePDF, generateDeliveryNotePDF } from '../utils/pdf';
import { printThermalReceipt, printThermalPackingSlip } from '../utils/thermalPrint';
import { useCurrency } from '../context/CurrencyContext';
import { useOrganization } from '../context/OrganizationContext';

export default function POS() {
  const { formatPrice, activeCurrency } = useCurrency();
  const { organization } = useOrganization();
  const [products, setProducts] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState([]);
  const [customerName, setCustomerName] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [taxRate, setTaxRate] = useState(5);
  const [salesHistory, setSalesHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successInvoice, setSuccessInvoice] = useState(null);
  const [scannedFeedback, setScannedFeedback] = useState('');

  useEffect(() => {
    fetchData();
  }, []);

  // Hardware Barcode Scanner Input Intercept (NFR-4.1)
  // Captures USB/HID keyboard-emulated barcode scans directly without requiring focus shifts
  useEffect(() => {
    let buffer = '';
    let lastKeyTime = Date.now();

    const handleGlobalKeyDown = (e) => {
      const activeEl = document.activeElement;
      const isInput = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'SELECT');

      const now = Date.now();
      const delta = now - lastKeyTime;
      lastKeyTime = now;

      if (e.key === 'Enter') {
        if (buffer.length >= 3) {
          const barcode = buffer.trim();
          buffer = '';
          // Resolve barcode to product
          const match = products.find(p =>
            (p.sku && p.sku.toLowerCase() === barcode.toLowerCase()) ||
            (p.variants && p.variants.some(v => (v.sku && v.sku.toLowerCase() === barcode.toLowerCase()) || (v.barcode && v.barcode.toLowerCase() === barcode.toLowerCase())))
          );

          if (match) {
            addToCart(match);
            setScannedFeedback(`⚡ Hardware Barcode Intercept: Added "${match.name || match.productName}" (${barcode}) to cart`);
            setTimeout(() => setScannedFeedback(''), 4000);
          } else {
            setSearch(barcode);
            setScannedFeedback(`⚡ Hardware Barcode Intercept: "${barcode}" routed to product feed`);
            setTimeout(() => setScannedFeedback(''), 4000);
          }
        }
      } else if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
        if (!isInput) {
          if (delta > 120) {
            buffer = e.key;
          } else {
            buffer += e.key;
          }
        }
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [products]);

  async function fetchData() {
    try {
      const [prodRes, salesRes, custRes] = await Promise.all([
        api.get('/products'),
        api.get('/sales'),
        api.get('/customers'),
      ]);
      setProducts(prodRes.data);
      setSalesHistory(salesRes.data);
      setCustomers(custRes.data.customers || custRes.data || []);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }

  function addToCart(product) {
    if (product.stockQuantity <= 0) return;
    const existing = cart.find(item => item._id === product._id);
    if (existing) {
      if (existing.quantity >= product.stockQuantity) return;
      setCart(cart.map(item => item._id === product._id ? { ...item, quantity: item.quantity + 1 } : item));
    } else {
      setCart([...cart, { ...product, quantity: 1 }]);
    }
  }

  function updateQuantity(productId, qty) {
    if (qty <= 0) {
      setCart(cart.filter(item => item._id !== productId));
    } else {
      const prod = products.find(p => p._id === productId);
      if (prod && qty > prod.stockQuantity) return;
      setCart(cart.map(item => item._id === productId ? { ...item, quantity: qty } : item));
    }
  }

  const selectedCustomer = customers.find(c => c._id === selectedCustomerId);

  async function handleCheckout(e) {
    e.preventDefault();
    if (cart.length === 0) return;
    setError('');
    setSuccessInvoice(null);

    // Front-end credit validation before API call (FR-5.1)
    if (paymentMethod === 'credit') {
      if (!selectedCustomer) {
        setError('Credit sales require selecting a registered B2B Customer.');
        return;
      }
      if (selectedCustomer.isOnCreditHold) {
        setError(`Customer is on credit hold: ${selectedCustomer.creditHoldReason || 'Account frozen'}. Cannot authorize sale.`);
        return;
      }
      const available = Math.max(0, (selectedCustomer.creditLimit || 0) - (selectedCustomer.currentBalance || 0));
      if (grandTotal > available) {
        setError(`Order total (${formatPrice(grandTotal)}) exceeds available credit limit (${formatPrice(available)}).`);
        return;
      }
    }

    try {
      const payload = {
        items: cart.map(item => ({ productId: item._id, quantity: item.quantity })),
        taxRate: Number(taxRate),
        paymentMethod,
        customerId: selectedCustomerId || undefined,
        customerName: selectedCustomer
          ? (selectedCustomer.companyName ? `${selectedCustomer.name} (${selectedCustomer.companyName})` : selectedCustomer.name)
          : (customerName || 'Walk-in Customer'),
      };

      const { data } = await api.post('/sales', payload);
      setSuccessInvoice(data);
      setCart([]);
      setCustomerName('');
      setSelectedCustomerId('');
      fetchData();
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Checkout failed');
    }
  }

  const subtotal = cart.reduce((acc, item) => acc + (item.sellingPrice * item.quantity), 0);
  const tax = subtotal * (taxRate / 100);
  const grandTotal = subtotal + tax;

  const filteredProducts = products.filter(p =>
    (p.name && p.name.toLowerCase().includes(search.toLowerCase())) ||
    (p.sku && p.sku.toLowerCase().includes(search.toLowerCase()))
  );

  if (loading) return <div style={{ color: '#64748b' }}>Loading POS Terminal...</div>;

  return (
    <div>
      {/* Hardware Scanner Feedback Banner (NFR-4.1) */}
      {scannedFeedback && (
        <div style={styles.scannerBanner}>
          {scannedFeedback}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 380px', gap: '32px' }}>
        {/* Left Column */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
          <div style={styles.card}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <input
                type="text"
                placeholder="🔍 Search items by SKU or Name (or scan with USB barcode scanner without focus shift)..."
                value={search}
                onChange={e => setSearch(e.target.value)}
                style={styles.searchInput}
              />
              {search && (
                <button onClick={() => setSearch('')} style={styles.clearBtn}>Clear</button>
              )}
            </div>
          </div>

          <div style={styles.productGrid}>
            {filteredProducts.map(p => (
              <div
                key={p._id}
                onClick={() => addToCart(p)}
                style={{
                  ...styles.productCard,
                  opacity: p.stockQuantity <= 0 ? 0.5 : 1,
                  cursor: p.stockQuantity <= 0 ? 'not-allowed' : 'pointer'
                }}
              >
                <div style={styles.productSku}>{p.sku}</div>
                <div style={styles.productName}>{p.name}</div>
                <div style={styles.productPrice}>{formatPrice(p.sellingPrice)}</div>
                <div style={{
                  fontSize: '0.75rem',
                  fontWeight: '700',
                  color: p.stockQuantity <= 5 ? '#dc2626' : '#16a34a'
                }}>
                  Stock: {p.stockQuantity}
                </div>
              </div>
            ))}
          </div>

          <div style={styles.card}>
            <h3 style={styles.cardTitle}>Recent Retail Transactions</h3>
            <div style={{ overflowX: 'auto' }}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    <th style={styles.th}>Invoice</th>
                    <th style={styles.th}>Customer</th>
                    <th style={styles.th}>Total</th>
                    <th style={styles.th}>Payment</th>
                    <th style={styles.th}>Direct Print Services (NFR-4.2)</th>
                  </tr>
                </thead>
                <tbody>
                  {salesHistory.map(s => (
                    <tr key={s._id} style={styles.tr}>
                      <td style={{ ...styles.td, fontWeight: '700', fontFamily: 'monospace' }}>{s.invoiceNumber}</td>
                      <td style={styles.td}>{s.customerName}</td>
                      <td style={{ ...styles.td, fontWeight: '700', color: '#16a34a' }}>{formatPrice(s.grandTotal)}</td>
                      <td style={styles.td}><span style={styles.paymentBadge}>{s.paymentMethod.toUpperCase()}</span></td>
                      <td style={{ ...styles.td, display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                        <button onClick={() => generateInvoicePDF(s, activeCurrency.symbol, organization)} style={styles.pdfBtn} title="Download PDF Tax Invoice">
                          📄 PDF
                        </button>
                        <button onClick={() => printThermalReceipt(s, activeCurrency.symbol, organization)} style={styles.thermalBtn} title="Print 80mm Thermal Receipt">
                          🖨️ Receipt
                        </button>
                        <button onClick={() => generateDeliveryNotePDF(s, organization)} style={styles.dnBtn} title="Generate Delivery Note Packing Slip">
                          📦 DN
                        </button>
                        <button onClick={() => printThermalPackingSlip(s, organization)} style={styles.thermalSlipBtn} title="Thermal Packing Slip">
                          🏷️ Slip
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Right Column: Cart */}
        <div>
          <div style={styles.cartCard}>
            <h3 style={styles.cardTitle}>Checkout Register</h3>

            {cart.length === 0 ? (
              <div style={styles.emptyCart}>Cart is empty. Click items or scan barcode to add.</div>
            ) : (
              <div style={styles.cartItemsList}>
                {cart.map(item => (
                  <div key={item._id} style={styles.cartItem}>
                    <div>
                      <div style={{ fontWeight: '600', color: '#0f172a' }}>{item.name}</div>
                      <div style={{ fontSize: '0.8rem', color: '#64748b' }}>{formatPrice(item.sellingPrice)} each</div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <button onClick={() => updateQuantity(item._id, item.quantity - 1)} style={styles.qtyBtn}>-</button>
                      <span style={{ fontWeight: '700', width: '20px', textAlign: 'center' }}>{item.quantity}</span>
                      <button onClick={() => updateQuantity(item._id, item.quantity + 1)} style={styles.qtyBtn}>+</button>
                    </div>
                    <div style={{ fontWeight: '700', color: '#0f172a' }}>
                      {formatPrice(item.sellingPrice * item.quantity)}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div style={styles.summarySection}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <label style={{ fontSize: '0.8rem', fontWeight: '600', color: '#475569' }}>
                  Customer / B2B Account:
                </label>
                <select
                  value={selectedCustomerId}
                  onChange={e => {
                    setSelectedCustomerId(e.target.value);
                    if (e.target.value) setCustomerName('');
                  }}
                  style={styles.input}
                >
                  <option value="">Walk-in Customer (Retail)</option>
                  {customers.map(c => (
                    <option key={c._id} value={c._id}>
                      {c.name} {c.companyName ? `(${c.companyName})` : ''} {c.isOnCreditHold ? '⛔ [HOLD]' : ''}
                    </option>
                  ))}
                </select>

                {!selectedCustomerId && (
                  <input
                    type="text"
                    placeholder="Walk-in Customer Name (Optional)"
                    value={customerName}
                    onChange={e => setCustomerName(e.target.value)}
                    style={styles.input}
                  />
                )}

                {selectedCustomer && (
                  <div style={{
                    backgroundColor: selectedCustomer.isOnCreditHold ? '#fef2f2' : '#f0fdf4',
                    border: `1px solid ${selectedCustomer.isOnCreditHold ? '#fca5a5' : '#bbf7d0'}`,
                    borderRadius: '8px',
                    padding: '10px 12px',
                    fontSize: '0.82rem',
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: '600', color: selectedCustomer.isOnCreditHold ? '#dc2626' : '#15803d' }}>
                      <span>{selectedCustomer.companyName || selectedCustomer.name}</span>
                      <span>{selectedCustomer.isOnCreditHold ? '⛔ ON HOLD' : '✓ Good Standing'}</span>
                    </div>
                    {selectedCustomer.isOnCreditHold ? (
                      <div style={{ color: '#b91c1c', marginTop: '4px' }}>
                        Reason: {selectedCustomer.creditHoldReason || 'Account frozen by admin'}
                      </div>
                    ) : (
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '4px', color: '#475569' }}>
                        <span>Limit: {formatPrice(selectedCustomer.creditLimit)}</span>
                        <span>Avail: <strong>{formatPrice(Math.max(0, (selectedCustomer.creditLimit || 0) - (selectedCustomer.currentBalance || 0)))}</strong></span>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                <select value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)} style={styles.input}>
                  <option value="cash">Cash</option>
                  <option value="card">Credit/Debit Card</option>
                  <option value="transfer">Bank Transfer</option>
                  <option value="credit">🏢 B2B Credit Account</option>
                </select>
                <input
                  type="number"
                  placeholder="Tax %"
                  value={taxRate}
                  onChange={e => setTaxRate(e.target.value)}
                  style={styles.input}
                />
              </div>

              <div style={styles.totalsRow}>
                <span>Subtotal:</span>
                <strong>{formatPrice(subtotal)}</strong>
              </div>
              <div style={styles.totalsRow}>
                <span>Tax ({taxRate}%):</span>
                <strong>{formatPrice(tax)}</strong>
              </div>
              <div style={{ ...styles.totalsRow, fontSize: '1.2rem', color: '#16a34a', borderTop: '2px solid #e2e8f0', paddingTop: '8px' }}>
                <span>Grand Total:</span>
                <strong>{formatPrice(grandTotal)}</strong>
              </div>

              <button
                onClick={handleCheckout}
                disabled={cart.length === 0}
                style={{
                  ...styles.checkoutBtn,
                  backgroundColor: cart.length === 0 ? '#94a3b8' : '#16a34a',
                  cursor: cart.length === 0 ? 'not-allowed' : 'pointer'
                }}
              >
                Complete Sale
              </button>
            </div>

            {error && <div style={styles.errorBanner}>{error}</div>}
            {successInvoice && (
              <div style={styles.successBanner}>
                <div>
                  ✓ Order Processed! Invoice: <strong>{successInvoice.invoiceNumber}</strong>
                </div>
                <div style={{ display: 'flex', gap: '6px', marginTop: '8px', flexWrap: 'wrap' }}>
                  <button
                    onClick={() => generateInvoicePDF(successInvoice, activeCurrency.symbol, organization)}
                    style={styles.downloadReceiptBtn}
                  >
                    📄 PDF Invoice
                  </button>
                  <button
                    onClick={() => printThermalReceipt(successInvoice, activeCurrency.symbol, organization)}
                    style={styles.printThermalBtn}
                  >
                    🖨️ Thermal Receipt
                  </button>
                  <button
                    onClick={() => generateDeliveryNotePDF(successInvoice, organization)}
                    style={styles.dnBtn}
                  >
                    📦 Delivery Note
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

const styles = {
  scannerBanner: {
    padding: '10px 16px',
    backgroundColor: '#0f172a',
    color: '#38bdf8',
    borderRadius: '8px',
    marginBottom: '16px',
    fontWeight: '600',
    fontSize: '0.85rem',
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    boxShadow: '0 2px 4px rgba(0,0,0,0.1)',
  },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: '12px',
    padding: '20px',
    border: '1px solid #e2e8f0',
    boxShadow: '0 1px 3px rgba(0, 0, 0, 0.05)'
  },
  cartCard: {
    backgroundColor: '#ffffff',
    borderRadius: '12px',
    padding: '24px',
    border: '1px solid #e2e8f0',
    boxShadow: '0 1px 3px rgba(0, 0, 0, 0.05)',
    position: 'sticky',
    top: '20px'
  },
  cardTitle: {
    margin: '0 0 16px 0',
    fontSize: '1.1rem',
    fontWeight: '700',
    color: '#0f172a'
  },
  searchInput: {
    width: '100%',
    padding: '12px 16px',
    borderRadius: '8px',
    border: '1px solid #cbd5e1',
    fontSize: '0.95rem',
    boxSizing: 'border-box',
    backgroundColor: '#f8fafc'
  },
  clearBtn: {
    padding: '10px 14px',
    backgroundColor: '#e2e8f0',
    color: '#475569',
    border: 'none',
    borderRadius: '8px',
    fontWeight: '600',
    cursor: 'pointer',
  },
  productGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))',
    gap: '16px'
  },
  productCard: {
    backgroundColor: '#ffffff',
    borderRadius: '10px',
    padding: '16px',
    border: '1px solid #e2e8f0',
    boxShadow: '0 1px 2px rgba(0, 0, 0, 0.05)',
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
    transition: 'transform 0.1s'
  },
  productSku: {
    fontFamily: 'monospace',
    fontSize: '0.75rem',
    color: '#64748b'
  },
  productName: {
    fontWeight: '700',
    color: '#0f172a',
    fontSize: '0.9rem'
  },
  productPrice: {
    fontSize: '1.1rem',
    fontWeight: '800',
    color: '#2563eb'
  },
  emptyCart: {
    padding: '30px 10px',
    textAlign: 'center',
    color: '#94a3b8',
    fontSize: '0.9rem'
  },
  cartItemsList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    maxHeight: '260px',
    overflowY: 'auto',
    marginBottom: '16px',
    paddingRight: '4px'
  },
  cartItem: {
    display: 'flex',
    justify: 'space-between',
    alignItems: 'center',
    padding: '10px',
    backgroundColor: '#f8fafc',
    borderRadius: '8px'
  },
  qtyBtn: {
    width: '24px',
    height: '24px',
    borderRadius: '4px',
    border: '1px solid #cbd5e1',
    backgroundColor: '#ffffff',
    cursor: 'pointer',
    fontWeight: 'bold'
  },
  summarySection: {
    display: 'flex',
    flexDirection: 'column',
    gap: '12px',
    borderTop: '1px solid #e2e8f0',
    paddingTop: '16px'
  },
  input: {
    padding: '10px 12px',
    borderRadius: '8px',
    border: '1px solid #cbd5e1',
    fontSize: '0.9rem',
    boxSizing: 'border-box',
    width: '100%',
    backgroundColor: '#f8fafc'
  },
  totalsRow: {
    display: 'flex',
    justify: 'space-between',
    fontSize: '0.95rem',
    color: '#334155'
  },
  checkoutBtn: {
    padding: '14px',
    color: '#ffffff',
    border: 'none',
    borderRadius: '8px',
    fontWeight: '700',
    fontSize: '1rem',
    marginTop: '8px'
  },
  pdfBtn: {
    padding: '4px 8px',
    backgroundColor: '#f1f5f9',
    color: '#2563eb',
    border: '1px solid #cbd5e1',
    borderRadius: '6px',
    fontWeight: '600',
    fontSize: '0.75rem',
    cursor: 'pointer'
  },
  thermalBtn: {
    padding: '4px 8px',
    backgroundColor: '#f1f5f9',
    color: '#0f172a',
    border: '1px solid #cbd5e1',
    borderRadius: '6px',
    fontWeight: '600',
    fontSize: '0.75rem',
    cursor: 'pointer'
  },
  dnBtn: {
    padding: '4px 8px',
    backgroundColor: '#f0fdf4',
    color: '#16a34a',
    border: '1px solid #bbf7d0',
    borderRadius: '6px',
    fontWeight: '600',
    fontSize: '0.75rem',
    cursor: 'pointer'
  },
  thermalSlipBtn: {
    padding: '4px 8px',
    backgroundColor: '#fff7ed',
    color: '#c2410c',
    border: '1px solid #fed7aa',
    borderRadius: '6px',
    fontWeight: '600',
    fontSize: '0.75rem',
    cursor: 'pointer'
  },
  downloadReceiptBtn: {
    padding: '6px 12px',
    backgroundColor: '#16a34a',
    color: '#fff',
    border: 'none',
    borderRadius: '6px',
    fontWeight: '600',
    fontSize: '0.8rem',
    cursor: 'pointer'
  },
  printThermalBtn: {
    padding: '6px 12px',
    backgroundColor: '#0f172a',
    color: '#fff',
    border: 'none',
    borderRadius: '6px',
    fontWeight: '600',
    fontSize: '0.8rem',
    cursor: 'pointer'
  },
  table: {
    width: '100%',
    borderCollapse: 'collapse',
    textAlign: 'left',
    fontSize: '0.85rem'
  },
  th: {
    padding: '10px 12px',
    backgroundColor: '#f8fafc',
    color: '#64748b',
    fontWeight: '600'
  },
  td: {
    padding: '10px 12px',
    borderBottom: '1px solid #f1f5f9',
    color: '#334155'
  },
  tr: {
    transition: 'background-color 0.15s'
  },
  paymentBadge: {
    backgroundColor: '#e0f2fe',
    color: '#0369a1',
    padding: '2px 6px',
    borderRadius: '4px',
    fontSize: '0.7rem',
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
