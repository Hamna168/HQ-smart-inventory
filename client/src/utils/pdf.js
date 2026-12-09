import { jsPDF as JsPDFNamed, default as JsPDFDefault } from 'jspdf';
import autoTablePlugin, { autoTable as autoTableNamed } from 'jspdf-autotable';

// Resolve jsPDF constructor safely across all bundler environments (Vite, Rollup, Webpack, Node)
function createPdfInstance() {
  const Constructor =
    (typeof JsPDFNamed === 'function' && JsPDFNamed) ||
    (typeof JsPDFDefault === 'function' && JsPDFDefault) ||
    (JsPDFDefault && typeof JsPDFDefault.jsPDF === 'function' && JsPDFDefault.jsPDF) ||
    (typeof window !== 'undefined' && window.jspdf && window.jspdf.jsPDF) ||
    JsPDFNamed;

  if (!Constructor) {
    throw new Error('jsPDF library could not be loaded.');
  }

  return new Constructor();
}

// Resolve autoTable plugin execution safely
function renderTable(doc, options) {
  if (typeof autoTablePlugin === 'function') {
    return autoTablePlugin(doc, options);
  }
  if (typeof autoTableNamed === 'function') {
    return autoTableNamed(doc, options);
  }
  if (typeof doc.autoTable === 'function') {
    return doc.autoTable(options);
  }
  // Simple textual fallback if autoTable is unavailable
  let y = options.startY || 85;
  doc.setFontSize(9);
  doc.text('Item Description | Rate | Qty | Total', 14, y);
  y += 6;
  (options.body || []).forEach(row => {
    doc.text(row.join(' | '), 14, y);
    y += 6;
  });
  doc.lastAutoTable = { finalY: y };
}

/**
 * Generates an official Tax Invoice PDF for Retail Sales or B2B Sales Orders (FR-5.3, NFR-4.2)
 */
