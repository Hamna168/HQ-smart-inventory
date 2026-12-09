import { useState, useEffect } from 'react';
import { api } from '../api';
import { useCurrency } from '../context/CurrencyContext';

export default function Accounting() {
  const { formatPrice } = useCurrency();
  const [activeTab, setActiveTab] = useState('payables');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Data states
  const [summary, setSummary] = useState(null);
  const [accounts, setAccounts] = useState([]);
  const [payables, setPayables] = useState([]);
  const [journals, setJournals] = useState([]);
  const [payments, setPayments] = useState([]);
  const [quarantinedStock, setQuarantinedStock] = useState([]);
  const [supplierReturns, setSupplierReturns] = useState([]);
  const [suppliers, setSuppliers] = useState([]);

  // Modals state
  const [showPayModal, setShowPayModal] = useState(false);
  const [selectedSupplier, setSelectedSupplier] = useState(null);
  const [payAmount, setPayAmount] = useState('');
  const [payAccountId, setPayAccountId] = useState('');
  const [payMethod, setPayMethod] = useState('BANK_TRANSFER');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');

  const [showReturnModal, setShowReturnModal] = useState(false);
  const [returnItem, setReturnItem] = useState(null);
  const [returnQty, setReturnQty] = useState('');
  const [returnSupplierId, setReturnSupplierId] = useState('');
  const [returnReason, setReturnReason] = useState('DAMAGED_IN_TRANSIT');
  const [returnNotes, setReturnNotes] = useState('');

  const [showAddAccountModal, setShowAddAccountModal] = useState(false);
  const [newAccountCode, setNewAccountCode] = useState('');
  const [newAccountName, setNewAccountName] = useState('');
  const [newAccountType, setNewAccountType] = useState('ASSET');
  const [newSubType, setNewSubType] = useState('BANK');
  const [newBankName, setNewBankName] = useState('');
  const [newAccountNumber, setNewAccountNumber] = useState('');
  const [newInitialBalance, setNewInitialBalance] = useState('0');

  useEffect(() => {
    loadAllData();
  }, []);

  async function loadAllData() {
    setLoading(true);
    try {
      const [sumRes, accRes, payRes, jrnRes, pmtRes, quarRes, retRes, supRes] = await Promise.all([
        api.get('/accounting/summary').catch((e) => {
          console.error('Accounting summary fetch failed:', e);
          return { data: null };
        }),
        api.get('/accounting/accounts').catch((e) => {
          console.error('Accounting accounts fetch failed:', e);
          return { data: [] };
        }),
        api.get('/accounting/supplier-payables').catch((e) => {
          console.error('Accounting supplier-payables fetch failed:', e);
          return { data: [] };
        }),
        api.get('/accounting/journal-entries?limit=50').catch((e) => {
          console.error('Accounting journal-entries fetch failed:', e);
          return { data: [] };
        }),
        api.get('/accounting/supplier-payments').catch((e) => {
          console.error('Accounting supplier-payments fetch failed:', e);
          return { data: [] };
        }),
        api.get('/purchase-orders/quarantine/all').catch(() => ({ data: [] })),
        api.get('/purchase-orders/supplier-returns/all').catch(() => ({ data: [] })),
        api.get('/suppliers').catch(() => ({ data: [] })),
      ]);

      setSummary(sumRes.data || null);
      setAccounts(Array.isArray(accRes.data) ? accRes.data : []);

      const payList = Array.isArray(payRes.data)
        ? payRes.data
        : (payRes.data?.suppliers || []);
      setPayables(payList);

      const journalList = Array.isArray(jrnRes.data)
        ? jrnRes.data
        : (jrnRes.data?.entries || jrnRes.data?.data || []);
      setJournals(journalList);

      const paymentList = Array.isArray(pmtRes.data)
        ? pmtRes.data
        : (pmtRes.data?.payments || pmtRes.data?.data || []);
      setPayments(paymentList);

      const quarList = Array.isArray(quarRes.data)
        ? quarRes.data
        : (quarRes.data?.items || quarRes.data?.data || []);
      setQuarantinedStock(quarList);

      const retList = Array.isArray(retRes.data)
        ? retRes.data
        : (retRes.data?.returns || retRes.data?.data || []);
      setSupplierReturns(retList);

      const supList = Array.isArray(supRes.data)
        ? supRes.data
        : (supRes.data?.suppliers || supRes.data?.data || []);
      setSuppliers(supList);

      setError('');
    } catch (err) {
      console.error('Accounting fetch error:', err);
      setError(err.response?.data?.message || err.message || 'Failed to load accounting data');
    } finally {
      setLoading(false);
    }
  }

  // Handle supplier disbursement
  async function handleDisbursePayment(e) {
    e.preventDefault();
    if (!selectedSupplier || !payAccountId || !payAmount || Number(payAmount) <= 0) {
      setError('Please choose a supplier, cash/bank account, and positive amount');
      return;
    }

    try {
      await api.post('/accounting/supplier-payments', {
        supplierId: selectedSupplier._id,
        accountId: payAccountId,
        paidFromAccountId: payAccountId,
        amount: Number(payAmount),
        paymentMethod: (payMethod || 'bank_transfer').toLowerCase(),
        referenceNumber: payRef,
        notes: payNotes,
      });

      const supplierName = selectedSupplier.companyName || selectedSupplier.name || 'Supplier';
      setSuccess(`Disbursement of ${formatPrice(Number(payAmount))} to ${supplierName} completed successfully.`);
      setShowPayModal(false);
      setSelectedSupplier(null);
      setPayAmount('');
      setPayRef('');
      setPayNotes('');
      await loadAllData();
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Payment disbursement failed');
    }
  }

  // Handle supplier return / debit note execution
  async function handleSupplierReturn(e) {
    e.preventDefault();
    if (!returnItem || !returnSupplierId || !returnQty || Number(returnQty) <= 0) {
      setError('Please select supplier and valid return quantity');
      return;
    }

    if (Number(returnQty) > returnItem.quarantinedQuantity) {
      setError(`Cannot return more than quarantined quantity (${returnItem.quarantinedQuantity})`);
      return;
    }

    try {
      const warehouseId = returnItem.warehouseId?._id || returnItem.warehouseId;
      const res = await api.post('/purchase-orders/supplier-returns', {
        warehouseId,
        supplierId: returnSupplierId,
        items: [{
          variantSku: returnItem.variantSku,
          productName: returnItem.productId?.name || returnItem.productName || returnItem.variantSku,
          quantity: Number(returnQty),
          unitCost: Number(returnItem.unitCost || returnItem.productId?.costPrice || 0),
          reason: returnReason,
        }],
        notes: returnNotes,
      });

      const debitNumber = res.data?.returnRecord?.debitNoteNumber || res.data?.debitNoteNumber || 'Claim';
      setSuccess(`Debit Note ${debitNumber} issued! Quarantined stock deducted and Supplier Balance credited.`);
      setShowReturnModal(false);
      setReturnItem(null);
      setReturnQty('');
      setReturnNotes('');
      await loadAllData();
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Supplier return execution failed');
    }
  }

  // Handle create custom ledger account
  async function handleCreateAccount(e) {
    e.preventDefault();
    try {
      await api.post('/accounting/accounts', {
        accountCode: newAccountCode,
        accountName: newAccountName,
        accountType: newAccountType,
        subType: newSubType,
        bankDetails: {
          bankName: newBankName,
          accountNumber: newAccountNumber,
        },
        initialBalance: Number(newInitialBalance || 0),
      });

      setSuccess(`Account ${newAccountCode} - ${newAccountName} created successfully.`);
      setShowAddAccountModal(false);
      setNewAccountCode('');
      setNewAccountName('');
      setNewBankName('');
      setNewAccountNumber('');
      setNewInitialBalance('0');
      await loadAllData();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to create account');
    }
  }

  const cashBankAccounts = accounts.filter(a => a.subType === 'CASH' || a.subType === 'BANK');

  if (loading) {
    return <div style={{ padding: '2rem', textAlign: 'center', color: '#64748b' }}>Loading Financial Ledgers...</div>;
  }

  return (
    <div className="page-container" style={{ padding: '1.5rem', maxWidth: '1400px', margin: '0 auto' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
        <div>
          <h1 style={{ fontSize: '1.75rem', fontWeight: '700', color: '#0f172a', margin: 0 }}>
            Financial Accounting & General Ledger
          </h1>
          <p style={{ color: '#64748b', fontSize: '0.875rem', marginTop: '0.25rem' }}>
            Double-Entry Journal, Supplier Accounts Payable, Cash/Bank Books & Quarantined Return Claims
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.75rem' }}>
          <button
            onClick={() => setShowAddAccountModal(true)}
            style={{
              padding: '0.625rem 1rem',
              backgroundColor: '#fff',
              border: '1px solid #cbd5e1',
              borderRadius: '0.375rem',
              color: '#334155',
              fontWeight: '600',
              cursor: 'pointer',
            }}
          >
            + Add Bank/Cash Ledger
          </button>
          <button
            onClick={loadAllData}
            style={{
              padding: '0.625rem 1rem',
              backgroundColor: '#3b82f6',
              border: 'none',
              borderRadius: '0.375rem',
              color: '#fff',
              fontWeight: '600',
              cursor: 'pointer',
            }}
          >
            Refresh Ledgers
          </button>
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

      {/* KPI Financial Overview Cards */}
      {summary && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
          <div style={kpiCardStyle('#eff6ff', '#1e40af')}>
            <span style={{ fontSize: '0.75rem', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Liquid Cash & Bank</span>
            <div style={{ fontSize: '1.4rem', fontWeight: '800', marginTop: '0.25rem' }}>
              {formatPrice(summary?.balances?.cashAndBank ?? summary?.totalLiquid ?? (Number(summary?.cashBalance || 0) + Number(summary?.bankBalance || 0)))}
            </div>
            <span style={{ fontSize: '0.75rem', color: '#64748b' }}>Meezan, HBL & Cash on Hand</span>
          </div>

          <div style={kpiCardStyle('#f0fdf4', '#15803d')}>
            <span style={{ fontSize: '0.75rem', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Accounts Receivable (A/R)</span>
            <div style={{ fontSize: '1.4rem', fontWeight: '800', marginTop: '0.25rem' }}>
              {formatPrice(summary?.balances?.accountsReceivable ?? summary?.receivables ?? 0)}
            </div>
            <span style={{ fontSize: '0.75rem', color: '#64748b' }}>B2B Customer Credit Balance</span>
          </div>

          <div style={kpiCardStyle('#fef2f2', '#b91c1c')}>
            <span style={{ fontSize: '0.75rem', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Accounts Payable (A/P)</span>
            <div style={{ fontSize: '1.4rem', fontWeight: '800', marginTop: '0.25rem' }}>
              {formatPrice(summary?.balances?.accountsPayable ?? summary?.payables ?? 0)}
            </div>
            <span style={{ fontSize: '0.75rem', color: '#64748b' }}>Supplier Bills Due (PKR)</span>
          </div>

          <div style={kpiCardStyle('#faf5ff', '#6b21a8')}>
            <span style={{ fontSize: '0.75rem', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Inventory Asset Value</span>
            <div style={{ fontSize: '1.4rem', fontWeight: '800', marginTop: '0.25rem' }}>
              {formatPrice(summary?.balances?.inventoryAsset ?? summary?.inventoryValue ?? 0)}
            </div>
            <span style={{ fontSize: '0.75rem', color: '#64748b' }}>Good Sellable Stock on Hand</span>
          </div>

          <div style={kpiCardStyle('#fffbeb', '#b45309')}>
            <span style={{ fontSize: '0.75rem', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Quarantined Damaged Stock</span>
            <div style={{ fontSize: '1.4rem', fontWeight: '800', marginTop: '0.25rem' }}>
              {formatPrice(summary?.balances?.quarantinedAsset ?? summary?.quarantinedValue ?? 0)}
            </div>
            <span style={{ fontSize: '0.75rem', color: '#64748b' }}>Pending Return & Debit Claim</span>
          </div>

          <div style={kpiCardStyle('#f8fafc', '#0f172a')}>
            <span style={{ fontSize: '0.75rem', fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Net Working Capital</span>
            <div style={{
              fontSize: '1.4rem',
              fontWeight: '800',
              marginTop: '0.25rem',
              color: ((summary?.balances?.workingCapital ?? summary?.netLiquidPosition ?? 0) >= 0) ? '#15803d' : '#b91c1c',
            }}>
              {formatPrice(summary?.balances?.workingCapital ?? summary?.netLiquidPosition ?? 0)}
            </div>
            <span style={{ fontSize: '0.75rem', color: '#64748b' }}>(Cash + A/R) - A/P</span>
          </div>
        </div>
      )}

      {/* Tabs Navigation */}
      <div style={{ display: 'flex', borderBottom: '2px solid #e2e8f0', marginBottom: '1.25rem', gap: '0.5rem' }}>
        <button
          onClick={() => setActiveTab('payables')}
          style={tabButtonStyle(activeTab === 'payables')}
        >
          Supplier Payables ({payables.length})
        </button>
        <button
          onClick={() => setActiveTab('quarantine')}
          style={tabButtonStyle(activeTab === 'quarantine')}
        >
          Quarantined Damaged & Returns ({quarantinedStock.length})
        </button>
        <button
          onClick={() => setActiveTab('cash-bank')}
          style={tabButtonStyle(activeTab === 'cash-bank')}
        >
          Bank & Cash Ledgers ({cashBankAccounts.length})
        </button>
        <button
          onClick={() => setActiveTab('journal')}
          style={tabButtonStyle(activeTab === 'journal')}
        >
          Double-Entry Journal ({journals.length})
        </button>
        <button
          onClick={() => setActiveTab('payments')}
          style={tabButtonStyle(activeTab === 'payments')}
        >
          Supplier Payment Vouchers ({payments.length})
        </button>
      </div>

      {/* TAB 1: SUPPLIER PAYABLES */}
      {activeTab === 'payables' && (
        <div style={{ backgroundColor: '#fff', borderRadius: '0.5rem', boxShadow: '0 1px 3px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0', overflow: 'hidden' }}>
          <div style={{ padding: '1rem 1.25rem', borderBottom: '1px solid #e2e8f0', backgroundColor: '#f8fafc', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <h2 style={{ fontSize: '1.125rem', fontWeight: '600', margin: 0, color: '#1e293b' }}>Supplier Accounts Payable Sub-Ledger</h2>
              <span style={{ fontSize: '0.8rem', color: '#64748b' }}>Tracks manufacturer billings from China / local mills, disbursements, vendor credits, and current debt</span>
            </div>
          </div>

          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.875rem' }}>
            <thead>
              <tr style={{ backgroundColor: '#f1f5f9', color: '#475569', borderBottom: '1px solid #e2e8f0' }}>
                <th style={{ padding: '0.75rem 1rem' }}>Supplier Name</th>
                <th style={{ padding: '0.75rem 1rem' }}>Origin & Contact</th>
                <th style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>Total Billed</th>
                <th style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>Total Disbursed</th>
                <th style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>Vendor Credits Claimed</th>
                <th style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>Outstanding Payable</th>
                <th style={{ padding: '0.75rem 1rem', textAlign: 'center' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {payables.length === 0 ? (
                <tr>
                  <td colSpan="7" style={{ padding: '2rem', textAlign: 'center', color: '#94a3b8' }}>
                    No supplier balances found. Intake GRNs from Procurement to post supplier bills.
                  </td>
                </tr>
              ) : (
                payables.map((s) => (
                  <tr key={s._id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '0.875rem 1rem', fontWeight: '600', color: '#0f172a' }}>
                      {s.companyName || s.name}
                      <div style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 'normal' }}>{s.code || 'SUP-AUTO'}</div>
                    </td>
                    <td style={{ padding: '0.875rem 1rem', color: '#475569' }}>
                      {s.country || s.address || 'China'} • {s.phone || s.email || 'N/A'}
                    </td>
                    <td style={{ padding: '0.875rem 1rem', textAlign: 'right', color: '#334155' }}>
                      {formatPrice(s.totalBilled || 0)}
                    </td>
                    <td style={{ padding: '0.875rem 1rem', textAlign: 'right', color: '#16a34a' }}>
                      {formatPrice(s.totalPaid || 0)}
                    </td>
                    <td style={{ padding: '0.875rem 1rem', textAlign: 'right', color: '#b45309' }}>
                      {formatPrice(s.totalCreditClaimed || 0)}
                    </td>
                    <td style={{ padding: '0.875rem 1rem', textAlign: 'right', fontWeight: '700', color: (s.payableBalance || 0) > 0 ? '#dc2626' : '#16a34a' }}>
                      {formatPrice(s.payableBalance || 0)}
                    </td>
                    <td style={{ padding: '0.875rem 1rem', textAlign: 'center' }}>
                      <button
                        onClick={() => {
                          setSelectedSupplier(s);
                          setPayAmount(String(s.payableBalance > 0 ? s.payableBalance : ''));
                          setShowPayModal(true);
                        }}
                        style={{
                          padding: '0.375rem 0.75rem',
                          backgroundColor: '#2563eb',
                          color: '#fff',
                          border: 'none',
                          borderRadius: '0.25rem',
                          fontWeight: '600',
                          fontSize: '0.8rem',
                          cursor: 'pointer',
                        }}
                      >
                        Disburse Payment
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* TAB 2: QUARANTINE & SUPPLIER RETURNS */}
      {activeTab === 'quarantine' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
          {/* Quarantined items on hand */}
          <div style={{ backgroundColor: '#fff', borderRadius: '0.5rem', boxShadow: '0 1px 3px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0', overflow: 'hidden' }}>
            <div style={{ padding: '1rem 1.25rem', borderBottom: '1px solid #e2e8f0', backgroundColor: '#fffbeb', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <h2 style={{ fontSize: '1.125rem', fontWeight: '600', margin: 0, color: '#92400e' }}>
                  Quarantined Damaged Stock (Held in Warehouse Quarantine Zone)
                </h2>
                <span style={{ fontSize: '0.8rem', color: '#b45309' }}>
                  Goods marked damaged on GRN receipt. Not sellable. Executing a return claims credit against supplier payable balance.
                </span>
              </div>
            </div>

            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.875rem' }}>
              <thead>
                <tr style={{ backgroundColor: '#fef3c7', color: '#78350f', borderBottom: '1px solid #fde68a' }}>
                  <th style={{ padding: '0.75rem 1rem' }}>Warehouse</th>
                  <th style={{ padding: '0.75rem 1rem' }}>Variant SKU / Product</th>
                  <th style={{ padding: '0.75rem 1rem', textAlign: 'center' }}>Quarantined Units</th>
                  <th style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>Est. Unit Cost</th>
                  <th style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>Claim Value</th>
                  <th style={{ padding: '0.75rem 1rem', textAlign: 'center' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {quarantinedStock.length === 0 ? (
                  <tr>
                    <td colSpan="6" style={{ padding: '2rem', textAlign: 'center', color: '#94a3b8' }}>
                      No damaged or quarantined items on hand. All stock in warehouses is 100% sound.
                    </td>
                  </tr>
                ) : (
                  quarantinedStock.map((q, idx) => (
                    <tr key={idx} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '0.875rem 1rem', fontWeight: '600', color: '#1e293b' }}>
                        {q.warehouseId?.name || q.warehouseName || 'Warehouse'}
                        <div style={{ fontSize: '0.75rem', color: '#64748b', fontWeight: 'normal' }}>{q.warehouseId?.warehouseCode || q.warehouseCode}</div>
                      </td>
                      <td style={{ padding: '0.875rem 1rem' }}>
                        <strong style={{ color: '#0f172a' }}>{q.variantSku}</strong>
                        <div style={{ fontSize: '0.75rem', color: '#64748b' }}>{q.productId?.name || q.productName || q.variantSku}</div>
                      </td>
                      <td style={{ padding: '0.875rem 1rem', textAlign: 'center', fontWeight: '700', color: '#b45309' }}>
                        {q.quarantinedQuantity} Pcs
                      </td>
                      <td style={{ padding: '0.875rem 1rem', textAlign: 'right', color: '#475569' }}>
                        {formatPrice(q.unitCost || q.productId?.costPrice || 0)}
                      </td>
                      <td style={{ padding: '0.875rem 1rem', textAlign: 'right', fontWeight: '700', color: '#b91c1c' }}>
                        {formatPrice((q.unitCost || q.productId?.costPrice || 0) * q.quarantinedQuantity)}
                      </td>
                      <td style={{ padding: '0.875rem 1rem', textAlign: 'center' }}>
                        <button
                          onClick={() => {
                            setReturnItem(q);
                            setReturnQty(String(q.quarantinedQuantity));
                            setShowReturnModal(true);
                          }}
                          style={{
                            padding: '0.375rem 0.75rem',
                            backgroundColor: '#d97706',
                            color: '#fff',
                            border: 'none',
                            borderRadius: '0.25rem',
                            fontWeight: '600',
                            fontSize: '0.8rem',
                            cursor: 'pointer',
                          }}
                        >
                          Return & Claim Credit
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Completed Supplier Return Claims History */}
          <div style={{ backgroundColor: '#fff', borderRadius: '0.5rem', boxShadow: '0 1px 3px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0', overflow: 'hidden' }}>
            <div style={{ padding: '1rem 1.25rem', borderBottom: '1px solid #e2e8f0', backgroundColor: '#f8fafc' }}>
              <h2 style={{ fontSize: '1.125rem', fontWeight: '600', margin: 0, color: '#1e293b' }}>
                Completed Supplier Return Claims & Debit Notes
              </h2>
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.875rem' }}>
              <thead>
                <tr style={{ backgroundColor: '#f1f5f9', color: '#475569', borderBottom: '1px solid #e2e8f0' }}>
                  <th style={{ padding: '0.75rem 1rem' }}>Debit Note #</th>
                  <th style={{ padding: '0.75rem 1rem' }}>Date</th>
                  <th style={{ padding: '0.75rem 1rem' }}>Supplier</th>
                  <th style={{ padding: '0.75rem 1rem' }}>Item & SKU</th>
                  <th style={{ padding: '0.75rem 1rem', textAlign: 'center' }}>Returned Qty</th>
                  <th style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>Credit Claim (PKR)</th>
                  <th style={{ padding: '0.75rem 1rem' }}>Reason</th>
                </tr>
              </thead>
              <tbody>
                {supplierReturns.length === 0 ? (
                  <tr>
                    <td colSpan="7" style={{ padding: '1.5rem', textAlign: 'center', color: '#94a3b8' }}>
                      No supplier return records yet.
                    </td>
                  </tr>
                ) : (
                  supplierReturns.map((r) => (
                    <tr key={r._id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '0.875rem 1rem', fontWeight: '700', color: '#0f172a' }}>{r.debitNoteNumber || r.returnNumber}</td>
                      <td style={{ padding: '0.875rem 1rem', color: '#64748b' }}>{new Date(r.createdAt).toLocaleDateString()}</td>
                      <td style={{ padding: '0.875rem 1rem', fontWeight: '600', color: '#334155' }}>
                        {r.supplierName || r.supplierId?.companyName || r.supplierId?.name || 'Supplier'}
                      </td>
                      <td style={{ padding: '0.875rem 1rem' }}>
                        <div>{r.items?.[0]?.variantSku || r.variantSku || 'N/A'}</div>
                        <div style={{ fontSize: '0.75rem', color: '#64748b' }}>{r.items?.[0]?.productName || r.productName || ''}</div>
                      </td>
                      <td style={{ padding: '0.875rem 1rem', textAlign: 'center', fontWeight: '700' }}>
                        {r.items?.reduce((sum, it) => sum + (it.quantity || 0), 0) || r.returnedQuantity || 0} Pcs
                      </td>
                      <td style={{ padding: '0.875rem 1rem', textAlign: 'right', fontWeight: '700', color: '#16a34a' }}>
                        {formatPrice(r.totalAmount || r.creditClaimAmount || 0)}
                      </td>
                      <td style={{ padding: '0.875rem 1rem', color: '#64748b', fontSize: '0.8rem' }}>{r.items?.[0]?.reason || r.reason || 'Damaged / Defect'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: CASH & BANK LEDGERS */}
      {activeTab === 'cash-bank' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '1rem' }}>
          {cashBankAccounts.map((acc) => (
            <div key={acc._id} style={{ backgroundColor: '#fff', borderRadius: '0.5rem', border: '1px solid #e2e8f0', padding: '1.25rem', boxShadow: '0 1px 3px rgba(0,0,0,0.05)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div>
                  <span style={{ fontSize: '0.75rem', fontWeight: '700', color: '#3b82f6', letterSpacing: '0.05em' }}>
                    {acc.accountCode} • {acc.subType}
                  </span>
                  <h3 style={{ fontSize: '1.25rem', fontWeight: '700', color: '#0f172a', margin: '0.25rem 0 0 0' }}>
                    {acc.accountName}
                  </h3>
                </div>
                <span style={{ padding: '0.25rem 0.5rem', backgroundColor: '#f0fdf4', color: '#16a34a', borderRadius: '0.25rem', fontSize: '0.75rem', fontWeight: '600' }}>
                  ACTIVE
                </span>
              </div>

              {acc.bankDetails && acc.bankDetails.accountNumber && (
                <div style={{ marginTop: '0.75rem', fontSize: '0.8rem', color: '#64748b' }}>
                  Bank: <strong>{acc.bankDetails.bankName || 'Corporate Bank'}</strong>
                  <br />
                  A/C: <span style={{ fontFamily: 'monospace' }}>{acc.bankDetails.accountNumber}</span>
                </div>
              )}

              <div style={{ marginTop: '1rem', paddingTop: '1rem', borderTop: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                <span style={{ fontSize: '0.875rem', color: '#64748b' }}>Available Balance:</span>
                <span style={{ fontSize: '1.35rem', fontWeight: '800', color: acc.balance >= 0 ? '#15803d' : '#b91c1c' }}>
                  {formatPrice(acc.balance || 0)}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* TAB 4: GENERAL JOURNAL (DOUBLE-ENTRY) */}
      {activeTab === 'journal' && (
        <div style={{ backgroundColor: '#fff', borderRadius: '0.5rem', boxShadow: '0 1px 3px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0', overflow: 'hidden' }}>
          <div style={{ padding: '1rem 1.25rem', borderBottom: '1px solid #e2e8f0', backgroundColor: '#f8fafc', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <h2 style={{ fontSize: '1.125rem', fontWeight: '600', margin: 0, color: '#1e293b' }}>
                General Journal (Strict Double-Entry Ledger)
              </h2>
              <span style={{ fontSize: '0.8rem', color: '#64748b' }}>
                Every commercial transaction (Purchases, Returns, Sales, Customer Payments, Supplier Disbursements) is recorded in immutable, balanced pairs.
              </span>
            </div>
            <span style={{ padding: '0.35rem 0.75rem', backgroundColor: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0', borderRadius: '9999px', fontSize: '0.75rem', fontWeight: '700' }}>
              ✓ Strict Debit = Credit Enforced
            </span>
          </div>

          <div style={{ overflowX: 'auto' }}>
            {journals.length === 0 ? (
              <div style={{ padding: '2rem', textAlign: 'center', color: '#94a3b8' }}>
                No journal entries posted yet. Perform intake or sales orders to generate ledger records.
              </div>
            ) : (
              journals.map((j) => (
                <div key={j._id} style={{ borderBottom: '1px solid #e2e8f0', padding: '1rem 1.25rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                    <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                      <span style={{ fontWeight: '700', color: '#0f172a', fontFamily: 'monospace' }}>{j.entryNumber}</span>
                      <span style={{ padding: '0.15rem 0.5rem', backgroundColor: '#f1f5f9', color: '#475569', borderRadius: '0.25rem', fontSize: '0.75rem', fontWeight: '600' }}>
                        {j.referenceType} ({j.referenceNumber})
                      </span>
                      <span style={{ color: '#64748b', fontSize: '0.8rem' }}>
                        {new Date(j.entryDate).toLocaleString()}
                      </span>
                    </div>
                    <span style={{ fontSize: '0.875rem', color: '#334155', fontStyle: 'italic' }}>
                      {j.description}
                    </span>
                  </div>

                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                    <thead>
                      <tr style={{ color: '#64748b', borderBottom: '1px dashed #cbd5e1' }}>
                        <th style={{ padding: '0.35rem 0.5rem', textAlign: 'left', width: '15%' }}>Account Code</th>
                        <th style={{ padding: '0.35rem 0.5rem', textAlign: 'left', width: '35%' }}>Account Title</th>
                        <th style={{ padding: '0.35rem 0.5rem', textAlign: 'right', width: '25%' }}>Debit</th>
                        <th style={{ padding: '0.35rem 0.5rem', textAlign: 'right', width: '25%' }}>Credit</th>
                      </tr>
                    </thead>
                    <tbody>
                      {j.lines.map((ln, lIdx) => (
                        <tr key={lIdx} style={{ borderBottom: '1px solid #f8fafc' }}>
                          <td style={{ padding: '0.35rem 0.5rem', fontFamily: 'monospace', fontWeight: '600', color: '#3b82f6' }}>{ln.accountCode}</td>
                          <td style={{ padding: '0.35rem 0.5rem', color: '#1e293b' }}>
                            {ln.accountName} {ln.memo ? <span style={{ color: '#94a3b8' }}>({ln.memo})</span> : ''}
                          </td>
                          <td style={{ padding: '0.35rem 0.5rem', textAlign: 'right', fontWeight: ln.debit > 0 ? '700' : 'normal', color: ln.debit > 0 ? '#0f172a' : '#94a3b8' }}>
                            {ln.debit > 0 ? formatPrice(ln.debit) : '-'}
                          </td>
                          <td style={{ padding: '0.35rem 0.5rem', textAlign: 'right', fontWeight: ln.credit > 0 ? '700' : 'normal', color: ln.credit > 0 ? '#0f172a' : '#94a3b8' }}>
                            {ln.credit > 0 ? formatPrice(ln.credit) : '-'}
                          </td>
                        </tr>
                      ))}
                      <tr style={{ fontWeight: '700', borderTop: '1px solid #cbd5e1', backgroundColor: '#f8fafc' }}>
                        <td colSpan="2" style={{ padding: '0.35rem 0.5rem', textAlign: 'right' }}>Total:</td>
                        <td style={{ padding: '0.35rem 0.5rem', textAlign: 'right', color: '#15803d' }}>{formatPrice(j.totalDebit)}</td>
                        <td style={{ padding: '0.35rem 0.5rem', textAlign: 'right', color: '#15803d' }}>{formatPrice(j.totalCredit)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 5: SUPPLIER PAYMENTS */}
      {activeTab === 'payments' && (
        <div style={{ backgroundColor: '#fff', borderRadius: '0.5rem', boxShadow: '0 1px 3px rgba(0,0,0,0.05)', border: '1px solid #e2e8f0', overflow: 'hidden' }}>
          <div style={{ padding: '1rem 1.25rem', borderBottom: '1px solid #e2e8f0', backgroundColor: '#f8fafc' }}>
            <h2 style={{ fontSize: '1.125rem', fontWeight: '600', margin: 0, color: '#1e293b' }}>
              Supplier Disbursement Vouchers
            </h2>
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.875rem' }}>
            <thead>
              <tr style={{ backgroundColor: '#f1f5f9', color: '#475569', borderBottom: '1px solid #e2e8f0' }}>
                <th style={{ padding: '0.75rem 1rem' }}>Voucher #</th>
                <th style={{ padding: '0.75rem 1rem' }}>Payment Date</th>
                <th style={{ padding: '0.75rem 1rem' }}>Supplier</th>
                <th style={{ padding: '0.75rem 1rem' }}>Paid From Account</th>
                <th style={{ padding: '0.75rem 1rem' }}>Method & Ref</th>
                <th style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>Amount Paid</th>
              </tr>
            </thead>
            <tbody>
              {payments.length === 0 ? (
                <tr>
                  <td colSpan="6" style={{ padding: '2rem', textAlign: 'center', color: '#94a3b8' }}>
                    No payment disbursements recorded yet.
                  </td>
                </tr>
              ) : (
                payments.map((p) => (
                  <tr key={p._id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                    <td style={{ padding: '0.875rem 1rem', fontWeight: '700', color: '#0f172a' }}>{p.paymentNumber}</td>
                    <td style={{ padding: '0.875rem 1rem', color: '#64748b' }}>{new Date(p.paymentDate || p.createdAt).toLocaleDateString()}</td>
                    <td style={{ padding: '0.875rem 1rem', fontWeight: '600', color: '#334155' }}>
                      {p.supplierName || p.supplierId?.companyName || p.supplierId?.name || 'Supplier'}
                    </td>
                    <td style={{ padding: '0.875rem 1rem', color: '#475569' }}>
                      {p.accountName || p.accountId?.accountName || p.paidFromAccountName || 'Bank/Cash'}
                    </td>
                    <td style={{ padding: '0.875rem 1rem' }}>
                      <span style={{ padding: '0.15rem 0.4rem', backgroundColor: '#eff6ff', color: '#2563eb', borderRadius: '0.25rem', fontSize: '0.75rem', fontWeight: '600' }}>
                        {p.paymentMethod}
                      </span>
                      {p.referenceNumber && <span style={{ marginLeft: '0.5rem', color: '#64748b', fontSize: '0.8rem' }}>#{p.referenceNumber}</span>}
                    </td>
                    <td style={{ padding: '0.875rem 1rem', textAlign: 'right', fontWeight: '700', color: '#16a34a' }}>
                      {formatPrice(p.amount)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* MODAL: DISBURSE SUPPLIER PAYMENT */}
      {showPayModal && selectedSupplier && (
        <div style={modalBackdropStyle}>
          <div style={modalBoxStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', borderBottom: '1px solid #e2e8f0', paddingBottom: '0.75rem' }}>
              <h3 style={{ margin: 0, fontSize: '1.25rem', color: '#0f172a' }}>
                Disburse Payment to Supplier
              </h3>
              <button onClick={() => setShowPayModal(false)} style={{ background: 'none', border: 'none', fontSize: '1.25rem', cursor: 'pointer', color: '#64748b' }}>✕</button>
            </div>

            <form onSubmit={handleDisbursePayment} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div style={{ backgroundColor: '#f8fafc', padding: '0.75rem', borderRadius: '0.375rem', border: '1px solid #e2e8f0' }}>
                <div style={{ fontSize: '0.875rem', color: '#64748b' }}>Beneficiary Supplier:</div>
                <div style={{ fontSize: '1.1rem', fontWeight: '700', color: '#0f172a' }}>{selectedSupplier.companyName || selectedSupplier.name}</div>
                <div style={{ fontSize: '0.85rem', color: '#dc2626', marginTop: '0.25rem' }}>
                  Outstanding Balance: <strong>{formatPrice(selectedSupplier.payableBalance || 0)}</strong>
                </div>
              </div>

              <div>
                <label style={labelStyle}>Disburse From Account *</label>
                <select
                  value={payAccountId}
                  onChange={(e) => setPayAccountId(e.target.value)}
                  required
                  style={inputStyle}
                >
                  <option value="">-- Select Cash or Bank Account --</option>
                  {cashBankAccounts.map((a) => (
                    <option key={a._id} value={a._id}>
                      {a.accountCode} - {a.accountName} (Balance: {formatPrice(a.balance)})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label style={labelStyle}>Payment Amount ({selectedSupplier.currency || 'PKR'}) *</label>
                <input
                  type="number"
                  step="any"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  placeholder="0.00"
                  required
                  style={inputStyle}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div>
                  <label style={labelStyle}>Payment Method</label>
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value)}
                    style={inputStyle}
                  >
                    <option value="BANK_TRANSFER">Bank Transfer (IBFT)</option>
                    <option value="CASH">Cash on Delivery</option>
                    <option value="CHEQUE">Cheque</option>
                    <option value="ONLINE">Online Portal</option>
                  </select>
                </div>
                <div>
                  <label style={labelStyle}>Cheque / Reference #</label>
                  <input
                    type="text"
                    value={payRef}
                    onChange={(e) => setPayRef(e.target.value)}
                    placeholder="e.g. CHQ-99120"
                    style={inputStyle}
                  />
                </div>
              </div>

              <div>
                <label style={labelStyle}>Notes / Memo</label>
                <textarea
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  rows="2"
                  placeholder="Payment remarks..."
                  style={inputStyle}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '0.5rem' }}>
                <button
                  type="button"
                  onClick={() => setShowPayModal(false)}
                  style={{ padding: '0.625rem 1rem', background: '#f1f5f9', border: '1px solid #cbd5e1', borderRadius: '0.375rem', cursor: 'pointer' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  style={{ padding: '0.625rem 1.25rem', background: '#16a34a', color: '#fff', border: 'none', borderRadius: '0.375rem', fontWeight: '600', cursor: 'pointer' }}
                >
                  Confirm Disbursement
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: SUPPLIER RETURN & CREDIT CLAIM */}
      {showReturnModal && returnItem && (
        <div style={modalBackdropStyle}>
          <div style={modalBoxStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', borderBottom: '1px solid #e2e8f0', paddingBottom: '0.75rem' }}>
              <h3 style={{ margin: 0, fontSize: '1.25rem', color: '#92400e' }}>
                Return Quarantined Stock & Claim Vendor Credit
              </h3>
              <button onClick={() => setShowReturnModal(false)} style={{ background: 'none', border: 'none', fontSize: '1.25rem', cursor: 'pointer', color: '#64748b' }}>✕</button>
            </div>

            <form onSubmit={handleSupplierReturn} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div style={{ backgroundColor: '#fffbeb', padding: '0.75rem', borderRadius: '0.375rem', border: '1px solid #fef3c7' }}>
                <div style={{ fontSize: '0.85rem', color: '#78350f' }}>Item to Return:</div>
                <div style={{ fontSize: '1.05rem', fontWeight: '700', color: '#0f172a' }}>
                  {returnItem.variantSku} - {returnItem.productId?.name || returnItem.productName || returnItem.variantSku}
                </div>
                <div style={{ fontSize: '0.85rem', color: '#b45309', marginTop: '0.25rem' }}>
                  Warehouse: <strong>{returnItem.warehouseId?.name || returnItem.warehouseName || 'Warehouse'}</strong> • Quarantined Available: <strong>{returnItem.quarantinedQuantity} Pcs</strong>
                </div>
              </div>

              <div>
                <label style={labelStyle}>Supplier to Debit *</label>
                <select
                  value={returnSupplierId}
                  onChange={(e) => setReturnSupplierId(e.target.value)}
                  required
                  style={inputStyle}
                >
                  <option value="">-- Select Supplier --</option>
                  {suppliers.map((s) => (
                    <option key={s._id} value={s._id}>
                      {s.companyName || s.name} (Payable Debt: {formatPrice(s.payableBalance || 0)})
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div>
                  <label style={labelStyle}>Return Qty (Max {returnItem.quarantinedQuantity}) *</label>
                  <input
                    type="number"
                    max={returnItem.quarantinedQuantity}
                    min="1"
                    value={returnQty}
                    onChange={(e) => setReturnQty(e.target.value)}
                    required
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label style={labelStyle}>Unit Cost Credit</label>
                  <input
                    type="text"
                    disabled
                    value={formatPrice(returnItem.unitCost || 0)}
                    style={{ ...inputStyle, backgroundColor: '#f1f5f9' }}
                  />
                </div>
              </div>

              <div>
                <label style={labelStyle}>Return Reason *</label>
                <select
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                  style={inputStyle}
                >
                  <option value="DAMAGED_IN_TRANSIT">Damaged In Transit</option>
                  <option value="DEFECTIVE_STITCHING">Defective Stitching / Fabric</option>
                  <option value="INCORRECT_SPECIFICATION">Incorrect Specification / Color</option>
                  <option value="EXPIRED_OR_SOILED">Stained or Soiled Material</option>
                </select>
              </div>

              <div>
                <label style={labelStyle}>Remarks / RMA Reference</label>
                <textarea
                  value={returnNotes}
                  onChange={(e) => setReturnNotes(e.target.value)}
                  rows="2"
                  placeholder="Details for debit note..."
                  style={inputStyle}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '0.5rem' }}>
                <button
                  type="button"
                  onClick={() => setShowReturnModal(false)}
                  style={{ padding: '0.625rem 1rem', background: '#f1f5f9', border: '1px solid #cbd5e1', borderRadius: '0.375rem', cursor: 'pointer' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  style={{ padding: '0.625rem 1.25rem', background: '#d97706', color: '#fff', border: 'none', borderRadius: '0.375rem', fontWeight: '600', cursor: 'pointer' }}
                >
                  Execute Return & Deduct Payable
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: ADD CUSTOM LEDGER ACCOUNT */}
      {showAddAccountModal && (
        <div style={modalBackdropStyle}>
          <div style={modalBoxStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', borderBottom: '1px solid #e2e8f0', paddingBottom: '0.75rem' }}>
              <h3 style={{ margin: 0, fontSize: '1.25rem', color: '#0f172a' }}>
                Add New Chart of Accounts Ledger
              </h3>
              <button onClick={() => setShowAddAccountModal(false)} style={{ background: 'none', border: 'none', fontSize: '1.25rem', cursor: 'pointer', color: '#64748b' }}>✕</button>
            </div>

            <form onSubmit={handleCreateAccount} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: '0.75rem' }}>
                <div>
                  <label style={labelStyle}>Account Code *</label>
                  <input
                    type="text"
                    placeholder="e.g. 1040"
                    value={newAccountCode}
                    onChange={(e) => setNewAccountCode(e.target.value)}
                    required
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label style={labelStyle}>Account Name *</label>
                  <input
                    type="text"
                    placeholder="e.g. Bank Alfalah Corporate"
                    value={newAccountName}
                    onChange={(e) => setNewAccountName(e.target.value)}
                    required
                    style={inputStyle}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                <div>
                  <label style={labelStyle}>Account Type</label>
                  <select
                    value={newAccountType}
                    onChange={(e) => setNewAccountType(e.target.value)}
                    style={inputStyle}
                  >
                    <option value="ASSET">Asset</option>
                    <option value="LIABILITY">Liability</option>
                    <option value="EQUITY">Equity</option>
                    <option value="EXPENSE">Expense</option>
                  </select>
                </div>
                <div>
                  <label style={labelStyle}>Sub-Type</label>
                  <select
                    value={newSubType}
                    onChange={(e) => setNewSubType(e.target.value)}
                    style={inputStyle}
                  >
                    <option value="BANK">Bank Account</option>
                    <option value="CASH">Cash on Hand</option>
                    <option value="ACCOUNTS_PAYABLE">Accounts Payable</option>
                    <option value="OPERATING_EXPENSE">Operating Expense</option>
                    <option value="OTHER">Other</option>
                  </select>
                </div>
              </div>

              {newSubType === 'BANK' && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                  <div>
                    <label style={labelStyle}>Bank Name</label>
                    <input
                      type="text"
                      placeholder="e.g. Bank Alfalah Ltd"
                      value={newBankName}
                      onChange={(e) => setNewBankName(e.target.value)}
                      style={inputStyle}
                    />
                  </div>
                  <div>
                    <label style={labelStyle}>Account / IBAN Number</label>
                    <input
                      type="text"
                      placeholder="e.g. PK36ALFH00..."
                      value={newAccountNumber}
                      onChange={(e) => setNewAccountNumber(e.target.value)}
                      style={inputStyle}
                    />
                  </div>
                </div>
              )}

              <div>
                <label style={labelStyle}>Initial Opening Balance (PKR)</label>
                <input
                  type="number"
                  step="any"
                  value={newInitialBalance}
                  onChange={(e) => setNewInitialBalance(e.target.value)}
                  style={inputStyle}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '0.5rem' }}>
                <button
                  type="button"
                  onClick={() => setShowAddAccountModal(false)}
                  style={{ padding: '0.625rem 1rem', background: '#f1f5f9', border: '1px solid #cbd5e1', borderRadius: '0.375rem', cursor: 'pointer' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  style={{ padding: '0.625rem 1.25rem', background: '#3b82f6', color: '#fff', border: 'none', borderRadius: '0.375rem', fontWeight: '600', cursor: 'pointer' }}
                >
                  Save Account
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

// Helpers styles
const kpiCardStyle = (bgColor, textColor) => ({
  backgroundColor: '#fff',
  border: '1px solid #e2e8f0',
  borderLeft: `4px solid ${textColor}`,
  borderRadius: '0.5rem',
  padding: '1.25rem',
  boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'space-between',
});

const tabButtonStyle = (isActive) => ({
  padding: '0.75rem 1.25rem',
  border: 'none',
  borderBottom: isActive ? '3px solid #2563eb' : '3px solid transparent',
  backgroundColor: 'transparent',
  color: isActive ? '#2563eb' : '#64748b',
  fontWeight: isActive ? '700' : '500',
  fontSize: '0.875rem',
  cursor: 'pointer',
  transition: 'all 0.15s ease',
});

const modalBackdropStyle = {
  position: 'fixed',
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
  backgroundColor: 'rgba(15, 23, 42, 0.65)',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  zIndex: 1000,
  padding: '1rem',
};

const modalBoxStyle = {
  backgroundColor: '#fff',
  borderRadius: '0.5rem',
  maxWidth: '560px',
  width: '100%',
  padding: '1.5rem',
  boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1), 0 10px 10px -5px rgba(0,0,0,0.04)',
};

const labelStyle = {
  display: 'block',
  fontSize: '0.8rem',
  fontWeight: '600',
  color: '#475569',
  marginBottom: '0.25rem',
};

const inputStyle = {
  width: '100%',
  padding: '0.5rem 0.75rem',
  border: '1px solid #cbd5e1',
  borderRadius: '0.375rem',
  fontSize: '0.875rem',
  boxSizing: 'border-box',
};
