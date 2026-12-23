function getTenantCompanyName(organization, fallbackObj) {
  return (organization?.name || fallbackObj?.organizationName || 'Registered Company').toUpperCase();
}

function getTenantSubline(organization) {
  const parts = [];
  if (organization?.address?.city) parts.push(organization.address.city);
  if (organization?.phone) parts.push(`Tel: ${organization.phone}`);
  if (organization?.ntn) parts.push(`NTN: ${organization.ntn}`);
  return parts.join(' | ');
}

export function printThermalReceipt(sale, currencySymbol = 'Rs. ', organization = null) {
  const printWindow = window.open('', '_blank', 'width=350,height=600');
  if (!printWindow) return;

  const items = sale.items || [];
  const itemsHtml = items.map(item => `
    <tr>
      <td style="text-align: left;">${(item.name || item.productName || 'Item').slice(0, 16)}</td>
      <td style="text-align: center;">${item.quantity}</td>
      <td style="text-align: right;">${currencySymbol}${((item.unitPrice || 0) * (item.quantity || 1)).toFixed(2)}</td>
    </tr>
  `).join('');

  const invNum = sale.invoiceNumber || sale.orderNumber || 'REC-001';
  const companyName = getTenantCompanyName(organization, sale);
  const subline = getTenantSubline(organization);

  const receiptContent = `
    <html>
      <head>
        <title>Receipt - ${invNum}</title>
        <style>
          @page { size: 80mm auto; margin: 0; }
          body { font-family: 'Courier New', monospace; width: 72mm; margin: 0 auto; padding: 10px 0; font-size: 12px; }
          .center { text-align: center; }
          .line { border-bottom: 1px dashed #000; margin: 8px 0; }
          table { width: 100%; border-collapse: collapse; font-size: 11px; }
        </style>
      </head>
      <body>
        <div class="center">
          <h2 style="margin: 0;">${companyName}</h2>
          ${subline ? `<p style="margin: 2px 0; font-size: 10px;">${subline}</p>` : ''}
          <p style="margin: 4px 0;">Official Sales Receipt</p>
          <p style="margin: 0;">REF: ${invNum}</p>
          <p style="margin: 0;">${new Date().toLocaleString()}</p>
        </div>
        <div class="line"></div>
        <table>
          <thead>
            <tr>
              <th style="text-align: left;">ITEM</th>
              <th style="text-align: center;">QTY</th>
              <th style="text-align: right;">TOTAL</th>
            </tr>
          </thead>
          <tbody>${itemsHtml}</tbody>
        </table>
        <div class="line"></div>
        <table>
          <tr><td>Subtotal:</td><td style="text-align: right;">${currencySymbol}${(sale.subtotal || sale.grandTotal || 0).toFixed(2)}</td></tr>
          <tr><td>Tax:</td><td style="text-align: right;">${currencySymbol}${(sale.tax || sale.taxAmount || 0).toFixed(2)}</td></tr>
          <tr style="font-weight: bold; font-size: 14px;">
            <td>TOTAL:</td>
            <td style="text-align: right;">${currencySymbol}${(sale.grandTotal || sale.amountDue || 0).toFixed(2)}</td>
          </tr>
        </table>
        <div class="line"></div>
        <div class="center" style="font-size: 10px;">
          <p>Thank you for your business!</p>
          <p>Retain for warranty &amp; returns</p>
        </div>
        <script>
          window.onload = function() { window.print(); window.close(); }
        </script>
      </body>
    </html>
  `;

  printWindow.document.write(receiptContent);
  printWindow.document.close();
}

// White-labeled Thermal Packing Slip Generator (NFR-4.2)
export function printThermalPackingSlip(order, organization = null) {
  const printWindow = window.open('', '_blank', 'width=350,height=600');
  if (!printWindow) return;

  const items = order.items || [];
  const itemsHtml = items.map(item => `
    <tr>
      <td style="text-align: left;">${(item.sku || item.variantSku || '').slice(0, 8)}</td>
      <td style="text-align: left;">${(item.name || item.productName || 'Item').slice(0, 14)}</td>
      <td style="text-align: right; font-weight: bold;">${item.quantity}</td>
    </tr>
  `).join('');

  const refNum = order.orderNumber || order.invoiceNumber || 'PK-001';
  const companyName = getTenantCompanyName(organization, order);
  const subline = getTenantSubline(organization);

  const slipContent = `
    <html>
      <head>
        <title>Packing Slip - ${refNum}</title>
        <style>
          @page { size: 80mm auto; margin: 0; }
          body { font-family: 'Courier New', monospace; width: 72mm; margin: 0 auto; padding: 10px 0; font-size: 12px; }
          .center { text-align: center; }
          .line { border-bottom: 1px dashed #000; margin: 8px 0; }
          table { width: 100%; border-collapse: collapse; font-size: 11px; }
        </style>
      </head>
      <body>
        <div class="center">
          <h2 style="margin: 0;">${companyName}</h2>
          ${subline ? `<p style="margin: 2px 0; font-size: 10px;">${subline}</p>` : ''}
          <p style="margin: 4px 0;">WAREHOUSE PACKING SLIP</p>
          <p style="margin: 0;">ORDER: ${refNum}</p>
          <p style="margin: 0;">DEST: ${order.customerName || 'Commercial Client'}</p>
        </div>
        <div class="line"></div>
        <table>
          <thead>
            <tr>
              <th style="text-align: left;">SKU</th>
              <th style="text-align: left;">ITEM</th>
              <th style="text-align: right;">QTY</th>
            </tr>
          </thead>
          <tbody>${itemsHtml}</tbody>
        </table>
        <div class="line"></div>
        <div style="font-size: 10px; margin-top: 10px;">
          <p>Packed By: ______________</p>
          <p>Verified: [  ] Date: ${new Date().toLocaleDateString()}</p>
        </div>
        <script>
          window.onload = function() { window.print(); window.close(); }
        </script>
      </body>
    </html>
  `;

  printWindow.document.write(slipContent);
  printWindow.document.close();
}

export default { printThermalReceipt, printThermalPackingSlip };