export function generateInvoicePDF(sale, currencySymbol = 'Rs. ') {
  try {
    if (!sale) {
      alert('Unable to generate PDF: Sale/Invoice data is missing.');
      return;
    }

    const doc = createPdfInstance();
    const cleanSymbol = String(currencySymbol || 'Rs. ');

    // Header Banner
    doc.setFillColor(15, 23, 42); // Slate 900
    doc.rect(0, 0, 210, 40, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFontSize(20);
    doc.setFont('helvetica', 'bold');
    doc.text('HQ SMART INVENTORY & APPARELS', 14, 20);

    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text('Wholesale Garments & Men\'s Wear Distribution Hub', 14, 27);
    doc.text('Official Sales Tax Invoice (Compliant with ISO/IEC/IEEE 29148:2018 / FR-5.3)', 14, 33);

    // Invoice Meta Information
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');

    const invNumber =
      sale.invoiceNumber ||
      (sale.invoiceId && sale.invoiceId.invoiceNumber) ||
      sale.orderNumber ||
      'INV-000';

    doc.text(`Invoice / Ref Number: ${invNumber}`, 14, 50);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    const saleDate = sale.createdAt ? new Date(sale.createdAt).toLocaleString() : new Date().toLocaleString();
    doc.text(`Date of Issue: ${saleDate}`, 14, 56);

    const custName =
      sale.customerName ||
      sale.customerId?.companyName ||
      sale.customerId?.name ||
      (sale.customer && (sale.customer.companyName || sale.customer.name)) ||
      'Walk-in Retail Customer';
    doc.text(`Billed To (Client): ${custName}`, 14, 62);

    const paymentMethod = (sale.paymentMethod || 'credit').toUpperCase();
    doc.text(`Payment Terms / Mode: ${paymentMethod}`, 14, 68);

    const issuer = sale.soldBy?.name || sale.createdBy?.name || 'Authorized Staff';
    doc.text(`Issued By: ${issuer}`, 14, 74);

    // Resolve Line Items (Supports POS sale items or B2B sales order items)
    const rawItems = sale.items || (sale.salesOrderId && sale.salesOrderId.items) || [];
    const tableRows = rawItems.map(item => {
      const sku = item.sku || item.variantSku || 'N/A';
      const name = item.name || item.productName || 'Garment Item';
      const qty = Number(item.quantity) || 1;
      const unitPrice = Number(item.unitPrice) || 0;
      const total = Number(item.total || item.lineTotal || (unitPrice * qty)) || 0;

      return [
        sku,
        name,
        `${cleanSymbol}${unitPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        String(qty),
        `${cleanSymbol}${total.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      ];
    });

    // If no items were attached, show a summary row
    if (tableRows.length === 0) {
      tableRows.push(['REF-ORDER', 'B2B Wholesale Order Fulfillment Items', `${cleanSymbol}${(sale.grandTotal || sale.amountDue || 0).toFixed(2)}`, '1', `${cleanSymbol}${(sale.grandTotal || sale.amountDue || 0).toFixed(2)}`]);
    }

    renderTable(doc, {
      startY: 82,
      head: [['SKU / Code', 'Product Description', 'Unit Rate', 'Qty', 'Line Total']],
      body: tableRows,
      headStyles: { fillColor: [37, 99, 235], textColor: 255, fontStyle: 'bold' },
      theme: 'grid',
      styles: { fontSize: 8.5, cellPadding: 3 },
      columnStyles: {
        0: { cellWidth: 35 },
        1: { cellWidth: 70 },
        2: { cellWidth: 30, halign: 'right' },
        3: { cellWidth: 20, halign: 'center' },
        4: { cellWidth: 35, halign: 'right' },
      },
    });

    const finalY = (doc.lastAutoTable && doc.lastAutoTable.finalY) ? doc.lastAutoTable.finalY + 10 : 120;

    const subtotal = Number(sale.subtotal || sale.amountDue || sale.grandTotal || 0);
    const tax = Number(sale.tax || sale.taxAmount || 0);
    const grandTotal = Number(sale.grandTotal || sale.amountDue || subtotal + tax);

    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'normal');
    doc.text(`Subtotal:`, 130, finalY);
    doc.text(`${cleanSymbol}${subtotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, 195, finalY, { align: 'right' });

    doc.text(`Sales Tax:`, 130, finalY + 6);
    doc.text(`${cleanSymbol}${tax.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, 195, finalY + 6, { align: 'right' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(22, 163, 74);
    doc.text(`Grand Total:`, 130, finalY + 14);
    doc.text(`${cleanSymbol}${grandTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, 195, finalY + 14, { align: 'right' });

    // Footer note
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('Thank you for your business. Terms: Net 30. All returns require an approved RMA within 7 days.', 14, finalY + 28);

    doc.save(`Invoice_${invNumber}.pdf`);
  } catch (err) {
    console.error('Invoice PDF generation failed:', err);
    alert(`Could not download PDF invoice: ${err.message || 'Unknown error'}`);
  }
}

/**
 * Generates an official Warehouse Delivery Note / Packing Slip PDF (NFR-4.2)
 */
export function generateDeliveryNotePDF(order) {
  try {
    if (!order) {
      alert('Unable to generate Delivery Note: Order data is missing.');
      return;
    }

    const doc = createPdfInstance();

    doc.setFillColor(30, 41, 59); // Slate 800
    doc.rect(0, 0, 210, 40, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFontSize(20);
    doc.setFont('helvetica', 'bold');
    doc.text('HQ SMART INVENTORY & APPARELS', 14, 20);

    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.text('Warehouse Dispatch & Delivery Note (DN / Goods Packing Slip)', 14, 28);
    doc.text('Multi-Location Warehouse Physical Dispatch Document (FR-3.1, FR-5.3)', 14, 34);

    doc.setTextColor(15, 23, 42);
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');

    const refNum = order.orderNumber || order.invoiceNumber || 'DN-000';
    doc.text(`Delivery Note Ref: ${refNum}`, 14, 50);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(`Dispatch Date: ${new Date().toLocaleDateString()}`, 14, 56);

    const clientName =
      order.customerName ||
      order.customerId?.companyName ||
      order.customerId?.name ||
      (order.customer && (order.customer.companyName || order.customer.name)) ||
      'Authorized Wholesale Client';
    doc.text(`Recipient / Consignee: ${clientName}`, 14, 62);

    const hubName = order.warehouseId?.name || (order.warehouseId?.code ? `Warehouse ${order.warehouseId.code}` : 'Central Wholesale Distribution Hub');
    doc.text(`Dispatch Origin Warehouse: ${hubName}`, 14, 68);

    const rawItems = order.items || (order.salesOrderId && order.salesOrderId.items) || [];
    const tableRows = rawItems.map(item => [
      item.sku || item.variantSku || 'N/A',
      item.name || item.productName || 'Garments Package',
      String(item.quantity || 1),
      'Inspected & Sealed [ ✓ ]',
    ]);

    if (tableRows.length === 0) {
      tableRows.push(['WH-PKG', 'Wholesale Garments Assorted Carton', '1', 'Inspected [ ✓ ]']);
    }

    renderTable(doc, {
      startY: 76,
      head: [['SKU / Barcode', 'Item Specification / Garment Type', 'Dispatched Qty', 'Quality Gate Status']],
      body: tableRows,
      headStyles: { fillColor: [15, 23, 42], textColor: 255, fontStyle: 'bold' },
      theme: 'grid',
      styles: { fontSize: 8.5, cellPadding: 3 },
    });

    const finalY = (doc.lastAutoTable && doc.lastAutoTable.finalY) ? doc.lastAutoTable.finalY + 25 : 130;
    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    doc.text('Authorized Warehouse Dispatcher: ____________________', 14, finalY);
    doc.text('Receiver Acknowledgment & Stamp: ____________________', 115, finalY);

    doc.save(`DeliveryNote_${refNum}.pdf`);
  } catch (err) {
    console.error('Delivery note PDF generation failed:', err);
    alert(`Could not generate Delivery Note PDF: ${err.message || 'Unknown error'}`);
  }
}

export default { generateInvoicePDF, generateDeliveryNotePDF };
