import { useState } from 'react'
import { Modal, Alert, Table, Spinner, Row, Col, Card, Button, Form } from 'react-bootstrap'
import api, { getError } from '../../api/client'
import StatusBadge from '../common/StatusBadge'
import MoreMenu from '../common/MoreMenu'
import { formatMoney } from '../../context/LanguageContext'
import { formatDateTime, todayString } from '../../utils/loanUtils'

const newKey = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  return `pay-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export default function LoanItemActions({ loan, item, itemIndex, canRepay, canRemove, onPay, onEdit, onRemove, onRecorded }) {
  const [showDetails, setShowDetails] = useState(false)
  const [details, setDetails] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const [showMark, setShowMark] = useState(false)
  const [savingMark, setSavingMark] = useState(false)
  const [markError, setMarkError] = useState('')
  const [payLoading, setPayLoading] = useState(false)
  const [payAmount, setPayAmount] = useState(0)
  const [payDate, setPayDate] = useState(todayString())
  const [idempotencyKey, setIdempotencyKey] = useState(newKey)

  const itemTotal = Number(item.totalAmount) || (Number(item.quantity) * Number(item.unitPrice)) || 0
  const itemStatus = item.status || 'UNPAID'
  const notPayable = itemStatus === 'PAID' || itemStatus === 'REMOVED'

  const openDetails = async () => {
    setDetails(null)
    setError('')
    setLoading(true)
    setShowDetails(true)
    try {
      const { data } = await api.get(`/loans/${String(loan._id)}/items/${itemIndex}`)
      setDetails(data.data)
    } catch (err) {
      setError(getError(err))
    } finally {
      setLoading(false)
    }
  }

  const markPaid = async () => {
    if (!payAmount || payAmount <= 0) return
    setSavingMark(true)
    setMarkError('')
    try {
      const { data } = await api.post(`/loans/${String(loan._id)}/items/${itemIndex}/pay`, {
        amount: payAmount,
        method: 'CASH',
        paymentDate: payDate || undefined,
        idempotencyKey,
        notes: 'Marked as fully paid (single product)'
      })
      setShowMark(false)
      onRecorded?.(
        `"${item.productName}" marked as fully paid. Remaining loan debt: ${formatMoney(data.data.loan.outstandingBalance)}.`
      )
    } catch (err) {
      setMarkError(getError(err))
    } finally {
      setSavingMark(false)
    }
  }

  const openPay = async () => {
    setMarkError('')
    setShowMark(true)
    setPayLoading(true)
    setPayAmount(0)
    setPayDate(todayString())
    setIdempotencyKey(newKey())
    try {
      const { data } = await api.get(`/loans/${String(loan._id)}/items/${itemIndex}`)
      setPayAmount(Math.max(0, Number(data.data.item.outstandingBalance) || 0))
    } catch (err) {
      setMarkError(getError(err))
    } finally {
      setPayLoading(false)
    }
  }

  const items = [
    { key: 'details', icon: 'bi-eye text-primary', label: 'View Details & History', onClick: openDetails },
    canRepay && !notPayable && { key: 'pay', icon: 'bi-check2-circle text-success', label: 'Pay product', onClick: openPay },
    canRepay && !notPayable && { key: 'partial', icon: 'bi-cash-stack text-success', label: 'Record partial payment', onClick: () => onPay(loan, item, itemIndex) },
    { key: 'edit', icon: 'bi-pencil text-warning', label: 'Edit Product', onClick: () => onEdit(loan, item, itemIndex) },
    canRemove && itemStatus !== 'REMOVED'
      && { key: 'remove', icon: 'bi-x-circle', label: 'Remove / Cancel Item', danger: true, onClick: () => onRemove(loan, item, itemIndex) }
  ].filter(Boolean)

  return (
    <>
      <MoreMenu header={item.productName} items={items} />

      <Modal show={showDetails} onHide={() => setShowDetails(false)} size="lg" centered scrollable className="loan-detail-modal">
        <Modal.Header closeButton>
          <Modal.Title className="fs-6 fw-bold">
            {item.productName} <span className="text-muted fw-normal">— Loan {details?.loan?.loanNumber || loan.loanNumber}</span>
          </Modal.Title>
        </Modal.Header>
        <Modal.Body className="px-4">
          {error && <Alert variant="danger" className="py-2 small">{error}</Alert>}
          {loading && (
            <div className="text-center py-4 text-muted">
              <Spinner size="sm" className="me-2" />Loading item details...
            </div>
          )}

          {details && (
            <>
              <Row className="g-2 mb-3">
                <Col xs={6} md={3}><Card body className="p-2 text-center"><div className="text-muted small">Qty</div><div className="fw-bold">{details.item.quantity}</div></Card></Col>
                <Col xs={6} md={3}><Card body className="p-2 text-center"><div className="text-muted small">Amount</div><div className="fw-bold">{formatMoney(itemTotal)}</div></Card></Col>
                <Col xs={6} md={3}><Card body className="p-2 text-center"><div className="text-muted small">Paid</div><div className="fw-bold text-success">{formatMoney(Number(details.item.amountPaid) || 0)}</div></Card></Col>
                <Col xs={6} md={3}><Card body className="p-2 text-center"><div className="text-muted small">Remaining</div><div className={`fw-bold ${Number(details.item.outstandingBalance) > 0 ? 'text-danger' : 'text-success'}`}>{formatMoney(Number(details.item.outstandingBalance) || 0)}</div></Card></Col>
              </Row>

              <div className="d-flex justify-content-between align-items-center mb-2">
                <h6 className="fw-semibold mb-0" style={{ color: '#0d3b66' }}>Payment History</h6>
                <StatusBadge value={details.item.status} />
              </div>
              <div style={{ maxHeight: 320, overflowY: 'auto' }}>
                <Table size="sm" hover responsive bordered className="mb-0 align-middle">
                  <thead>
                    <tr>
                      <th>Receipt #</th>
                      <th>Payment Date</th>
                      <th className="text-end">Amount</th>
                      <th>Method</th>
                      <th>Ref</th>
                      <th>Received By</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(details.payments || []).length === 0 && (
                      <tr><td colSpan={6} className="text-center text-muted py-3">No payments recorded for this product.</td></tr>
                    )}
                    {(details.payments || []).map((p) => (
                      <tr key={p._id}>
                        <td className="small fw-semibold">{p.paymentNumber}</td>
                        <td className="small" title={`Recorded ${formatDateTime(p.createdAt)}`}>{formatDateTime(p.paymentDate || p.createdAt)}</td>
                        <td className="text-end small fw-semibold text-success">{formatMoney(p.amount)}</td>
                        <td className="small"><StatusBadge value={p.method} /></td>
                        <td className="small">{p.reference || '-'}</td>
                        <td className="small">{p.receivedBy?.fullName || '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            </>
          )}
        </Modal.Body>
      </Modal>

      <Modal show={showMark} onHide={() => !savingMark && !payLoading && setShowMark(false)} centered backdrop="static">
        <Modal.Header closeButton={!savingMark && !payLoading}>
          <Modal.Title className="fs-6 fw-bold">Pay Product — "{item.productName}"</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          {markError && <Alert variant="danger" dismissible onClose={() => setMarkError('')} className="py-2 small">{markError}</Alert>}
          {!payLoading && payAmount > 0 && (
            <Form.Group className="mb-2">
              <Form.Label className="small fw-semibold">Payment Date</Form.Label>
              <Form.Control type="date" max={todayString()} value={payDate} onChange={(e) => setPayDate(e.target.value)} />
            </Form.Group>
          )}
          {payLoading ? (
            <div className="text-center py-4 text-muted">
              <Spinner size="sm" className="me-2" />Checking this product's outstanding balance...
            </div>
          ) : payAmount <= 0 ? (
            <Alert variant="info" className="py-2 small">
              This product has no remaining balance on the loan — it is already fully paid.
            </Alert>
          ) : (
            <Alert variant="info" className="py-2 small">
              Records a payment of <strong>{formatMoney(payAmount)}</strong> for this product only.
              Its status will change to <strong>paid</strong> and the loan's total debt will drop by that amount.
              All other products on the loan stay unpaid.
            </Alert>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="light" type="button" disabled={savingMark || payLoading} onClick={() => setShowMark(false)}>Cancel</Button>
          <Button type="submit" variant="success" disabled={savingMark || payLoading || payAmount <= 0} onClick={markPaid}>
            {savingMark ? <><Spinner size="sm" className="me-1" />Saving...</> : <><i className="bi bi-check2-circle me-1" />Pay {formatMoney(payAmount)}</>}
          </Button>
        </Modal.Footer>
      </Modal>
    </>
  )
}