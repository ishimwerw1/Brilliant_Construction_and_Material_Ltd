// Shared helpers for the independent Loans module.

export const EPS = 0.001

export const LOAN_VARIANTS = {
  all: {
    key: 'all',
    category: 'all',
    title: 'All Loans',
    icon: 'bi-cash-coin',
    emptyText: 'No loans found for the selected filters.'
  },
  paid: {
    key: 'paid',
    category: 'paid',
    title: 'Paid Loans',
    icon: 'bi-check-circle',
    emptyText: 'No fully paid loans yet.'
  },
  unpaid: {
    key: 'unpaid',
    category: 'unpaid',
    title: 'Unpaid Loans',
    icon: 'bi-exclamation-circle',
    emptyText: 'No loans without payments.'
  },
  partial: {
    key: 'partial',
    category: 'partial',
    title: 'Partially Paid Loans',
    icon: 'bi-circle-half',
    emptyText: 'No partially paid loans.'
  },
  overdue: {
    key: 'overdue',
    category: 'overdue',
    title: 'Overdue Loans',
    icon: 'bi-alarm',
    emptyText: 'No overdue loans. Good standing.'
  }
}

const startOfToday = () => {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}

/** Balance-based payment classification (never relies on a single stored status). */
export const loanPaymentStatus = (loan) => {
  const outstanding = Number(loan?.outstandingBalance) || 0
  const paid = Number(loan?.amountPaid) || 0
  if (loan?.status === 'CANCELLED') return 'CANCELLED'
  if (outstanding <= EPS) return 'PAID'
  if (paid <= EPS) return 'UNPAID'
  return 'PARTIALLY_PAID'
}

export const isLoanOverdue = (loan) => {
  if (!loan?.dueDate) return false
  if ((Number(loan?.outstandingBalance) || 0) <= EPS) return false
  return new Date(loan.dueDate) < new Date() && loan.status !== 'CANCELLED'
}

export const loanStatusForBadge = (loan) => {
  if (isLoanOverdue(loan)) return 'OVERDUE'
  const status = loanPaymentStatus(loan)
  return status === 'PARTIALLY_PAID' ? 'PARTIALLY_PAID' : status
}

export const daysBetween = (from, to = new Date()) => {
  if (!from) return 0
  const a = new Date(from)
  const b = new Date(to)
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 0
  return Math.max(0, Math.floor((b - a) / 86400000))
}

export const daysOutstanding = (loan) => daysBetween(loan?.createdAt, new Date())

export const daysOverdue = (loan) => {
  if (!loan?.dueDate) return 0
  return daysBetween(loan.dueDate, new Date())
}

export const formatDate = (value) => {
  if (!value) return '—'
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString()
}

export const formatDateTime = (value) => {
  if (!value) return '—'
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString()
}

export const activeLoanItems = (loan) =>
  (loan?.items || []).filter((item) => (item.status || 'ACTIVE') !== 'REMOVED')

export const loanProductSummary = (loan) => {
  const names = activeLoanItems(loan).map((item) => item.productName).filter(Boolean)
  if (!names.length) return '—'
  if (names.length <= 2) return names.join(', ')
  return `${names.slice(0, 2).join(', ')} +${names.length - 2}`
}

export const loanProductCount = (loan) => activeLoanItems(loan).length

export const loanPaymentPercent = (loan) => {
  const total = Number(loan?.totalAmount) || 0
  if (total <= 0) return 0
  return Math.min(100, Math.round(((Number(loan?.amountPaid) || 0) / total) * 100))
}

export const todayString = () => {
  const d = startOfToday()
  const off = d.getTimezoneOffset()
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 10)
}

export const LOAN_CSV_HEADERS = [
  { key: (l) => l.customerName, label: 'Customer' },
  { key: (l) => l.customerPhone, label: 'Phone' },
  { key: (l) => l.loanNumber, label: 'Loan Ref' },
  { key: (l) => formatDate(l.createdAt), label: 'Date' },
  { key: (l) => activeLoanItems(l).map((i) => `${i.productName} x${i.quantity}`).join('; '), label: 'Products' },
  { key: (l) => Number(l.totalAmount) || 0, label: 'Total' },
  { key: (l) => Number(l.amountPaid) || 0, label: 'Paid' },
  { key: (l) => Number(l.outstandingBalance) || 0, label: 'Outstanding' },
  { key: (l) => loanPaymentStatus(l), label: 'Payment Status' },
  { key: (l) => formatDate(l.dueDate), label: 'Due Date' },
  { key: (l) => formatDate(l.paidAt), label: 'Date Fully Paid' }
]
