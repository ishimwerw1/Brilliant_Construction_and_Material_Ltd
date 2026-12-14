import { useCallback, useEffect, useState } from 'react'
import { Card, Row, Col, Table, Button, Alert, Modal, Form } from 'react-bootstrap'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import api, { getError } from '../../api/client'
import Loading from '../../components/common/Loading'
import StatusBadge from '../../components/common/StatusBadge'
import ConfirmDialog from '../../components/common/ConfirmDialog'
import OrderForm from '../../components/orders/OrderForm'
import OrderPaymentModal from '../../components/orders/OrderPaymentModal'
import { formatMoney } from '../../context/LanguageContext'
import { useAuth } from '../../context/AuthContext'
import { printOrder } from '../../utils/orderPrint'
import {
  availableOrderTransitions,
  canEditOrder,
  formatDate,
  formatDateTime,
  orderPaymentStatus,
  orderTotalQuantity
} from '../../utils/orderUtils'

export default function OrderDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const { hasPermission } = useAuth()

  const [data, setData] = useState(null)
  const [settings, setSettings] = useState({})
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(location.state?.flash || '')
  const [showEdit, setShowEdit] = useState(false)
  const [showPay, setShowPay] = useState(false)
  const [showStatus, setShowStatus] = useState(false)
  const [newStatus, setNewStatus] = useState('')
  const [statusReason, setStatusReason] = useState('')
  const [statusError, setStatusError] = useState('')
  const [statusLoading, setStatusLoading] = useState(false)
  const [showCancel, setShowCancel] = useState(false)
  const [cancelReason, setCancelReason] = useState('')
  const [cancelLoading, setCancelLoading] = useState(false)
  const [showDelete, setShowDelete] = useState(false)
  const [deleteLoading, setDeleteLoading] = useState(false)

  const canPay = hasPermission('orders.pay') || hasPermission('payments.create')
  const canUpdate = hasPermission('orders.update')
  const canCancel = hasPermission('orders.cancel')
  const canDelete = hasPermission('orders.delete')

  const load = useCallback(async () => {
    try {
      const { data: res } = await api.get(`/orders/${id}`)
      setData(res.data)
    } catch (err) {
      setError(getError(err))
      navigate('/orders')
    }
  }, [id, navigate])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    api.get('/settings').then(({ data: res }) => setSettings(res.data.settings || {})).catch(() => {})
  }, [])

  if (!data) return <Loading full />
  const { order, payments } = data
  const closed = ['COMPLETED', 'CANCELLED'].includes(order.status)
  const balance = Number(order.balance) || 0

  const openStatus = () => {
    const transitions = availableOrderTransitions(order)
    setNewStatus(transitions[0] || '')
    setStatusReason('')
    setStatusError('')
    setShowStatus(true)
  }

  const saveStatus = async () => {
    if (!newStatus) return
    setStatusLoading(true)
    setStatusError('')
    try {
      const { data: res } = await api.put(`/orders/${order._id}/status`, { status: newStatus, reason: statusReason || undefined })
      setSuccess(res.message || 'Order status updated.')
      setShowStatus(false)
      load()
    } catch (err) {
      setStatusError(getError(err))
    } finally {
      setStatusLoading(false)
    }
  }

  const confirmCancel = async () => {
    if (!cancelReason.trim()) return
    setCancelLoading(true)
    try {
      const { data: res } = await api.put(`/orders/${order._id}/cancel`, { reason: cancelReason.trim() })
      setSuccess(res.message || 'Order cancelled.')
      setShowCancel(false)
      setCancelReason('')
      load()
    } catch (err) {
      setError(getError(err))
      setShowCancel(false)
    } finally {
      setCancelLoading(false)
    }
  }

  const confirmDelete = async () => {
    setDeleteLoading(true)
    try {
      const { data: res } = await api.delete(`/orders/${order._id}`)
      navigate('/orders', { state: { flash: res.message } })
    } catch (err) {
      setError(getError(err))
      setShowDelete(false)
    } finally {
      setDeleteLoading(false)
    }
  }

  const convertToSale = async () => {
    try {
      const { data: res } = await api.post(`/orders/${order._id}/fulfill`, {})
      setSuccess(res.message || 'Order converted to sale.')
      load()
    } catch (err) {
      setError(getError(err))
    }
  }

  const history = [...(order.statusHistory || [])].sort(
    (a, b) => new Date(b.changedAt || 0) - new Date(a.changedAt || 0)
  )

  return (
    <div>
      <div className="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-3">
        <div>
          <h4 className="fw-bold mb-1" style={{ color: '#0d3b66' }}>
            <i className="bi bi-clipboard-check me-2" />{order.orderNumber}
            <span className="ms-2"><StatusBadge value={order.status} /></span>
            <span className="ms-1"><StatusBadge value={orderPaymentStatus(order)} /></span>
          </h4>
          <small className="text-muted">Created {formatDateTime(order.createdAt)} by {order.createdBy?.fullName || '—'}</small>
        </div>
        <div className="d-flex gap-2 flex-wrap">
          <Button variant="light" className="border" size="sm" onClick={() => navigate('/orders')}><i className="bi bi-arrow-left me-1" />Back</Button>
          {canUpdate && canEditOrder(order) && (
            <Button variant="outline-primary" size="sm" onClick={() => setShowEdit(true)}><i className="bi bi-pencil-square me-1" />Edit</Button>
          )}
          {canUpdate && !closed && (
            <Button variant="outline-primary" size="sm" onClick={openStatus}><i className="bi bi-arrow-repeat me-1" />Update Status</Button>
          )}
          {canPay && !closed && !order.sale && balance > 0.001 && (
            <Button variant="success" size="sm" onClick={() => setShowPay(true)}><i className="bi bi-cash-stack me-1" />Record Payment</Button>
          )}
          {!closed && !order.sale && balance <= 0.001 && (
            <Button variant="success" size="sm" onClick={convertToSale}><i className="bi bi-arrow-right-circle me-1" />Convert to Sale</Button>
          )}
          <Button variant="outline-secondary" size="sm" onClick={() => printOrder(order, settings)}><i className="bi bi-printer me-1" />Print / PDF</Button>
          {canCancel && !closed && (
            <Button variant="outline-danger" size="sm" onClick={() => { setCancelReason(''); setShowCancel(true) }}><i className="bi bi-x-circle me-1" />Cancel</Button>
          )}
          {canDelete && (
            <Button variant="outline-danger" size="sm" className="border" onClick={() => setShowDelete(true)}><i className="bi bi-trash me-1" />Delete</Button>
          )}
        </div>
      </div>

      {error && <Alert variant="danger" dismissible onClose={() => setError('')} className="py-2 small">{error}</Alert>}
      {success && <Alert variant="success" dismissible onClose={() => setSuccess('')} className="py-2 small">{success}</Alert>}

      <Row className="g-3 mb-3">
        <Col xs={6} lg={3}><Card body className="text-center"><div className="text-muted small">Order Total</div><div className="fs-5 fw-bold text-primary">{formatMoney(order.total)}</div></Card></Col>
        <Col xs={6} lg={3}><Card body className="text-center"><div className="text-muted small">Amount Paid</div><div className="fs-5 fw-bold text-success">{formatMoney(order.amountPaid)}</div></Card></Col>
        <Col xs={6} lg={3}><Card body className="text-center"><div className="text-muted small">Balance</div><div className={`fs-5 fw-bold ${balance > 0 ? 'text-danger' : 'text-success'}`}>{formatMoney(balance)}</div></Card></Col>
        <Col xs={6} lg={3}><Card body className="text-center"><div className="text-muted small">Total Quantity</div><div className="fs-5 fw-bold">{orderTotalQuantity(order)}</div></Card></Col>
      </Row>

      <Row className="g-3">
        <Col lg={8}>
          <Card className="mb-3">
            <Card.Header className="bg-white fw-semibold small"><i className="bi bi-box-seam me-2 text-primary" />Products ({order.items?.length || 0})</Card.Header>
            <Table size="sm" responsive className="mb-0 align-middle">
              <thead><tr><th>Product</th><th className="text-center">Qty</th><th className="text-end">Unit Price</th><th className="text-end">Subtotal</th></tr></thead>
              <tbody>
                {(order.items || []).map((item, index) => (
                  <tr key={`${item.product}-${index}`}>
                    <td className="small"><div className="fw-semibold">{item.productName}</div><div className="text-muted" style={{ fontSize: '0.7rem' }}>{item.sku || ''}</div></td>
                    <td className="text-center small">{item.quantity}</td>
                    <td className="text-end small">{formatMoney(item.unitPrice)}</td>
                    <td className="text-end small fw-semibold">{formatMoney((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0))}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr><td colSpan={3} className="text-end small text-muted">Subtotal</td><td className="text-end small">{formatMoney(order.subtotal)}</td></tr>
                {Number(order.discount) > 0 && <tr><td colSpan={3} className="text-end small text-muted">Discount</td><td className="text-end small text-danger">- {formatMoney(order.discount)}</td></tr>}
                <tr className="table-light"><td colSpan={3} className="text-end fw-semibold">Total</td><td className="text-end fw-bold text-primary">{formatMoney(order.total)}</td></tr>
              </tfoot>
            </Table>
          </Card>

          <Card className="mb-3">
            <Card.Header className="bg-white fw-semibold small"><i className="bi bi-wallet2 me-2 text-success" />Payment History ({payments.length})</Card.Header>
            <Table size="sm" hover responsive className="mb-0 align-middle">
              <thead><tr><th>Receipt #</th><th>Date</th><th className="text-end">Amount</th><th>Method</th><th>Reference</th><th>Recorded By</th></tr></thead>
              <tbody>
                {payments.length === 0 ? (
                  <tr><td colSpan={6} className="text-center text-muted py-4">No payments recorded yet.</td></tr>
                ) : payments.map((payment) => (
                  <tr key={payment._id}>
                    <td className="small fw-semibold">{payment.paymentNumber}</td>
                    <td className="small">{formatDateTime(payment.createdAt)}</td>
                    <td className="text-end small fw-semibold text-success">{formatMoney(payment.amount)}</td>
                    <td><StatusBadge value={payment.method} /></td>
                    <td className="small">{payment.reference || '—'}</td>
                    <td className="small">{payment.receivedBy?.fullName || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>

          <Card>
            <Card.Header className="bg-white fw-semibold small"><i className="bi bi-clock-history me-2 text-primary" />Status History ({history.length})</Card.Header>
            <Card.Body className="py-2">
              {history.length === 0 ? (
                <div className="text-muted small py-2">No status history recorded.</div>
              ) : (
                <div className="order-timeline">
                  {history.map((entry, index) => (
                    <div key={index} className="order-timeline__item">
                      <div className="order-timeline__dot" />
                      <div className="small">
                        <div>
                          {entry.from ? <><StatusBadge value={entry.from} /><i className="bi bi-arrow-right mx-1" /></> : null}
                          <StatusBadge value={entry.to} />
                          <span className="text-muted ms-2">{formatDateTime(entry.changedAt)}</span>
                        </div>
                        <div className="text-muted">
                          {entry.changedBy?.fullName || 'System'}{entry.reason ? ` — ${entry.reason}` : ''}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card.Body>
          </Card>
        </Col>

        <Col lg={4}>
          <Card className="mb-3">
            <Card.Header className="bg-white fw-semibold small">Customer</Card.Header>
            <Card.Body className="py-2">
              <div className="fw-semibold">{order.customerName || order.customer?.name || '—'}</div>
              <div className="small text-muted">{order.customerPhone || order.customer?.phone || '—'}</div>
              {order.customer?.email && <div className="small text-muted">{order.customer.email}</div>}
              {order.customer?.address && <div className="small text-muted">{order.customer.address}</div>}
              {order.customer?._id && <Link to={`/customers/${order.customer._id}`} className="small text-decoration-none">View customer <i className="bi bi-arrow-right" /></Link>}
            </Card.Body>
          </Card>

          <Card className="mb-3">
            <Card.Header className="bg-white fw-semibold small">Order Information</Card.Header>
            <Card.Body className="py-1">
              <div className="d-flex justify-content-between border-bottom py-2"><span className="text-muted small">Order Date</span><span className="small">{formatDate(order.createdAt)}</span></div>
              <div className="d-flex justify-content-between border-bottom py-2"><span className="text-muted small">Expected Delivery</span><span className="small">{formatDate(order.expectedDeliveryDate)}</span></div>
              <div className="d-flex justify-content-between border-bottom py-2"><span className="text-muted small">Payment Method</span><span className="small">{order.paymentMethod || '—'}</span></div>
              <div className="d-flex justify-content-between border-bottom py-2"><span className="text-muted small">Linked Sale</span><span className="small">{order.sale?._id ? <Link to={`/sales/${order.sale._id}`}>{order.sale.saleNumber || 'View sale'}</Link> : '—'}</span></div>
              <div className="d-flex justify-content-between py-2"><span className="text-muted small">Completed</span><span className="small">{formatDateTime(order.completedAt)}</span></div>
              {order.cancelledAt && <div className="d-flex justify-content-between border-top py-2"><span className="text-muted small">Cancelled</span><span className="small text-danger">{formatDateTime(order.cancelledAt)}</span></div>}
              {order.cancelReason && <div className="small text-muted py-2 border-top"><i className="bi bi-info-circle me-1" />{order.cancelReason}</div>}
              {order.notes && <div className="small text-muted py-2 border-top"><strong>Notes:</strong> {order.notes}</div>}
            </Card.Body>
          </Card>

          <Card>
            <Card.Header className="bg-white fw-semibold small">Workflow</Card.Header>
            <Card.Body className="py-2 small">
              <div className="d-flex justify-content-between py-1"><span className="text-muted">Payment status</span><StatusBadge value={orderPaymentStatus(order)} /></div>
              <div className="d-flex justify-content-between py-1"><span className="text-muted">Order status</span><StatusBadge value={order.status} /></div>
              {!order.sale && !closed && (
                <Alert variant="info" className="py-2 small mt-2 mb-0">
                  <i className="bi bi-info-circle me-1" />Stock is only deducted when the order is converted to a sale.
                </Alert>
              )}
              {order.sale && (
                <Alert variant="success" className="py-2 small mt-2 mb-0">
                  <i className="bi bi-check-circle me-1" />Converted to a sale. Stock has been deducted exactly once.
                </Alert>
              )}
            </Card.Body>
          </Card>
        </Col>
      </Row>

      <Modal show={showEdit} onHide={() => setShowEdit(false)} size="xl" centered scrollable backdrop="static">
        <Modal.Header closeButton><Modal.Title className="fs-6 fw-bold">Edit Order {order.orderNumber}</Modal.Title></Modal.Header>
        <Modal.Body>
          <OrderForm
            mode="edit"
            order={order}
            onCancel={() => setShowEdit(false)}
            onSaved={(updated, message) => { setShowEdit(false); setSuccess(message || 'Order updated.'); load() }}
          />
        </Modal.Body>
      </Modal>

      <OrderPaymentModal show={showPay} order={order} onClose={() => setShowPay(false)} onSaved={(message) => { setSuccess(message); load() }} />

      <Modal show={showStatus} onHide={() => !statusLoading && setShowStatus(false)} centered>
        <Modal.Header closeButton={!statusLoading}><Modal.Title className="fs-6 fw-bold">Update Status — {order.orderNumber}</Modal.Title></Modal.Header>
        <Modal.Body>
          {statusError && <Alert variant="danger" dismissible onClose={() => setStatusError('')} className="py-2 small">{statusError}</Alert>}
          <Form.Group className="mb-2">
            <Form.Label className="small fw-semibold">New status *</Form.Label>
            <Form.Select value={newStatus} onChange={(e) => setNewStatus(e.target.value)}>
              {availableOrderTransitions(order).map((status) => <option key={status} value={status}>{status.replace(/_/g, ' ')}</option>)}
            </Form.Select>
          </Form.Group>
          <Form.Group>
            <Form.Label className="small fw-semibold">Reason / note</Form.Label>
            <Form.Control as="textarea" rows={2} value={statusReason} onChange={(e) => setStatusReason(e.target.value)} />
          </Form.Group>
          {newStatus === 'COMPLETED' && (
            <Alert variant="warning" className="py-2 small mt-2 mb-0"><i className="bi bi-exclamation-triangle me-1" />Complete the full payment first so the order is converted to a sale.</Alert>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="light" disabled={statusLoading} onClick={() => setShowStatus(false)}>Cancel</Button>
          <Button variant="primary" disabled={statusLoading || !newStatus} onClick={saveStatus}>
            {statusLoading ? <><span className="spinner-border spinner-border-sm me-1" />Saving...</> : 'Update Status'}
          </Button>
        </Modal.Footer>
      </Modal>

      <ConfirmDialog
        show={showCancel}
        title={`Cancel ${order.orderNumber}`}
        message="The order is retained for audit. Outstanding balances linked to this order are reversed."
        confirmLabel="Cancel Order"
        loading={cancelLoading}
        onClose={() => !cancelLoading && setShowCancel(false)}
        onConfirm={confirmCancel}
      >
        <Form.Group>
          <Form.Label className="small fw-semibold">Cancellation reason (required)</Form.Label>
          <Form.Control as="textarea" rows={2} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
        </Form.Group>
      </ConfirmDialog>

      <ConfirmDialog
        show={showDelete}
        title={`Delete ${order.orderNumber} permanently`}
        message="This reverses payments, loans and any linked sale. Cancelling is usually safer for audit."
        confirmLabel="Delete Permanently"
        loading={deleteLoading}
        onClose={() => !deleteLoading && setShowDelete(false)}
        onConfirm={confirmDelete}
      />
    </div>
  )
}
