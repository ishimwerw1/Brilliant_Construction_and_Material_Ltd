import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, Row, Col, Form, Button, InputGroup, Alert, Modal } from 'react-bootstrap'
import { Link, useNavigate } from 'react-router-dom'
import api, { getError } from '../../api/client'
import DataTable from '../../components/common/DataTable'
import StatCard from '../../components/common/StatCard'
import StatusBadge from '../../components/common/StatusBadge'
import ConfirmDialog from '../../components/common/ConfirmDialog'
import MoreMenu from '../../components/common/MoreMenu'
import OrderForm from '../../components/orders/OrderForm'
import OrderPaymentModal from '../../components/orders/OrderPaymentModal'
import { formatMoney } from '../../context/LanguageContext'
import { useAuth } from '../../context/AuthContext'
import { downloadCsv } from '../../utils/export'
import { printOrder } from '../../utils/orderPrint'
import {
  ORDER_CSV_HEADERS,
  ORDER_VARIANTS,
  availableOrderTransitions,
  canEditOrder,
  formatDate,
  orderBucket,
  orderPaymentStatus,
  orderProducts,
  orderTotalQuantity
} from '../../utils/orderUtils'

const EMPTY_STATS = {
  total: 0, pending: 0, processing: 0, completed: 0, cancelled: 0,
  value: 0, completedValue: 0, outstanding: 0, totalQuantity: 0
}

