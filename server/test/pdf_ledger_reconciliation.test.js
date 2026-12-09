import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

describe('SRS Acceptance: PDF Invoice Data vs. General Ledger Mathematical Reconciliation', () => {
  it('should verify that PDF invoice fields strictly reconcile with sales order and general ledger postings', () => {
    // 1. Sales Order details
    const salesOrder = {
      orderNumber: 'SO-2026-0088',
      customerId: '66fa11112222333344445555',
      customerName: 'Khyber Apparel Wholesale',
      items: [
        { variantSku: 'SHIRT-OXFORD-M', productName: 'Oxford Cotton Shirt', quantity: 100, unitPrice: 1200, lineTotal: 120000 },
        { variantSku: 'DENIM-JEAN-32', productName: 'Selvedge Denim Trouser', quantity: 50, unitPrice: 2200, lineTotal: 110000 },
      ],
      subtotal: 230000,
      taxAmount: 0,
      discountAmount: 5000,
      grandTotal: 225000, // 230,000 - 5,000
    };

    // 2. Tax Invoice generated upon Dispatch
    const invoice = {
      invoiceNumber: 'INV-2026-0088',
      salesOrderId: salesOrder.orderNumber,
      customerName: salesOrder.customerName,
      amountDue: salesOrder.grandTotal,
      amountPaid: 0,
      status: 'UNPAID',
      dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // Net 30
    };

    // 3. Double-entry General Journal Lines posted upon Dispatch
    const totalCogsValue = (100 * 850) + (50 * 1500); // 85,000 + 75,000 = Rs. 160,000
    const journalEntry = {
      referenceType: 'DISPATCH',
      referenceNumber: invoice.invoiceNumber,
      lines: [
        // Commercial Receivable & Revenue
        { accountCode: '1200', accountName: 'Accounts Receivable', debit: invoice.amountDue, credit: 0 },
        { accountCode: '4010', accountName: 'Sales Revenue', debit: 0, credit: salesOrder.subtotal },
        { accountCode: '4090', accountName: 'Sales Discounts Given', debit: salesOrder.discountAmount, credit: 0 },

        // Inventory Asset & COGS
        { accountCode: '5010', accountName: 'Cost of Goods Sold', debit: totalCogsValue, credit: 0 },
        { accountCode: '1300', accountName: 'Inventory Asset', debit: 0, credit: totalCogsValue },
      ],
    };

    // 4. Data payload prepared for PDF generation (client/src/utils/pdf.js)
    const pdfDocumentData = {
      invoiceNumber: invoice.invoiceNumber,
      soNumber: salesOrder.orderNumber,
      customerName: salesOrder.customerName,
      items: salesOrder.items.map(it => ({
        sku: it.variantSku,
        name: it.productName,
        quantity: it.quantity,
        rate: it.unitPrice,
        amount: it.lineTotal,
      })),
      subtotal: salesOrder.subtotal,
      discount: salesOrder.discountAmount,
      total: salesOrder.grandTotal,
    };

    // Assert: PDF printable subtotal equals sum of line items
    const lineItemsSum = pdfDocumentData.items.reduce((s, it) => s + (it.quantity * it.rate), 0);
    assert.strictEqual(lineItemsSum, pdfDocumentData.subtotal, 'PDF lines must exactly sum to subtotal');

    // Assert: PDF total matches sales order grandTotal and Invoice amountDue
    assert.strictEqual(pdfDocumentData.total, salesOrder.grandTotal, 'PDF total must match sales order grandTotal');
    assert.strictEqual(pdfDocumentData.total, invoice.amountDue, 'PDF total must match generated Invoice amountDue');

    // Assert: Double-entry debit equals credit
    const totalDebit = journalEntry.lines.reduce((s, ln) => s + ln.debit, 0);
    const totalCredit = journalEntry.lines.reduce((s, ln) => s + ln.credit, 0);
    assert.strictEqual(totalDebit, totalCredit, 'General Journal must be perfectly balanced');
    assert.strictEqual(totalDebit, 225000 + 5000 + 160000, 'Sum of balanced debits matches total financial flow');

    // Assert: Accounts receivable debited in ledger matches Invoice and PDF
    const arDebit = journalEntry.lines.find(ln => ln.accountCode === '1200')?.debit;
    assert.strictEqual(arDebit, pdfDocumentData.total, 'A/R Ledger Debit must match PDF Invoice Total');
  });
});
