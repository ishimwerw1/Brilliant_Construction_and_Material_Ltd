import { formatDate, orderBucket, orderPaymentStatus, orderTotalQuantity } from './orderUtils'

const esc = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')

const money = (value, currency = 'RWF') => `${Number(value || 0).toLocaleString()} ${currency}`

/**
 * Opens a print-ready window for an order. Users can print it or "Save as PDF"
 * from the browser dialog — no external service or library required.
 */
export function printOrder(order, settings = {}) {
  if (!order) return
  const currency = settings.currency || 'RWF'
  const items = order.items || []
  const rows = items.map((item, index) => `
    <tr>
      <td>${index + 1}</td>
      <td>${esc(item.productName)}<div class="muted">${esc(item.sku || '')}</div></td>
      <td class="right">${Number(item.quantity) || 0}</td>
      <td class="right">${money(item.unitPrice, currency)}</td>
      <td class="right">${money((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0), currency)}</td>
    </tr>`).join('')

  const discount = Number(order.discount) || 0
  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Order ${esc(order.orderNumber)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: 'Segoe UI', Arial, sans-serif; color: #1f2d3d; margin: 32px; font-size: 13px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #0d3b66; padding-bottom: 14px; margin-bottom: 18px; }
    .brand h1 { margin: 0; font-size: 20px; color: #0d3b66; }
    .brand p { margin: 2px 0; color: #5a6b80; }
    .doc { text-align: right; }
    .doc h2 { margin: 0; font-size: 18px; letter-spacing: 1px; color: #0d3b66; }
    .doc p { margin: 2px 0; color: #5a6b80; }
    .meta { display: flex; justify-content: space-between; gap: 24px; margin-bottom: 18px; }
    .meta .box { flex: 1; background: #f4f6f9; border-radius: 6px; padding: 10px 12px; }
    .meta .label { text-transform: uppercase; font-size: 10px; letter-spacing: 0.6px; color: #6b7c93; margin-bottom: 4px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
    th { background: #0d3b66; color: #fff; text-align: left; padding: 8px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.4px; }
    td { padding: 8px; border-bottom: 1px solid #e4e9f0; }
    .right { text-align: right; }
    .muted { color: #7b8ba1; font-size: 11px; }
    .totals { width: 300px; margin-left: auto; }
    .totals tr td { border: none; padding: 4px 8px; }
    .totals .grand td { border-top: 2px solid #0d3b66; font-weight: 700; font-size: 15px; color: #0d3b66; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 10px; font-size: 10px; font-weight: 600; background: #e8edf5; color: #0d3b66; }
    .footer { margin-top: 26px; border-top: 1px solid #e4e9f0; padding-top: 10px; color: #7b8ba1; font-size: 11px; text-align: center; }
    @media print { body { margin: 12mm; } }
  </style>
</head>
<body>
  <div class="header">
    <div class="brand">
      <h1>${esc(settings.companyName || 'Inventory Management System')}</h1>
      <p>${esc(settings.slogan || 'Inventory, Sales & Stock Management')}</p>
      <p>${esc(settings.phone || '')} ${settings.email ? `· ${esc(settings.email)}` : ''}</p>
      <p>${esc(settings.address || '')}</p>
    </div>
    <div class="doc">
      <h2>ORDER</h2>
      <p><strong>${esc(order.orderNumber)}</strong></p>
      <p>${formatDate(order.createdAt)}</p>
      <p class="badge">${esc(orderBucket(order.status))}</p>
    </div>
  </div>
  <div class="meta">
    <div class="box">
      <div class="label">Customer</div>
      <div><strong>${esc(order.customerName || order.customer?.name || '')}</strong></div>
      <div class="muted">${esc(order.customerPhone || order.customer?.phone || '')}</div>
      <div class="muted">${esc(order.customer?.address || '')}</div>
    </div>
    <div class="box">
      <div class="label">Order Details</div>
      <div>Expected delivery: ${formatDate(order.expectedDeliveryDate)}</div>
      <div>Created by: ${esc(order.createdBy?.fullName || '—')}</div>
      <div>Total quantity: ${orderTotalQuantity(order)}</div>
      <div>Payment: ${esc(orderPaymentStatus(order))}</div>
    </div>
  </div>
  <table>
    <thead>
      <tr><th style="width:36px">#</th><th>Product</th><th class="right" style="width:60px">Qty</th><th class="right" style="width:110px">Unit Price</th><th class="right" style="width:120px">Subtotal</th></tr>
    </thead>
    <tbody>${rows || '<tr><td colspan="5" class="muted">No products</td></tr>'}</tbody>
  </table>
  <table class="totals">
    <tr><td>Subtotal</td><td class="right">${money(order.subtotal, currency)}</td></tr>
    ${discount > 0 ? `<tr><td>Discount</td><td class="right">- ${money(discount, currency)}</td></tr>` : ''}
    <tr class="grand"><td>Total</td><td class="right">${money(order.total, currency)}</td></tr>
    <tr><td class="muted">Amount paid</td><td class="right muted">${money(order.amountPaid, currency)}</td></tr>
    <tr><td class="muted">Balance</td><td class="right muted">${money(order.balance, currency)}</td></tr>
  </table>
  ${order.notes ? `<div class="meta"><div class="box"><div class="label">Notes</div><div>${esc(order.notes)}</div></div></div>` : ''}
  <div class="footer">${esc(settings.invoiceFooterNote || 'Thank you for your business!')}</div>
  <script>window.onload = function () { window.focus(); window.print(); };</script>
</body>
</html>`

  const win = window.open('', '_blank', 'width=900,height=700')
  if (!win) return
  win.document.open()
  win.document.write(html)
  win.document.close()
}