export default function OrdersList({ variant = 'all' }) {
  const config = ORDER_VARIANTS[variant] || ORDER_VARIANTS.all
  const { hasPermission } = useAuth()
  const navigate = useNavigate()

  const [rows, setRows] = useState([])
  const [stats, setStats] = useState(EMPTY_STATS)
  const [total, setTotal] = useState(0)
  const [pages, setPages] = useState(1)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [sort, setSort] = useState('createdAt_desc')

  const [editOrder, setEditOrder] = useState(null)
  const [editLoading, setEditLoading] = useState(false)
  const [payTarget, setPayTarget] = useState(null)
  const [statusTarget, setStatusTarget] = useState(null)
  const [newStatus, setNewStatus] = useState('')
  const [statusReason, setStatusReason] = useState('')
  const [statusError, setStatusError] = useState('')
  const [statusLoading, setStatusLoading] = useState(false)
  const [cancelTarget, setCancelTarget] = useState(null)
  const [cancelReason, setCancelReason] = useState('')
  const [cancelLoading, setCancelLoading] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState(null)
  const [deleteLoading, setDeleteLoading] = useState(false)
  const [settings, setSettings] = useState({})

  const canPay = hasPermission('orders.pay') || hasPermission('payments.create')
  const canUpdate = hasPermission('orders.update')
  const canCancel = hasPermission('orders.cancel')
  const canDelete = hasPermission('orders.delete')

  useEffect(() => {
    api.get('/settings').then(({ data }) => setSettings(data.data.settings || {})).catch(() => {})
  }, [])

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 350)
    return () => clearTimeout(timer)
  }, [search])

  useEffect(() => { setPage(1) }, [config.status, debouncedSearch, from, to, sort])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const { data } = await api.get('/orders', {
        params: {
          status: config.status,
          search: debouncedSearch || undefined,
          from: from || undefined,
          to: to || undefined,
          sort,
          page,
          limit: 20
        }
      })
      setRows(data.data.orders || [])
      setStats({ ...EMPTY_STATS, ...data.data.stats })
      setTotal(data.data.total || 0)
      setPages(data.data.pages || 1)
    } catch (err) {
      setError(getError(err))
      setRows([])
    } finally {
      setLoading(false)
    }
  }, [config.status, debouncedSearch, from, to, sort, page])

  useEffect(() => { load() }, [load])

  const clearFilters = () => {
    setSearch('')
    setFrom('')
    setTo('')
    setSort('createdAt_desc')
  }

  const exportRows = () => downloadCsv(`orders-${config.key}`, rows, ORDER_CSV_HEADERS)

  const openEdit = async (order) => {
    setEditLoading(order)
    try {
      const { data } = await api.get(`/orders/${order._id}`)
      setEditOrder(data.data.order)
    } catch (err) {
      setError(getError(err))
    } finally {
      setEditLoading(null)
    }
  }

  const openStatus = (order) => {
    const transitions = availableOrderTransitions(order)
    setStatusTarget(order)
    setNewStatus(transitions[0] || '')
    setStatusReason('')
    setStatusError('')
  }

  const saveStatus = async () => {
    if (!statusTarget || !newStatus) return
    setStatusLoading(true)
    setStatusError('')
    try {
      const { data } = await api.put(`/orders/${statusTarget._id}/status`, { status: newStatus, reason: statusReason || undefined })
      setSuccess(data.message || 'Order status updated.')
      setStatusTarget(null)
      load()
    } catch (err) {
      setStatusError(getError(err))
    } finally {
      setStatusLoading(false)
    }
  }

  const convertToSale = async (order) => {
    try {
      const { data } = await api.post(`/orders/${order._id}/fulfill`, {})
      setSuccess(data.message || 'Order converted to sale.')
      load()
    } catch (err) {
      setError(getError(err))
    }
  }

  const confirmCancel = async () => {
    if (!cancelTarget) return
    if (!cancelReason.trim()) return
    setCancelLoading(true)
    try {
      const { data } = await api.put(`/orders/${cancelTarget._id}/cancel`, { reason: cancelReason.trim() })
      setSuccess(data.message || 'Order cancelled.')
      setCancelTarget(null)
      setCancelReason('')
      load()
    } catch (err) {
      setError(getError(err))
      setCancelTarget(null)
    } finally {
      setCancelLoading(false)
    }
  }

  const confirmDelete = async () => {
    if (!deleteTarget) return
    setDeleteLoading(true)
    try {
      const { data } = await api.delete(`/orders/${deleteTarget._id}`)
      setSuccess(data.message || 'Order deleted.')
      setDeleteTarget(null)
      load()
    } catch (err) {
      setError(getError(err))
      setDeleteTarget(null)
    } finally {
      setDeleteLoading(false)
    }
  }

  const actionItems = (order) => {
    const closed = ['COMPLETED', 'CANCELLED'].includes(order.status)
    const items = [
      { key: 'view', label: 'View order', icon: 'bi-eye', onClick: () => navigate(`/orders/${order._id}`) }
    ]
    if (canUpdate && canEditOrder(order)) {
      items.push({ key: 'edit', label: 'Edit order', icon: 'bi-pencil-square', onClick: () => openEdit(order) })
    }
    if (canUpdate && !closed) {
      items.push({ key: 'status', label: 'Update status', icon: 'bi-arrow-repeat', onClick: () => openStatus(order) })
    }
    if (canPay && !closed && !order.sale && Number(order.balance) > 0.001) {
      items.push({ key: 'pay', label: 'Record payment', icon: 'bi-cash-stack', onClick: () => setPayTarget(order) })
    }
    if (!closed && !order.sale && Number(order.balance) <= 0.001) {
      items.push({ key: 'convert', label: 'Convert to sale', icon: 'bi-arrow-right-circle', onClick: () => convertToSale(order) })
    }
    items.push({ key: 'print', label: 'Print / Download PDF', icon: 'bi-printer', onClick: () => printOrder(order, settings) })
    if (canCancel && !closed) {
      items.push({ divider: true })
      items.push({ key: 'cancel', label: 'Cancel order', icon: 'bi-x-circle', danger: true, onClick: () => { setCancelReason(''); setCancelTarget(order) } })
    }
    if (canDelete) {
      items.push({ key: 'delete', label: 'Delete permanently', icon: 'bi-trash', danger: true, onClick: () => setDeleteTarget(order) })
    }
    return items
  }

  const columns = useMemo(() => [
    {
      key: 'ref',
      label: 'Order Ref',
      render: (order) => (
        <div className="small">
          <Link to={`/orders/${order._id}`} className="fw-semibold text-decoration-none">{order.orderNumber}</Link>
          {order.sale && <div className="text-muted" style={{ fontSize: '0.7rem' }}>Sale {order.sale.saleNumber || 'created'}</div>}
        </div>
      )
    },
    {
      key: 'customer',
      label: 'Customer',
      render: (order) => (
        <div className="small">
          <div className="fw-semibold">{order.customerName || order.customer?.name || '—'}</div>
          <div className="text-muted">{order.customerPhone || order.customer?.phone || '—'}</div>
        </div>
      )
    },
    { key: 'date', label: 'Date', render: (order) => <span className="small">{formatDate(order.createdAt)}</span> },
    { key: 'products', label: 'Products', render: (order) => <span className="small text-muted">{orderProducts(order)}</span> },
    { key: 'qty', label: 'Qty', render: (order) => <span className="small">{orderTotalQuantity(order)}</span> },
    { key: 'total', label: 'Total', render: (order) => <span className="small d-block text-end fw-semibold">{formatMoney(order.total)}</span> },
    { key: 'payment', label: 'Payment', render: (order) => <StatusBadge value={orderPaymentStatus(order)} /> },
    { key: 'status', label: 'Order Status', render: (order) => <StatusBadge value={order.status === 'PENDING' ? 'PENDING' : orderBucket(order.status)} /> },
    { key: 'by', label: 'Created By', render: (order) => <span className="small">{order.createdBy?.fullName || '—'}</span> },
    {
      key: 'actions',
      label: <span className="float-end">Actions</span>,
      render: (order) => (
        <div className="text-end">
          {editLoading === order ? <span className="spinner-border spinner-border-sm me-2" /> : null}
          <MoreMenu header={order.orderNumber} items={actionItems(order)} />
        </div>
      )
    }
  ], [editLoading, settings, canPay, canUpdate, canCancel, canDelete, navigate])

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <div>
          <h4 className="fw-bold mb-0" style={{ color: '#0d3b66' }}>
            <i className={`bi ${config.icon} me-2`} />{config.title}
          </h4>
          <small className="text-muted">{total.toLocaleString()} order(s) matching the current filters.</small>
        </div>
        <div className="d-flex gap-2 flex-wrap">
          <Button as={Link} to="/orders/new" variant="primary" size="sm"><i className="bi bi-plus-lg me-1" />New Order</Button>
          <Button as={Link} to="/orders/reports" variant="outline-primary" size="sm"><i className="bi bi-bar-chart-line me-1" />Reports</Button>
          <Button variant="outline-secondary" size="sm" onClick={exportRows}><i className="bi bi-download me-1" />Export CSV</Button>
        </div>
      </div>

      {error && <Alert variant="danger" dismissible onClose={() => setError('')} className="py-2 small">{error}</Alert>}
      {success && <Alert variant="success" dismissible onClose={() => setSuccess('')} className="py-2 small">{success}</Alert>}

      <Row className="g-2 mb-3">
        <Col xs={6} lg={3}><StatCard icon="bi-clipboard-check" color="primary" label="Total Orders" value={stats.total.toLocaleString()} /></Col>
        <Col xs={6} lg={3}><StatCard icon="bi-hourglass-split" color="warning" label="Pending" value={stats.pending.toLocaleString()} /></Col>
        <Col xs={6} lg={3}><StatCard icon="bi-gear" color="info" label="Processing" value={stats.processing.toLocaleString()} /></Col>
        <Col xs={6} lg={3}><StatCard icon="bi-check2-circle" color="success" label="Completed" value={stats.completed.toLocaleString()} sub={formatMoney(stats.completedValue)} /></Col>
      </Row>

      <Card>
        <Card.Body>
          <div className="d-flex flex-wrap gap-2 align-items-end mb-3">
            <div style={{ minWidth: 240, flex: '1 1 280px' }}>
              <Form.Label className="small fw-semibold mb-1">Search</Form.Label>
              <InputGroup size="sm">
                <InputGroup.Text><i className="bi bi-search" /></InputGroup.Text>
                <Form.Control
                  placeholder="Order ref, customer, phone or product..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </InputGroup>
            </div>
            <div>
              <Form.Label className="small fw-semibold mb-1">From</Form.Label>
              <Form.Control size="sm" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div>
              <Form.Label className="small fw-semibold mb-1">To</Form.Label>
              <Form.Control size="sm" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
            <div>
              <Form.Label className="small fw-semibold mb-1">Sort</Form.Label>
              <Form.Select size="sm" value={sort} onChange={(e) => setSort(e.target.value)}>
                <option value="createdAt_desc">Newest first</option>
                <option value="createdAt_asc">Oldest first</option>
                <option value="total_desc">Total (high)</option>
                <option value="balance_desc">Balance (high)</option>
                <option value="expectedDeliveryDate_asc">Expected delivery</option>
                <option value="customerName_asc">Customer (A–Z)</option>
              </Form.Select>
            </div>
            <Button size="sm" variant="light" className="border" onClick={clearFilters}><i className="bi bi-x-circle me-1" />Clear</Button>
          </div>

          <DataTable
            columns={columns}
            data={rows}
            loading={loading}
            page={page}
            pages={pages}
            total={total}
            onPageChange={setPage}
            emptyText={config.emptyText}
          />
        </Card.Body>
      </Card>

      <Modal show={Boolean(editOrder)} onHide={() => !editOrder || setEditOrder(null)} size="xl" centered scrollable backdrop="static">
        <Modal.Header closeButton><Modal.Title className="fs-6 fw-bold">Edit Order {editOrder?.orderNumber}</Modal.Title></Modal.Header>
        <Modal.Body>
          {editOrder && (
            <OrderForm
              mode="edit"
              order={editOrder}
              onCancel={() => setEditOrder(null)}
              onSaved={(updated, message) => { setEditOrder(null); setSuccess(message || `Order ${updated?.orderNumber || ''} updated.`); load() }}
            />
          )}
        </Modal.Body>
      </Modal>

      <OrderPaymentModal
        show={Boolean(payTarget)}
        order={payTarget}
        onClose={() => setPayTarget(null)}
        onSaved={(message) => { setSuccess(message); load() }}
      />

      <Modal show={Boolean(statusTarget)} onHide={() => !statusLoading && setStatusTarget(null)} centered>
        <Modal.Header closeButton={!statusLoading}><Modal.Title className="fs-6 fw-bold">Update Status — {statusTarget?.orderNumber}</Modal.Title></Modal.Header>
        <Modal.Body>
          {statusError && <Alert variant="danger" dismissible onClose={() => setStatusError('')} className="py-2 small">{statusError}</Alert>}
          <Form.Group className="mb-2">
            <Form.Label className="small fw-semibold">Current status</Form.Label>
            <div><StatusBadge value={statusTarget?.status} /></div>
          </Form.Group>
          <Form.Group className="mb-2">
            <Form.Label className="small fw-semibold">New status *</Form.Label>
            <Form.Select value={newStatus} onChange={(e) => setNewStatus(e.target.value)}>
              {availableOrderTransitions(statusTarget).map((status) => (
                <option key={status} value={status}>{status.replace(/_/g, ' ')}</option>
              ))}
            </Form.Select>
          </Form.Group>
          <Form.Group>
            <Form.Label className="small fw-semibold">Reason / note</Form.Label>
            <Form.Control as="textarea" rows={2} value={statusReason} onChange={(e) => setStatusReason(e.target.value)} placeholder="Optional but recommended for audit history" />
          </Form.Group>
          {newStatus === 'COMPLETED' && (
            <Alert variant="warning" className="py-2 small mt-2 mb-0">
              <i className="bi bi-exclamation-triangle me-1" />Completion is only possible after the order is fully paid and converted to a sale.
            </Alert>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="light" disabled={statusLoading} onClick={() => setStatusTarget(null)}>Cancel</Button>
          <Button variant="primary" disabled={statusLoading || !newStatus} onClick={saveStatus}>
            {statusLoading ? <><span className="spinner-border spinner-border-sm me-1" />Saving...</> : 'Update Status'}
          </Button>
        </Modal.Footer>
      </Modal>

      <ConfirmDialog
        show={Boolean(cancelTarget)}
        title={`Cancel ${cancelTarget?.orderNumber || 'order'}`}
        message="The order will be retained for audit. Only open orders can be cancelled; converted sales cannot."
        confirmLabel="Cancel Order"
        loading={cancelLoading}
        onClose={() => !cancelLoading && setCancelTarget(null)}
        onConfirm={confirmCancel}
      >
        <Form.Group>
          <Form.Label className="small fw-semibold">Cancellation reason (required)</Form.Label>
          <Form.Control as="textarea" rows={2} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="Why is this order being cancelled?" />
        </Form.Group>
      </ConfirmDialog>

      <ConfirmDialog
        show={Boolean(deleteTarget)}
        title={`Delete ${deleteTarget?.orderNumber || 'order'} permanently`}
        message="This reverses payments, loans and any linked sale. For audit integrity, cancelling is usually preferred."
        confirmLabel="Delete Permanently"
        loading={deleteLoading}
        onClose={() => !deleteLoading && setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />

      {config.key === 'cancelled' && (
        <div className="text-muted small mt-2"><i className="bi bi-info-circle me-1" />Cancelled orders are retained for audit and never hard-deleted automatically.</div>
      )}
      {config.key === 'processing' && (
        <div className="text-muted small mt-2"><i className="bi bi-info-circle me-1" />Includes confirmed, partially paid and paid orders awaiting completion.</div>
      )}
    </div>
  )
}
