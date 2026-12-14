import api from '../api/client'

export const todayStr = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const startOfMonth = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
}

const addDays = (date, days) => {
  const d = new Date(date)
  d.setDate(d.getDate() + days)
  return d
}

const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export const PRESETS = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This Week' },
  { key: 'month', label: 'This Month' },
  { key: 'quarter', label: 'This Quarter' },
  { key: 'year', label: 'This Year' },
  { key: 'last-month', label: 'Last Month' },
  { key: 'last30', label: 'Last 30 Days' },
  { key: 'custom', label: 'Custom Range' }
]

export const presetRange = (key) => {
  const now = new Date()
  if (key === 'today') return { from: todayStr(), to: todayStr() }
  if (key === 'week') {
    const day = now.getDay()
    const monday = addDays(now, day === 0 ? -6 : 1 - day)
    return { from: fmt(monday), to: todayStr() }
  }
  if (key === 'month') return { from: startOfMonth(), to: todayStr() }
  if (key === 'quarter') {
    const qStart = new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1)
    return { from: fmt(qStart), to: todayStr() }
  }
  if (key === 'year') return { from: `${now.getFullYear()}-01-01`, to: todayStr() }
  if (key === 'last-month') {
    const from = new Date(now.getFullYear(), now.getMonth() - 1, 1)
    const to = new Date(now.getFullYear(), now.getMonth(), 0)
    return { from: fmt(from), to: fmt(to) }
  }
  if (key === 'last30') return { from: fmt(addDays(now, -29)), to: todayStr() }
  return { from: startOfMonth(), to: todayStr() }
}

export const RECON_STATUS = {
  MATCHED: { color: 'success', label: 'Matched' },
  PARTIALLY_MATCHED: { color: 'warning', label: 'Partially Matched' },
  UNMATCHED: { color: 'secondary', label: 'Unmatched' },
  MISMATCH: { color: 'danger', label: 'Mismatch' },
  PENDING_REVIEW: { color: 'info', label: 'Pending Review' },
  UNRECONCILED: { color: 'secondary', label: 'Unreconciled' },
  VOID: { color: 'dark', label: 'Void' }
}

export const INVOICE_STATUS = {
  DRAFT: { color: 'secondary', label: 'Draft' },
  PENDING_REVIEW: { color: 'warning', label: 'Pending Review' },
  APPROVED: { color: 'success', label: 'Approved' },
  VOID: { color: 'dark', label: 'Void' }
}

export const PAYMENT_STATUS = {
  PAID: { color: 'success', label: 'Paid' },
  PARTIALLY_PAID: { color: 'warning', label: 'Partially Paid' },
  UNPAID: { color: 'secondary', label: 'Unpaid' }
}

export const num = (value) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

export const lineTotals = ({ quantity, unitPrice, discount, taxRatePercent }) => {
  const gross = num(quantity) * num(unitPrice)
  const taxable = Math.max(0, gross - num(discount))
  const vat = taxable * (num(taxRatePercent) / 100)
  return { gross, taxable, vat, total: taxable + vat }
}

export const fetchBlob = async (url, params = {}) => {
  const response = await api.get(url, { params, responseType: 'blob' })
  return response
}

export const saveBlob = (blob, fallbackName) => {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fallbackName
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export const filenameFromDisposition = (disposition) => {
  if (!disposition) return null
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(disposition)
  if (utf8) return decodeURIComponent(utf8[1])
  const plain = /filename="?([^";]+)"?/i.exec(disposition)
  return plain ? plain[1] : null
}

export const exportReportFile = async ({ report, format, from, to, granularity, status }) => {
  const params = { format }
  if (from) params.from = from
  if (to) params.to = to
  if (granularity) params.granularity = granularity
  if (status && status !== 'ALL') params.status = status
  const response = await fetchBlob(`/financial/reports/${report}/export`, params)
  const name = filenameFromDisposition(response.headers['content-disposition']) || `${report}.${format === 'excel' ? 'xls' : format}`
  saveBlob(response.data, name)
}
