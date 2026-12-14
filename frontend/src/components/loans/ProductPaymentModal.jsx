import { useEffect, useMemo, useState } from 'react'
import { Alert, Badge, Button, Col, Form, Modal, Row } from 'react-bootstrap'
import api, { getError } from '../../api/client'
import StatusBadge from '../common/StatusBadge'
import { formatMoney } from '../../context/LanguageContext'
import { EPS, formatDate, todayString } from '../../utils/loanUtils'

const newKey = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `pay-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

const statusAfter = (outstanding, amount) => {
  const remaining = Math.max(0, outstanding - amount)
  if (remaining <= EPS) return 'PAID'
  if (amount > EPS) return 'PARTIALLY_PAID'
  return 'UNPAID'
}

/**
 * Professional per-product repayment dialog.
 * Records money against one product debt only and never touches sibling products.
 */
export default function ProductPaymentModal({ show, target, onClose, onSaved }) {
  const [form, setForm] = useState({ amount: '', method: 'CASH', reference: '', notes: '', paymentDate: todayString() })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [idempotencyKey, setIdempotencyKey] = useState(newKey)

  const outstanding = Number(target?.outstandingBalance) || 0
  const originalDebt = Number(target?.originalDebt ?? target?.totalAmount) || 0
  const previouslyPaid = Number(target?.amountPaid) || 0
  const amount = Number(form.amount || 0)

  useEffect(() => {
    if (!show) return
    setForm({
      amount: outstanding > 0 ? String(outstanding) : '',
      method: 'CASH',
      reference: '',
      notes: '',
      paymentDate: todayString()
    })
    setError('')
    setIdempotencyKey(newKey())
  }, [show, target?.loanId, target?.itemIndex, outstanding])

  const remaining = useMemo(() => Math.max(0, outstanding - (Number.isFinite(amount) ? amount : 0)), [outstanding, amount])
  const nextStatus = statusAfter(outstanding, amount)
  const isFull = outstanding > 0 && amount >= outstanding - EPS

  const submit = async (event) => {
    event.preventDefault()
    if (!target?.loanId) return
    if (!amount || amount <= 0) return setError('Enter a payment amount greater than zero.')
    if (amount > outstanding + EPS) {
      return setError(`Amount cannot exceed the remaining balance of ${formatMoney(outstanding)}.`)
    }
    setSaving(true)
    setError('')
    try {
      const { data } = await api.post(`/loans/${target.loanId}/items/${target.itemIndex}/pay`, {
        amount,
        method: form.method,
        reference: form.reference || undefined,
        notes: form.notes || undefined,
        paymentDate: form.paymentDate || undefined,
        idempotencyKey
      })
      onSaved?.(data.message || `Payment of ${formatMoney(amount)} recorded for "${target.productName}".`, data.data)
      onClose?.()
    } catch (err) {
      setError(getError(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal show={show} onHide={() => !saving && onClose?.()} centered backdrop="static" size="lg">
      <Form onSubmit={submit}>
        <Modal.Header closeButton={!saving}>
          <Modal.Title className="fs-6 fw-bold">
            <i className="bi bi-cash-stack me-2 text-success" />
            Record Product Payment
          </Modal.Title>
        </Modal.Header>
        <Modal.Body>
          {error && <Alert variant="danger" dismissible onClose={() => setError('')} className="py-2 small">{error}</Alert>}

          <div className="rounded border bg-light p-3 mb-3">
            <Row className="g-2 small">
              <Col xs={12} md={6}>
                <div className="text-muted">Customer</div>
                <div className="fw-semibold">{target?.customerName || '—'}</div>
                {target?.customerPhone && <div className="text-muted">{target.customerPhone}</div>}
              </Col>
              <Col xs={12} md={6}>
                <div className="text-muted">Product</div>
                <div className="fw-semibold">{target?.productName || '—'}</div>
                <div className="text-muted">
                  {target?.productSku ? `SKU: ${target.productSku}` : `Loan: ${target?.loanNumber || '—'}`}
                </div>
              </Col>
            </Row>
            <hr className="my-2" />
            <Row className="g-2 text-center">
              <Col xs={6} md={3}>
                <div className="text-muted small">Original Debt</div>
                <div className="fw-semibold">{formatMoney(originalDebt)}</div>
              </Col>
              <Col xs={6} md={3}>
                <div className="text-muted small">Previously Paid</div>
                <div className="fw-semibold text-success">{formatMoney(previouslyPaid)}</div>
              </Col>
              <Col xs={6} md={3}>
                <div className="text-muted small">Current Outstanding</div>
                <div className="fw-semibold text-danger">{formatMoney(outstanding)}</div>
              </Col>
              <Col xs={6} md={3}>
                <div className="text-muted small">Borrowing Date</div>
                <div className="fw-semibold">{formatDate(target?.borrowedAt)}</div>
              </Col>
            </Row>
          </div>

          {outstanding <= EPS ? (
            <Alert variant="success" className="py-2 small mb-0">
              <i className="bi bi-check-circle me-1" />This product is already fully paid. No further payment is required.
            </Alert>
          ) : (
            <>
              <Row className="g-2">
                <Col xs={12} md={6}>
                  <Form.Group className="mb-2">
                    <Form.Label className="small fw-semibold">Payment Amount (RWF) *</Form.Label>
                    <Form.Control
                      type="number"
                      min="0.01"
                      step="0.01"
                      max={outstanding}
                      value={form.amount}
                      onChange={(e) => setForm({ ...form, amount: e.target.value })}
                      autoFocus
                      required
                    />
                    <div className="d-flex gap-2 mt-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline-success"
                        onClick={() => setForm({ ...form, amount: String(outstanding) })}
                      >
                        Pay full balance
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline-secondary"
                        onClick={() => setForm({ ...form, amount: String(Math.round(outstanding / 2)) })}
                      >
                        Half
                      </Button>
                    </div>
                  </Form.Group>
                </Col>
                <Col xs={12} md={6}>
                  <Form.Group className="mb-2">
                    <Form.Label className="small fw-semibold">Payment Method *</Form.Label>
                    <Form.Select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
                      <option value="CASH">Cash</option>
                      <option value="MOMO">MoMo</option>
                      <option value="BANK">Bank</option>
                    </Form.Select>
                  </Form.Group>
                  <Form.Group className="mb-2">
                    <Form.Label className="small fw-semibold">Payment Date</Form.Label>
                    <Form.Control
                      type="date"
                      value={form.paymentDate}
                      max={todayString()}
                      onChange={(e) => setForm({ ...form, paymentDate: e.target.value })}
                    />
                  </Form.Group>
                </Col>
              </Row>

              <Row className="g-2">
                <Col xs={12} md={6}>
                  <Form.Group className="mb-2">
                    <Form.Label className="small">
                      Transaction Reference {form.method === 'CASH' ? '(optional)' : ''}
                    </Form.Label>
                    <Form.Control
                      value={form.reference}
                      onChange={(e) => setForm({ ...form, reference: e.target.value })}
                      placeholder={form.method === 'MOMO' ? 'MoMo transaction ID' : form.method === 'BANK' ? 'Bank slip number' : 'Optional reference'}
                    />
                  </Form.Group>
                </Col>
                <Col xs={12} md={6}>
                  <Form.Group className="mb-2">
                    <Form.Label className="small">Notes</Form.Label>
                    <Form.Control
                      as="textarea"
                      rows={2}
                      value={form.notes}
                      onChange={(e) => setForm({ ...form, notes: e.target.value })}
                      placeholder="Optional note for this payment"
                    />
                  </Form.Group>
                </Col>
              </Row>

              <Alert variant={isFull ? 'success' : 'warning'} className="py-2 small mb-0">
                <div className="d-flex flex-wrap justify-content-between align-items-center gap-2">
                  <span>
                    <i className="bi bi-calculator me-1" />
                    Remaining after this payment: <strong>{formatMoney(remaining)}</strong>
                  </span>
                  <span className="d-flex align-items-center gap-2">
                    Status after payment: <StatusBadge value={nextStatus} />
                    {isFull && <Badge bg="success">Full settlement</Badge>}
                  </span>
                </div>
              </Alert>
            </>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="light" type="button" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="success" disabled={saving || outstanding <= EPS || !amount}>
            {saving ? <><span className="spinner-border spinner-border-sm me-1" />Saving...</> : <><i className="bi bi-check2-circle me-1" />Confirm Payment</>}
          </Button>
        </Modal.Footer>
      </Form>
    </Modal>
  )
}
