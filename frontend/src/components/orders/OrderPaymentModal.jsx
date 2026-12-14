import { useEffect, useState } from 'react'
import { Modal, Form, Button, Alert } from 'react-bootstrap'
import api, { getError } from '../../api/client'
import { formatMoney } from '../../context/LanguageContext'
import { EPS } from '../../utils/orderUtils'

export default function OrderPaymentModal({ show, order, onClose, onSaved }) {
  const [form, setForm] = useState({ amount: '', method: 'CASH', reference: '', notes: '' })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const balance = Number(order?.balance) || 0
  const closed = !order || ['CANCELLED', 'COMPLETED'].includes(order.status) || Boolean(order.sale)

  useEffect(() => {
    if (!show) return
    setForm({ amount: balance > 0 ? String(balance) : '', method: 'CASH', reference: '', notes: '' })
    setError('')
  }, [show, order?._id, balance])

  const submit = async (event) => {
    event.preventDefault()
    const amount = Number(form.amount)
    if (!amount || amount <= 0) return setError('Enter a payment amount greater than zero.')
    if (amount > balance + EPS) return setError(`Amount cannot exceed the outstanding balance of ${formatMoney(balance)}.`)
    setSaving(true)
    setError('')
    try {
      const { data } = await api.post(`/orders/${order._id}/pay`, {
        amount,
        method: form.method,
        reference: form.reference || undefined,
        notes: form.notes || undefined
      })
      onSaved?.(data.message || `Payment of ${formatMoney(amount)} recorded.`, data.data?.order)
      onClose()
    } catch (err) {
      setError(getError(err))
    } finally {
      setSaving(false)
    }
  }

  const projected = Math.max(0, balance - (Number(form.amount) || 0))

  return (
    <Modal show={show} onHide={() => !saving && onClose()} centered backdrop="static">
      <Form onSubmit={submit}>
        <Modal.Header closeButton={!saving}>
          <Modal.Title className="fs-6 fw-bold">
            <i className="bi bi-cash-stack me-2 text-success" />
            Record Order Payment {order ? `— ${order.orderNumber}` : ''}
          </Modal.Title>
        </Modal.Header>
        <Modal.Body>
          {error && <Alert variant="danger" dismissible onClose={() => setError('')} className="py-2 small">{error}</Alert>}
          {order && (
            <Alert variant="info" className="py-2 small">
              <div className="d-flex justify-content-between"><span>Customer</span><strong>{order.customerName || order.customer?.name}</strong></div>
              <div className="d-flex justify-content-between"><span>Order total</span><strong>{formatMoney(order.total)}</strong></div>
              <div className="d-flex justify-content-between"><span>Outstanding balance</span><strong className="text-danger">{formatMoney(balance)}</strong></div>
            </Alert>
          )}
          {closed ? (
            <Alert variant="success" className="py-2 small mb-0">
              <i className="bi bi-check-circle me-1" />This order has no outstanding balance and cannot receive another payment.
            </Alert>
          ) : (
            <>
              <Form.Group className="mb-3">
                <Form.Label className="small fw-semibold">Payment Amount (RWF) *</Form.Label>
                <Form.Control
                  type="number"
                  min="1"
                  step="0.01"
                  max={balance}
                  value={form.amount}
                  onChange={(e) => setForm({ ...form, amount: e.target.value })}
                  autoFocus
                  required
                />
              </Form.Group>
              <Form.Group className="mb-3">
                <Form.Label className="small fw-semibold">Payment Method *</Form.Label>
                <Form.Select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value })}>
                  <option value="CASH">Cash</option>
                  <option value="MOMO">MoMo</option>
                  <option value="BANK">Bank</option>
                </Form.Select>
              </Form.Group>
              {(form.method === 'MOMO' || form.method === 'BANK') && (
                <Form.Group className="mb-3">
                  <Form.Label className="small fw-semibold">Transaction Reference</Form.Label>
                  <Form.Control value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
                </Form.Group>
              )}
              <Form.Group>
                <Form.Label className="small">Notes</Form.Label>
                <Form.Control as="textarea" rows={2} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
              </Form.Group>
              {projected <= EPS && (
                <Alert variant="success" className="py-2 small mt-3 mb-0">
                  <i className="bi bi-arrow-right-circle me-1" />This payment settles the order and converts it into a completed sale.
                </Alert>
              )}
            </>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="light" type="button" disabled={saving} onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="success" disabled={saving || closed || !form.amount}>
            {saving ? <><span className="spinner-border spinner-border-sm me-1" />Saving...</> : 'Record Payment'}
          </Button>
        </Modal.Footer>
      </Form>
    </Modal>
  )
}
