// Shared helpers for the independent Orders module.

export const EPS = 0.001

export const PROCESSING_STATUSES = ['PROCESSING', 'CONFIRMED', 'PARTIALLY_PAID', 'PAID']

export const ORDER_VARIANTS = {
  all: {
    key: 'all',
    status: 'ALL',
    title: 'All Orders',
    icon: 'bi-clipboard-check',
    emptyText: 'No orders found for the selected filters.'
  },
  pending: {
    key: 'pending',
    status: 'PENDING',
    title: 'Pending Orders',
    icon: 'bi-hourglass-split',
    emptyText: 'No pending orders.'
  },
  processing: {
    key: 'processing',
    status: 'PROCESSING',
    title: 'Processing Orders',
    icon: 'bi-gear',
    emptyText: 'No orders in processing.'
  },
  completed: {
    key: 'completed',
    status: 'COMPLETED',
    title: 'Completed Orders',
    icon: 'bi-check2-circle',
    emptyText: 'No completed orders yet.'
  },
  cancelled: {
    key: 'cancelled',
    status: 'CANCELLED',
    title: 'Cancelled Orders',
    icon: 'bi-x-circle',
    emptyText: 'No cancelled orders.'
  }
}

/** Maps legacy/derived statuses into the four user-facing workflow buckets. */
export const orderBucket = (status) => {
  if (status === 'PENDING') return 'PENDING'
  if (status === 'CANCELLED') return 'CANCELLED'
  if (status === 'COMPLETED') return 'COMPLETED'
  if (PROCESSING_STATUSES.includes(status)) return 'PROCESSING'
  return 'PENDING'
}

export const orderPaymentStatus = (order) => {
  const balance = Number(order?.balance) || 0
  const paid = Number(order?.amountPaid) || 0
  if (balance <= EPS) return 'PAID'
  if (paid > EPS) return 'PARTIALLY_PAID'
  return 'UNPAID'
}

export const canEditOrder = (order) =>
  Boolean(order) &&
  !order.sale &&
  !['CANCELLED', 'COMPLETED'].includes(order.status) &&
  ['PENDING', 'PROCESSING', 'CONFIRMED'].includes(order.status)

export const orderProducts = (order) => {
  const names = (order?.items || []).map((item) => item.productName).filter(Boolean)
  if (!names.length) return '—'
  if (names.length <= 2) return names.join(', ')
  return `${names.slice(0, 2).join(', ')} +${names.length - 2}`
}

export const orderTotalQuantity = (order) =>
  (order?.items || []).reduce((sum, item) => sum + (Number(item.quantity) || 0), 0)

export const orderDiscount = (order) => {
  if (Number(order?.discount) > 0) return Number(order.discount)
  const itemSubtotal = (order?.items || []).reduce(
    (sum, item) => sum + (Number(item.subtotal) || Number(item.quantity) * Number(item.unitPrice) || 0),
    0
  )
  return Math.max(0, Math.round((itemSubtotal - (Number(order?.total) || 0)) * 100) / 100)
}

export const addOrderDays = (value, days) => {
  if (!value) return null
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return null
  d.setDate(d.getDate() + days)
  return d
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

/** Allowed manual workflow transitions. Completion requires a sale (handled server-side). */
export const ORDER_TRANSITIONS = {
  PENDING: ['PROCESSING', 'CANCELLED'],
  PROCESSING: ['COMPLETED', 'CANCELLED'],
  CONFIRMED: ['PROCESSING', 'COMPLETED', 'CANCELLED'],
  PARTIALLY_PAID: ['COMPLETED', 'CANCELLED'],
  PAID: ['COMPLETED', 'CANCELLED']
}

export const availableOrderTransitions = (order) => {
  if (!order || ['COMPLETED', 'CANCELLED'].includes(order.status)) return []
  return ORDER_TRANSITIONS[order.status] || []
}

export const ORDER_CSV_HEADERS = [
  { key: (o) => o.orderNumber, label: 'Order Ref' },
  { key: (o) => o.customerName || o.customer?.name, label: 'Customer' },
  { key: (o) => o.customerPhone || o.customer?.phone, label: 'Phone' },
  { key: (o) => formatDate(o.createdAt), label: 'Date' },
  { key: (o) => (o.items || []).map((i) => `${i.productName} x${i.quantity}`).join('; '), label: 'Products' },
  { key: (o) => orderTotalQuantity(o), label: 'Total Qty' },
  { key: (o) => Number(o.total) || 0, label: 'Total' },
  { key: (o) => Number(o.amountPaid) || 0, label: 'Paid' },
  { key: (o) => Number(o.balance) || 0, label: 'Balance' },
  { key: (o) => orderPaymentStatus(o), label: 'Payment Status' },
  { key: (o) => orderBucket(o.status), label: 'Order Status' },
  { key: (o) => o.createdBy?.fullName || '', label: 'Created By' }
]
