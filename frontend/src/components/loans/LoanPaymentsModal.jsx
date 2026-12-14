import { useEffect, useState } from 'react'
import { Modal, Table, Alert, Button } from 'react-bootstrap'
import { Link } from 'react-router-dom'
import api, { getError } from '../../api/client'
import StatusBadge from '../common/StatusBadge'
import { formatMoney } from '../../context/LanguageContext'
import { formatDateTime } from '../../utils/loanUtils'

export default function LoanPaymentsModal({ show, loan, onClose }) {
  const [payments, setPayments] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!show || !loan?._id) return undefined
    let cancelled = false
    setLoading(true)
    setError('')
    api.get(`/loans/${loan._id}`)
      .then(({ data }) => { if (!cancelled) setPayments(data.data.payments || []) })
      .catch((err) => { if (!cancelled) setError(getError(err)) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [show, loan?._id])

  const total = payments.reduce((sum, payment) => sum + (Number(payment.amount) || 0), 0)

  return (
    <Modal show={show} onHide={onClose} centered size="lg" scrollable>
      <Modal.Header closeButton>
        <Modal.Title className="fs-6 fw-bold">
          <i className="bi bi-clock-history me-2 text-primary" />
          Payment History {loan ? `— ${loan.loanNumber}` : ''}
        </Modal.Title>
      </Modal.Header>
      <Modal.Body>
        {error && <Alert variant="danger" className="py-2 small">{error}</Alert>}
        {loan && (
          <div className="d-flex flex-wrap gap-3 mb-3 small">
            <span className="text-muted">Customer: <strong className="text-dark">{loan.customerName}</strong></span>
            <span className="text-muted">Total: <strong className="text-dark">{formatMoney(loan.totalAmount)}</strong></span>
            <span className="text-muted">Paid: <strong className="text-success">{formatMoney(loan.amountPaid)}</strong></span>
            <span className="text-muted">Outstanding: <strong className="text-danger">{formatMoney(loan.outstandingBalance)}</strong></span>
          </div>
        )}
        <Table size="sm" hover responsive className="align-middle mb-0">
          <thead>
            <tr>
              <th>Receipt #</th>
              <th>Date</th>
              <th className="text-end">Amount</th>
              <th>Method</th>
              <th>Product</th>
              <th>Reference</th>
              <th>Recorded By</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={7} className="text-center py-4 text-muted"><span className="spinner-border spinner-border-sm me-2" />Loading...</td></tr>
            ) : payments.length === 0 ? (
              <tr><td colSpan={7} className="text-center py-4 text-muted"><i className="bi bi-inbox me-1" />No payments recorded yet.</td></tr>
            ) : (
              payments.map((payment) => (
                <tr key={payment._id}>
                  <td className="fw-semibold small">{payment.paymentNumber}</td>
                  <td className="small">{formatDateTime(payment.createdAt)}</td>
                  <td className="text-end fw-semibold text-success">{formatMoney(payment.amount)}</td>
                  <td><StatusBadge value={payment.method} /></td>
                  <td className="small">{payment.loanItemName || <span className="text-muted">—</span>}</td>
                  <td className="small">{payment.reference || '—'}</td>
                  <td className="small">{payment.receivedBy?.fullName || '—'}</td>
                </tr>
              ))
            )}
          </tbody>
          {payments.length > 0 && (
            <tfoot>
              <tr className="table-light">
                <th colSpan={2}>Total received</th>
                <th className="text-end text-success">{formatMoney(total)}</th>
                <th colSpan={4} />
              </tr>
            </tfoot>
          )}
        </Table>
      </Modal.Body>
      <Modal.Footer>
        {loan && <Button as={Link} to={`/loans/${loan._id}`} variant="outline-primary" size="sm"><i className="bi bi-box-arrow-up-right me-1" />Open Loan</Button>}
        <Button variant="light" onClick={onClose}>Close</Button>
      </Modal.Footer>
    </Modal>
  )
}
