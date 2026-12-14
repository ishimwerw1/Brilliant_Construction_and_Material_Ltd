import { useEffect, useState } from 'react'
import { Alert, Button, Col, Modal, Row, Spinner, Table } from 'react-bootstrap'
import api, { getError } from '../../api/client'
import StatusBadge from '../common/StatusBadge'
import { formatMoney } from '../../context/LanguageContext'
import { EPS, formatDate, formatDateTime } from '../../utils/loanUtils'

/**
 * Read-only payment history for a single product debt.
 * Uses the same per-item endpoint that powers the detailed loan screens so the
 * rows always match the money recorded against that product.
 */
export default function ProductHistoryModal({ show, target, onClose, onPay }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const loanId = target?.loanId
  const itemIndex = target?.itemIndex

  useEffect(() => {
    if (!show || !loanId || itemIndex === undefined || itemIndex === null) return
    let cancelled = false
    setData(null)
    setError('')
    setLoading(true)
    api.get(`/loans/${loanId}/items/${itemIndex}`)
      .then((res) => { if (!cancelled) setData(res.data.data) })
      .catch((err) => { if (!cancelled) setError(getError(err)) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [show, loanId, itemIndex])

  const item = data?.item || target || {}
  const payments = data?.payments || []
  const outstanding = Number(item.outstandingBalance) || 0
  const paid = Number(item.amountPaid) || 0
  const original = Number(item.totalAmount) || (Number(item.quantity) * Number(item.unitPrice)) || 0

  return (
    <Modal show={show} onHide={onClose} size="lg" centered scrollable>
      <Modal.Header closeButton>
        <Modal.Title className="fs-6 fw-bold">
          <i className="bi bi-clock-history me-2 text-success" />
          Payment History — {item.productName || 'Product'}
        </Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {error && <Alert variant="danger" className="py-2 small">{error}</Alert>}

        <div className="rounded border bg-light p-3 mb-3">
          <Row className="g-2 text-center small">
            <Col xs={6} md={3}>
              <div className="text-muted">Original Debt</div>
              <div className="fw-semibold">{formatMoney(original)}</div>
            </Col>
            <Col xs={6} md={3}>
              <div className="text-muted">Total Paid</div>
              <div className="fw-semibold text-success">{formatMoney(paid)}</div>
            </Col>
            <Col xs={6} md={3}>
              <div className="text-muted">Outstanding</div>
              <div className={`fw-semibold ${outstanding > EPS ? 'text-danger' : 'text-success'}`}>{formatMoney(outstanding)}</div>
            </Col>
            <Col xs={6} md={3}>
              <div className="text-muted">Borrowed On</div>
              <div className="fw-semibold">{formatDate(item.borrowedAt || data?.loan?.createdAt)}</div>
            </Col>
          </Row>
          <hr className="my-2" />
          <div className="d-flex flex-wrap justify-content-between gap-2 small text-muted">
            <span>
              <strong className="text-dark">{target?.customerName || data?.loan?.customerName || '—'}</strong>
              {target?.customerPhone ? ` · ${target.customerPhone}` : ''}
            </span>
            <span>
              Loan <code>{data?.loan?.loanNumber || target?.loanNumber || '—'}</code>
              {item.productSku ? ` · SKU ${item.productSku}` : ''}
            </span>
            <span>Status <StatusBadge value={item.status || 'UNPAID'} /></span>
          </div>
        </div>

        {loading ? (
          <div className="text-center py-4 text-muted">
            <Spinner size="sm" className="me-2" />Loading payment history...
          </div>
        ) : (
          <div className="table-responsive">
            <Table size="sm" hover bordered className="mb-0 align-middle">
              <thead>
                <tr>
                  <th>Payment Ref</th>
                  <th>Payment Date</th>
                  <th className="text-end">Amount</th>
                  <th>Method</th>
                  <th>Recorded By</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {payments.length === 0 && (
                  <tr>
                    <td colSpan={6} className="text-center text-muted py-4">
                      No payments have been recorded for this product yet.
                    </td>
                  </tr>
                )}
                {payments.map((p) => (
                  <tr key={p._id}>
                    <td className="small fw-semibold">{p.paymentNumber}</td>
                    <td className="small" title={formatDateTime(p.createdAt)}>{formatDateTime(p.paymentDate || p.createdAt)}</td>
                    <td className="text-end small fw-semibold text-success">{formatMoney(p.amount)}</td>
                    <td className="small"><StatusBadge value={p.method} /></td>
                    <td className="small">{p.receivedBy?.fullName || '—'}</td>
                    <td className="small text-muted">{p.notes || p.reference || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        )}
      </Modal.Body>
      <Modal.Footer>
        {onPay && outstanding > EPS && (
          <Button variant="success" size="sm" onClick={() => onPay(target)}>
            <i className="bi bi-cash-stack me-1" />Record Payment
          </Button>
        )}
        <Button variant="light" onClick={onClose}>Close</Button>
      </Modal.Footer>
    </Modal>
  )
}
