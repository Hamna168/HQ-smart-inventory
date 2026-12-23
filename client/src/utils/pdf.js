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

function formatOrgAddress(org) {
  if (!org?.address) return '';
  const { street, city, state, postalCode, country } = org.address;
  return [street, city, state, postalCode, country].filter(Boolean).join(', ');
}

function getOrgHeaderDetails(organization, fallbackObj = null) {
  const org = organization || fallbackObj?.organization || null;
  const companyName = (org?.name || fallbackObj?.organizationName || 'Registered Company').toUpperCase();
  const addressLine = formatOrgAddress(org);
  const contactParts = [];
  if (org?.ntn) contactParts.push(`NTN: ${org.ntn}`);
  if (org?.strn) contactParts.push(`STRN: ${org.strn}`);
  if (org?.phone) contactParts.push(`Tel: ${org.phone}`);
  if (org?.contactEmail) contactParts.push(org.contactEmail);
  return {
    companyName,
    addressLine,
    contactLine: contactParts.join('  |  '),
    logoUrl: org?.logoUrl || '',
  };
}

/**
 * Generates a white-labeled Tax Invoice PDF for Sales or B2B Sales Orders (FR-5.3, NFR-4.2)
 */
export function generateInvoicePDF(sale, currencySymbol = 'Rs. ', organization = null) {
  try {
    if (!sale) {
      alert('Unable to generate PDF: Sale/Invoice data is missing.');
      return;
    }

    const doc = createPdfInstance();
    const cleanSymbol = String(currencySymbol || 'Rs. ');
    const { companyName, addressLine, contactLine, logoUrl } = getOrgHeaderDetails(organization, sale);

    // Header Banner
    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, 210, 42, 'F');

    let textX = 14;
    if (logoUrl && /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(logoUrl)) {
      try {
        doc.addImage(logoUrl, 'PNG', 14, 9, 22, 22);
        textX = 40;
      } catch {
        textX = 14;
      }
    }

    doc.setTextColor(255, 255, 255);
    doc.setFontSize(18);
    doc.setFont('helvetica', 'bold');
    doc.text(companyName, textX, 18);

    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    if (addressLine) {
      doc.text(addressLine, textX, 25);
    } else {
      doc.text('Commercial Trade & B2B Distribution', textX, 25);
    }
    doc.text(contactLine || 'Official Sales Tax Invoice', textX, 31);
    doc.setFontSize(7.5);
    doc.setTextColor(203, 213, 225);
    doc.text('Official Sales Tax Invoice', textX, 37);

    // Invoice Meta Information
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');

    const invNumber =
      sale.invoiceNumber ||
      (sale.invoiceId && sale.invoiceId.invoiceNumber) ||
      sale.orderNumber ||
      'INV-000';

    doc.text(`Invoice / Ref Number: ${invNumber}`, 14, 52);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    const saleDate = sale.createdAt ? new Date(sale.createdAt).toLocaleString() : new Date().toLocaleString();
    doc.text(`Date of Issue: ${saleDate}`, 14, 58);

    const custName =
      sale.customerName ||
      sale.customerId?.companyName ||
      sale.customerId?.name ||
      (sale.customer && (sale.customer.companyName || sale.customer.name)) ||
      'Walk-in Customer';
    doc.text(`Billed To (Client): ${custName}`, 14, 64);

    const paymentMethod = (sale.paymentMethod || 'credit').toUpperCase();
    doc.text(`Payment Terms / Mode: ${paymentMethod}`, 14, 70);

    const issuer = sale.soldBy?.name || sale.createdBy?.name || 'Authorized Staff';
    doc.text(`Issued By: ${issuer}`, 14, 76);

    const rawItems = sale.items || (sale.salesOrderId && sale.salesOrderId.items) || [];
    const tableRows = rawItems.map(item => {
      const sku = item.sku || item.variantSku || 'N/A';
      const name = item.name || item.productName || 'Item';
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

    if (tableRows.length === 0) {
      tableRows.push(['REF-ORDER', 'B2B Distribution Order Fulfillment Items', `${cleanSymbol}${(sale.grandTotal || sale.amountDue || 0).toFixed(2)}`, '1', `${cleanSymbol}${(sale.grandTotal || sale.amountDue || 0).toFixed(2)}`]);
    }

    renderTable(doc, {
      startY: 84,
      head: [['SKU / Code', 'Product Description', 'Unit Rate', 'Qty', 'Line Total']],
      body: tableRows,
      headStyles: { fillColor: [79, 70, 229], textColor: 255, fontStyle: 'bold' },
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

    const finalY = (doc.lastAutoTable && doc.lastAutoTable.finalY) ? doc.lastAutoTable.finalY + 10 : 122;

    const subtotal = Number(sale.subtotal || sale.amountDue || sale.grandTotal || 0);
    const tax = Number(sale.tax || sale.taxAmount || 0);
    const grandTotal = Number(sale.grandTotal || sale.amountDue || subtotal + tax);

    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'normal');
    doc.text('Subtotal:', 130, finalY);
    doc.text(`${cleanSymbol}${subtotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, 195, finalY, { align: 'right' });

    doc.text('Sales Tax:', 130, finalY + 6);
    doc.text(`${cleanSymbol}${tax.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, 195, finalY + 6, { align: 'right' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(22, 163, 74);
    doc.text('Grand Total:', 130, finalY + 14);
    doc.text(`${cleanSymbol}${grandTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, 195, finalY + 14, { align: 'right' });

    doc.setFont('helvetica', 'italic');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(`Issued by ${companyName}. Terms: Net 30. All returns require an approved RMA within 7 days.`, 14, finalY + 28);

    doc.save(`Invoice_${invNumber}.pdf`);
  } catch (err) {
    console.error('Invoice PDF generation failed:', err);
    alert(`Could not download PDF invoice: ${err.message || 'Unknown error'}`);
  }
}

/**
 * Generates a white-labeled Warehouse Delivery Note / Packing Slip PDF (NFR-4.2)
 */
export function generateDeliveryNotePDF(order, organization = null) {
  try {
    if (!order) {
      alert('Unable to generate Delivery Note: Order data is missing.');
      return;
    }

    const doc = createPdfInstance();
    const { companyName, addressLine, contactLine, logoUrl } = getOrgHeaderDetails(organization, order);

    doc.setFillColor(30, 41, 59);
    doc.rect(0, 0, 210, 42, 'F');

    let textX = 14;
    if (logoUrl && /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(logoUrl)) {
      try {
        doc.addImage(logoUrl, 'PNG', 14, 9, 22, 22);
        textX = 40;
      } catch {
        textX = 14;
      }
    }

    doc.setTextColor(255, 255, 255);
    doc.setFontSize(18);
    doc.setFont('helvetica', 'bold');
    doc.text(companyName, textX, 18);

    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    doc.text('Warehouse Dispatch & Delivery Note (DN / Packing Slip)', textX, 26);
    doc.text([addressLine, contactLine].filter(Boolean).join('  |  ') || 'Multi-Location Physical Dispatch Document', textX, 33);

    doc.setTextColor(15, 23, 42);
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');

    const refNum = order.orderNumber || order.invoiceNumber || 'DN-000';
    doc.text(`Delivery Note Ref: ${refNum}`, 14, 52);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(`Dispatch Date: ${new Date().toLocaleDateString()}`, 14, 58);

    const clientName =
      order.customerName ||
      order.customerId?.companyName ||
      order.customerId?.name ||
      (order.customer && (order.customer.companyName || order.customer.name)) ||
      'Authorized Commercial Client';
    doc.text(`Recipient / Consignee: ${clientName}`, 14, 64);

    const hubName = order.warehouseId?.name || (order.warehouseId?.code ? `Warehouse ${order.warehouseId.code}` : 'Central Distribution Hub');
    doc.text(`Dispatch Origin Warehouse: ${hubName}`, 14, 70);

    const rawItems = order.items || (order.salesOrderId && order.salesOrderId.items) || [];
    const tableRows = rawItems.map(item => [
      item.sku || item.variantSku || 'N/A',
      item.name || item.productName || 'Order Package',
      String(item.quantity || 1),
      'Inspected & Sealed [ ✓ ]',
    ]);

    if (tableRows.length === 0) {
      tableRows.push(['WH-PKG', 'Commercial Distribution Assorted Carton', '1', 'Inspected [ ✓ ]']);
    }

    renderTable(doc, {
      startY: 78,
      head: [['SKU / Barcode', 'Item Specification', 'Dispatched Qty', 'Quality Gate Status']],
      body: tableRows,
      headStyles: { fillColor: [15, 23, 42], textColor: 255, fontStyle: 'bold' },
      theme: 'grid',
      styles: { fontSize: 8.5, cellPadding: 3 },
    });

    const finalY = (doc.lastAutoTable && doc.lastAutoTable.finalY) ? doc.lastAutoTable.finalY + 25 : 132;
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

/**
 * Generates a white-labeled Credit Note PDF for approved RMAs / Returns
 */
export function generateCreditNotePDF(rma, currencySymbol = 'Rs. ', organization = null) {
  try {
    if (!rma) {
      alert('Unable to generate Credit Note: RMA data is missing.');
      return;
    }

    const doc = createPdfInstance();
    const cleanSymbol = String(currencySymbol || 'Rs. ');
    const { companyName, addressLine, contactLine } = getOrgHeaderDetails(organization, rma);
    const cnNumber = rma.creditNoteNumber || rma.rmaNumber || 'CN-000';

    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, 210, 40, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFontSize(18);
    doc.setFont('helvetica', 'bold');
    doc.text(companyName, 14, 18);

    doc.setFontSize(8.5);
    doc.setFont('helvetica', 'normal');
    doc.text('Official Credit Note / RMA Return Settlement', 14, 26);
    doc.text([addressLine, contactLine].filter(Boolean).join('  |  ') || 'Authorized Account Credit', 14, 33);

    doc.setTextColor(15, 23, 42);
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text(`Credit Note #: ${cnNumber}`, 14, 50);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(`Date Issued: ${new Date().toLocaleDateString()}`, 14, 56);
    doc.text(`Customer: ${rma.customerId?.companyName || rma.customerId?.name || 'Commercial Partner'}`, 14, 62);
    doc.text(`Reason: ${rma.reason || 'Approved Return Merchandise Authorization'}`, 14, 68);

    const rows = (rma.items || []).map(item => [
      item.variantSku || 'N/A',
      item.productName || 'Item',
      String(item.returnedQuantity || 0),
      item.disposition || 'QUARANTINE',
      `${cleanSymbol}${Number(item.lineTotal || 0).toFixed(2)}`,
    ]);

    renderTable(doc, {
      startY: 76,
      head: [['SKU', 'Product', 'Qty', 'Disposition', 'Credit Amount']],
      body: rows.length > 0 ? rows : [['RMA-REF', 'Approved Return Credit', '1', 'QUARANTINE', `${cleanSymbol}${Number(rma.creditNoteAmount || 0).toFixed(2)}`]],
      headStyles: { fillColor: [79, 70, 229], textColor: 255, fontStyle: 'bold' },
      theme: 'grid',
      styles: { fontSize: 8.5, cellPadding: 3 },
    });

    const finalY = (doc.lastAutoTable && doc.lastAutoTable.finalY) ? doc.lastAutoTable.finalY + 12 : 120;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.text(`Total Credit Issued: ${cleanSymbol}${Number(rma.creditNoteAmount || 0).toFixed(2)}`, 14, finalY);

    doc.save(`CreditNote_${cnNumber}.pdf`);
  } catch (err) {
    console.error('Credit Note PDF generation failed:', err);
    alert(`Could not generate Credit Note PDF: ${err.message || 'Unknown error'}`);
  }
}

export default { generateInvoicePDF, generateDeliveryNotePDF, generateCreditNotePDF };
