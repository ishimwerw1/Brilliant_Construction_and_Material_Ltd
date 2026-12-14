import { useEffect, useMemo, useState } from 'react'
import { Alert, Badge, Button, Card, Col, Form, Modal, Row, Table } from 'react-bootstrap'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import api, { getError } from '../../api/client'
import Loading from '../../components/common/Loading'
import MoreMenu from '../../components/common/MoreMenu'
import StatusBadge from '../../components/common/StatusBadge'
import ConfirmDialog from '../../components/common/ConfirmDialog'
import ProductPaymentModal from '../../components/loans/ProductPaymentModal'
import ProductHistoryModal from '../../components/loans/ProductHistoryModal'
import { formatMoney } from '../../context/LanguageContext'
import { useAuth } from '../../context/AuthContext'
import { EPS, formatDate, formatDateTime, todayString } from '../../utils/loanUtils'

const FILTERS = [
  { key: 'ALL', label: 'All Products', color: 'primary' },
  { key: 'PAID', label: 'Paid', color: 'success' },
  { key: 'UNPAID', label: 'Unpaid / Partial', color: 'danger' }
]

export default function CustomerLoanDetail() {
  const { customerId } = useParams()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { hasPermission } = useAuth()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [successMsg, setSuccessMsg] = useState('')

  // Whole-customer payment
  const [showPay, setShowPay] = useState(false)
  const [payForm, setPayForm] = useState({ amount: '', method: 'CASH', reference: '', notes: '', paymentDate: todayString() })
  const [savingPay, setSavingPay] = useState(false)
  const [payError, setPayError] = useState('')

  // Per-product actions
  const [payTarget, setPayTarget] = useState(null)
  const [historyTarget, setHistoryTarget] = useState(null)
  const [editTarget, setEditTarget] = useState(null)
  const [editForm, setEditForm] = useState({ quantity: '', unitPrice: '' })
  const [savingEdit, setSavingEdit] = useState(false)
  const [editError, setEditError] = useState('')
  const [returnTarget, setReturnTarget] = useState(null)
  const [returnReason, setReturnReason] = useState('Product returned')
  const [savingReturn, setSavingReturn] = useState(false)

  const [itemFilter, setItemFilter] = useState('ALL')

  const load = () => {
    setError('')
    api.get(`/loans/customer/${customerId}`)
      .then((r) => setData(r.data.data))
      .catch((e) => { setError(getError(e)); setData(null) })
  }
  useEffect(load, [customerId])

  useEffect(() => {
    if (searchParams.get('print') === '1') {
      const timer = setTimeout(() => window.print(), 500)
      return () => clearTimeout(timer)
    }
  }, [searchParams])

  const debts = useMemo(() => data?.debts || [], [data])
  const summary = data?.summary || {}
  const payments = data?.payments || []
  const unallocated = data?.unallocatedPayments || []

  const displayedDebts = useMemo(() => {
    if (itemFilter === 'PAID') return debts.filter((d) => d.status === 'PAID' || Number(d.outstandingBalance) <= EPS)
    if (itemFilter === 'UNPAID') return debts.filter((d) => d.status !== 'PAID' && Number(d.outstandingBalance) > EPS)
    return debts
  }, [debts, itemFilter])

  const counts = useMemo(() => ({
    all: debts.length,
    paid: debts.filter((d) => d.status === 'PAID' || Number(d.outstandingBalance) <= EPS).length,
    unpaid: debts.filter((d) => d.status !== 'PAID' && Number(d.outstandingBalance) > EPS).length
  }), [debts])

  const openTotal = Number(summary.outstandingBalance) || 0
  const amount = Number(payForm.amount || 0)
  const isFullyPaid = openTotal > 0 && amount > 0 && amount >= openTotal - EPS
  const canRepay = hasPermission('payments.create') || hasPermission('loans.update')
  const canEdit = hasPermission('loans.update')
  const canRemove = hasPermission('loans.cancel')

  const startPay = () => {
    setPayError('')
    setPayForm({ amount: String(openTotal || 0), method: 'CASH', reference: '', notes: '', paymentDate: todayString() })
    setShowPay(true)
  }

  const recordPayment = async () => {
    if (!amount || amount <= 0) return setPayError('Enter a valid amount.')
    if (amount > openTotal + EPS) return setPayError(`Amount cannot exceed the total outstanding balance of ${formatMoney(openTotal)}.`)
    setSavingPay(true)
    setPayError('')
    try {
      const { data: res } = await api.post(`/loans/customer/${customerId}/pay`, {
        amount,
        method: payForm.method,
        reference: payForm.reference || undefined,
        notes: payForm.notes || undefined,
        paymentDate: payForm.paymentDate || undefined
      })
      const paidCount = (res.data.loans || []).length
      const rem = Number(res.data.customerOutstanding)
      setShowPay(false)
      setSuccessMsg(
        `Payment of ${formatMoney(amount)} recorded across ${paidCount} loan${paidCount === 1 ? '' : 's'}. ` +
        (rem > 0 ? `Remaining balance: ${formatMoney(rem)}.` : 'All loan debts are now fully paid off.')
      )
      load()
    } catch (err) {
      setPayError(getError(err))
    } finally {
      setSavingPay(false)
    }
  }

  const openProductPay = (debt) => {
    setPayTarget({ ...debt, customerName: data?.customer?.name, customerPhone: data?.customer?.phone })
  }

  const openProductHistory = (debt) => {
    setHistoryTarget({ ...debt, customerName: data?.customer?.name, customerPhone: data?.customer?.phone })
  }

  // Per-product edit
  const startEdit = (debt) => {
    setEditTarget(debt)
    setEditForm({ quantity: String(debt.quantity), unitPrice: String(debt.unitPrice) })
    setEditError('')
  }

  const doEdit = async () => {
    if (!editTarget) return
    const qty = Number(editForm.quantity)
    const price = Number(editForm.unitPrice)
    if (!qty || qty <= 0) return setEditError('Quantity must be at least 1.')
    if (!Number.isFinite(price) || price < 0) return setEditError('Price is invalid.')
    setSavingEdit(true)
    setEditError('')
    try {
      await api.put(`/loans/${editTarget.loanId}/items/${editTarget.itemIndex}`, { quantity: qty, unitPrice: price })
      setSuccessMsg(`"${editTarget.productName}" updated.`)
      setEditTarget(null)
      load()
    } catch (err) {
      setEditError(getError(err))
    } finally {
      setSavingEdit(false)
    }
  }

  // Per-product return
  const startReturn = (debt) => {
    setReturnTarget(debt)
    setReturnReason('Product returned')
  }

  const doReturn = async () => {
    if (!returnTarget) return
    setSavingReturn(true)
    try {
      await api.post(`/loans/${returnTarget.loanId}/items/${returnTarget.itemIndex}/remove`, { reason: returnReason || 'Product returned' })
      setSuccessMsg(`"${returnTarget.productName}" returned.`)
      setReturnTarget(null)
      load()
    } catch (err) {
      alert(getError(err))
    } finally {
      setSavingReturn(false)
    }
  }

  if (!data && !error) return <Loading full />

  const customer = data?.customer || {}
  const customerIdShort = customerId && String(customerId).slice(-6).toUpperCase()
  const overallStatus = summary.overallStatus || (Number(summary.outstandingBalance) > EPS ? 'PARTIALLY_PAID' : 'PAID')

  return (
    <div>
      {error && <Alert variant="danger" dismissible onClose={() => setError('')} className="py-2 small">{error}</Alert>}
      {successMsg && <Alert variant="success" dismissible onClose={() => setSuccessMsg('')} className="py-2 small">{successMsg}</Alert>}

      <div className="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2 no-print">
        <h4 className="fw-bold mb-0" style={{ color: '#0d3b66' }}>
          <i className="bi bi-person-lines-fill me-2" />Customer Loan Statement
        </h4>
        <div className="d-flex gap-2 flex-wrap">
          <Button variant="light" className="border" onClick={() => navigate('/loans/all')}><i className="bi bi-arrow-left me-1" />Back</Button>
          {canRepay && openTotal > EPS && (
            <Button variant="success" onClick={startPay}><i className="bi bi-cash-stack me-1" />Record Customer Payment</Button>
          )}
          <Button variant="primary" onClick={() => window.print()}><i className="bi bi-printer me-1" />Print Statement</Button>
        </div>
      </div>

      {unallocated.length > 0 && (
        <Alert variant="warning" className="py-2 small">
          <i className="bi bi-exclamation-triangle me-1" />
          <strong>{unallocated.length} legacy payment(s)</strong> could not be matched to a specific product because the original loan
          had multiple products. They are preserved in full and shown below, but should be reconciled manually.
        </Alert>
      )}

      {data && (
        <div className="invoice-sheet shadow-sm">
          <div className="text-center border-bottom pb-3 mb-4">
            <h4 className="fw-bold mb-1" style={{ color: '#0d3b66' }}>INVENTORY MANAGEMENT SYSTEM</h4>
            <div className="small text-muted">Customer Loan Statement — {new Date().toLocaleDateString()}</div>
          </div>

          <Row className="g-2 mb-3">
            <Col md={6}>
              <div className="small"><strong>Customer:</strong> {customer.name || '—'}</div>
              <div className="small"><strong>Phone:</strong> {customer.phone || '—'}</div>
              <div className="small"><strong>Customer ID:</strong> <code>{customerIdShort}</code></div>
            </Col>
            <Col md={6} className="text-md-end">
              <div className="small"><strong>Loans:</strong> {summary.loanCount || 0}</div>
              <div className="small"><strong>Products:</strong> {counts.all} ({counts.paid} paid, {counts.unpaid} open)</div>
              <div className="small"><strong>Last Borrowing:</strong> {formatDate(summary.lastBorrowingDate)}</div>
            </Col>
          </Row>

          <Row className="g-3 mb-4">
            <Col xs={6} md={3}><Card body className="p-2 text-center h-100"><div className="text-muted small">Total Borrowed</div><div className="fw-bold">{formatMoney(summary.totalOriginalDebt)}</div></Card></Col>
            <Col xs={6} md={3}><Card body className="p-2 text-center h-100"><div className="text-muted small">Total Paid</div><div className="fw-bold text-success">{formatMoney(summary.totalPaid)}</div></Card></Col>
            <Col xs={6} md={3}><Card body className="p-2 text-center h-100"><div className="text-muted small">Remaining</div><div className={`fw-bold ${openTotal > EPS ? 'text-danger' : 'text-success'}`}>{formatMoney(summary.outstandingBalance)}</div></Card></Col>
            <Col xs={6} md={3}>
              <Card body className="p-2 text-center h-100">
                <div className="text-muted small">Overall Status</div>
                <div className="fw-bold"><StatusBadge value={overallStatus} /></div>
              </Card>
            </Col>
          </Row>

          <div className="d-flex gap-2 mb-2 no-print flex-wrap">
            {FILTERS.map((f) => (
              <Button
                key={f.key}
                size="sm"
                variant={itemFilter === f.key ? f.color : 'outline-secondary'}
                onClick={() => setItemFilter(f.key)}
              >
                {f.label}
                <Badge bg={itemFilter === f.key ? 'light' : f.color} text={itemFilter === f.key ? f.color : 'white'} className="ms-1">
                  {counts[f.key.toLowerCase()] || 0}
                </Badge>
              </Button>
            ))}
          </div>

          <h6 className="fw-semibold mb-2" style={{ color: '#0d3b66' }}>
            {itemFilter === 'ALL' ? 'Loan Products' : itemFilter === 'PAID' ? 'Paid Products' : 'Open Products'}
            {itemFilter === 'UNPAID' && <span className="ms-2 text-danger fw-normal small">Remaining Debt: {formatMoney(openTotal)}</span>}
          </h6>
          <Table size="sm" hover responsive bordered className="mb-3 align-middle">
            <thead>
              <tr>
                <th>Product</th>
                <th className="text-center">Qty</th>
                <th className="text-end">Unit Price</th>
                <th className="text-end">Original Debt</th>
                <th className="text-end">Paid</th>
                <th className="text-end">Outstanding</th>
                <th>Borrowed On</th>
                <th className="text-center">Status</th>
                <th className="text-end no-print">Actions</th>
              </tr>
            </thead>
            <tbody>
              {displayedDebts.length === 0 && (
                <tr><td colSpan={9} className="text-center text-muted py-3">No products match this filter.</td></tr>
              )}
              {displayedDebts.map((debt) => {
                const settled = debt.status === 'PAID' || Number(debt.outstandingBalance) <= EPS
                const menuItems = [
                  canEdit && { key: 'edit', icon: 'bi-pencil text-warning', label: 'Edit product', onClick: () => startEdit(debt) },
                  canRemove && debt.status !== 'REMOVED' && { key: 'return', icon: 'bi-x-circle', label: 'Return / remove product', danger: true, onClick: () => startReturn(debt) }
                ].filter(Boolean)
                return (
                  <tr key={debt.productDebtId || `${debt.loanId}-${debt.itemIndex}`}>
                    <td className="small">
                      <div className="fw-semibold">{debt.productName}</div>
                      <div className="text-muted" style={{ fontSize: '0.68rem' }}>
                        {debt.productSku ? `SKU: ${debt.productSku} · ` : ''}
                        Loan {debt.loanNumber}
                        {debt.saleNumber ? ` · Sale ${debt.saleNumber}` : ''}
                      </div>
                    </td>
                    <td className="text-center small">{debt.quantity}</td>
                    <td className="text-end small">{formatMoney(debt.unitPrice)}</td>
                    <td className="text-end small">{formatMoney(debt.originalDebt)}</td>
                    <td className="text-end small text-success">{formatMoney(debt.amountPaid)}</td>
                    <td className={`text-end small fw-semibold ${settled ? 'text-success' : 'text-danger'}`}>{formatMoney(debt.outstandingBalance)}</td>
                    <td className="small">{formatDate(debt.borrowedAt)}</td>
                    <td className="text-center"><StatusBadge value={debt.status} /></td>
                    <td className="text-end no-print">
                      <div className="d-inline-flex align-items-center gap-1">
                        {canRepay && !settled && (
                          <Button size="sm" variant="success" onClick={() => openProductPay(debt)} title="Record payment for this product">
                            <i className="bi bi-cash-stack me-1" />Pay
                          </Button>
                        )}
                        <Button size="sm" variant="light" className="border" onClick={() => openProductHistory(debt)} title="View payment history">
                          <i className="bi bi-clock-history" />
                        </Button>
                        {menuItems.length > 0 && <MoreMenu header={debt.productName} items={menuItems} />}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </Table>

          <div className="d-flex justify-content-end mb-3">
            <table className="table table-sm small mb-0" style={{ maxWidth: 360 }}>
              <tbody>
                <tr>
                  <td className="text-muted">Total Amount Borrowed</td>
                  <td className="text-end fw-semibold">{formatMoney(summary.totalOriginalDebt)}</td>
                </tr>
                <tr>
                  <td className="text-muted">Total Amount Paid</td>
                  <td className="text-end fw-semibold text-success">{formatMoney(summary.totalPaid)}</td>
                </tr>
                <tr className="table-warning">
                  <td><strong>Remaining Balance</strong></td>
                  <td className="text-end fw-bold text-danger">{formatMoney(summary.outstandingBalance)}</td>
                </tr>
              </tbody>
            </table>
          </div>

          <h6 className="fw-semibold mb-2" style={{ color: '#0d3b66' }}>
            Payment History <span className="text-muted fw-normal small">({payments.length})</span>
          </h6>
          <Table size="sm" hover bordered responsive className="mb-3 align-middle">
            <thead>
              <tr>
                <th>Payment Ref</th>
                <th>Payment Date</th>
                <th className="text-end">Amount</th>
                <th>Method</th>
                <th>Product</th>
                <th>Reference</th>
                <th>Recorded By</th>
              </tr>
            </thead>
            <tbody>
              {payments.length === 0 && (
                <tr><td colSpan={7} className="text-center text-muted py-3">No payments recorded.</td></tr>
              )}
              {payments.map((p) => (
                <tr key={p._id}>
                  <td className="small fw-semibold">{p.paymentNumber}</td>
                  <td className="small">{formatDateTime(p.paymentDate || p.createdAt)}</td>
                  <td className="text-end small fw-semibold text-success">{formatMoney(p.amount)}</td>
                  <td><StatusBadge value={p.method} /></td>
                  <td className="small">{p.loanItemName || <span className="text-muted">Unallocated</span>}</td>
                  <td className="small">{p.reference || '—'}</td>
                  <td className="small">{p.receivedBy?.fullName || '—'}</td>
                </tr>
              ))}
            </tbody>
          </Table>

          <Row className="mt-5 pt-2 no-print">
            <Col md={6}>
              <div className="small text-muted mb-5">Customer Signature</div>
              <hr />
            </Col>
            <Col md={6}>
              <div className="small text-muted mb-5">Authorized Staff / Admin Signature</div>
              <hr />
            </Col>
          </Row>
        </div>
      )}

      {/* Whole-customer payment modal */}
      <Modal show={showPay} onHide={() => !savingPay && setShowPay(false)} centered backdrop="static">
        <Form onSubmit={(e) => { e.preventDefault(); recordPayment() }}>
          <Modal.Header closeButton={!savingPay}>
            <Modal.Title className="fs-6 fw-bold">Record Payment — {customer.name || '—'}</Modal.Title>
          </Modal.Header>
          <Modal.Body>
            {payError && <Alert variant="danger" dismissible onClose={() => setPayError('')} className="py-2 small">{payError}</Alert>}

            <Alert variant="info" className="py-2 small">
              <i className="bi bi-collection me-1" />Total outstanding debt: <strong>{formatMoney(openTotal)}</strong> across {summary.productCount || 0} product(s).
              Payments are applied oldest product first.
            </Alert>

            <Row className="g-2">
              <Col xs={12} md={6}>
                <Form.Group className="mb-2">
                  <Form.Label className="small fw-semibold">Payment Amount (RWF) *</Form.Label>
                  <Form.Control type="number" min="0.01" step="0.01" max={openTotal} value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} required autoFocus />
                </Form.Group>
              </Col>
              <Col xs={12} md={6}>
                <Form.Group className="mb-2">
                  <Form.Label className="small fw-semibold">Payment Date</Form.Label>
                  <Form.Control type="date" max={todayString()} value={payForm.paymentDate} onChange={(e) => setPayForm({ ...payForm, paymentDate: e.target.value })} />
                </Form.Group>
              </Col>
            </Row>

            <Row className="g-2">
              <Col xs={12} md={6}>
                <Form.Group className="mb-2">
                  <Form.Label className="small fw-semibold">Method *</Form.Label>
                  <Form.Select value={payForm.method} onChange={(e) => setPayForm({ ...payForm, method: e.target.value })}>
                    <option value="CASH">Cash</option>
                    <option value="MOMO">MoMo</option>
                    <option value="BANK">Bank</option>
                  </Form.Select>
                </Form.Group>
              </Col>
              <Col xs={12} md={6}>
                <Form.Group className="mb-2">
                  <Form.Label className="small">Transaction Reference</Form.Label>
                  <Form.Control value={payForm.reference} onChange={(e) => setPayForm({ ...payForm, reference: e.target.value })} placeholder="Optional reference" />
                </Form.Group>
              </Col>
            </Row>

            <Form.Group className="mb-2">
              <Form.Label className="small">Notes</Form.Label>
              <Form.Control as="textarea" rows={2} value={payForm.notes} onChange={(e) => setPayForm({ ...payForm, notes: e.target.value })} />
            </Form.Group>

            {amount > 0 && openTotal > 0 && (
              <Alert variant={isFullyPaid ? 'success' : 'warning'} className="py-2 small mb-0">
                {isFullyPaid
                  ? <><i className="bi bi-check-circle me-1" />All loan debts will be <strong>fully paid off</strong>.</>
                  : <>After this payment the remaining total debt will be <strong>{formatMoney(Math.max(0, openTotal - amount))}</strong>.</>}
              </Alert>
            )}
          </Modal.Body>
          <Modal.Footer>
            <Button variant="light" type="button" disabled={savingPay} onClick={() => setShowPay(false)}>Cancel</Button>
            <Button type="submit" variant="success" disabled={savingPay || !amount}>
              {savingPay ? <><span className="spinner-border spinner-border-sm me-1" />Saving...</> : 'Confirm Payment'}
            </Button>
          </Modal.Footer>
        </Form>
      </Modal>

      {/* Per-product payment modal */}
      <ProductPaymentModal
        show={Boolean(payTarget)}
        target={payTarget}
        onClose={() => setPayTarget(null)}
        onSaved={(message) => { setSuccessMsg(message); load() }}
      />

      {/* Per-product history modal */}
      <ProductHistoryModal
        show={Boolean(historyTarget)}
        target={historyTarget}
        onClose={() => setHistoryTarget(null)}
        onPay={canRepay ? (product) => { setHistoryTarget(null); setPayTarget(product) } : undefined}
      />

      {/* Per-product edit modal */}
      <Modal show={Boolean(editTarget)} onHide={() => !savingEdit && setEditTarget(null)} centered backdrop="static">
        <Form onSubmit={(e) => { e.preventDefault(); doEdit() }}>
          <Modal.Header closeButton={!savingEdit}>
            <Modal.Title className="fs-6 fw-bold">Edit "{editTarget?.productName}"</Modal.Title>
          </Modal.Header>
          <Modal.Body>
            {editError && <Alert variant="danger" dismissible onClose={() => setEditError('')} className="py-2 small">{editError}</Alert>}
            {editTarget && (
              <Alert variant="info" className="py-2 small mb-2">
                Currently paid: <strong>{formatMoney(Number(editTarget.amountPaid) || 0)}</strong> — paid amount is preserved.
              </Alert>
            )}
            <Form.Group className="mb-2">
              <Form.Label className="small fw-semibold">Quantity *</Form.Label>
              <Form.Control type="number" min="1" value={editForm.quantity} onChange={(e) => setEditForm({ ...editForm, quantity: e.target.value })} required autoFocus />
            </Form.Group>
            <Form.Group className="mb-2">
              <Form.Label className="small fw-semibold">Unit Price (RWF) *</Form.Label>
              <Form.Control type="number" min="0" step="0.01" value={editForm.unitPrice} onChange={(e) => setEditForm({ ...editForm, unitPrice: e.target.value })} required />
            </Form.Group>
            <div className="small text-muted">
              New total: <strong>{formatMoney(Number(editForm.quantity || 0) * Number(editForm.unitPrice || 0))}</strong>
            </div>
          </Modal.Body>
          <Modal.Footer>
            <Button variant="light" type="button" disabled={savingEdit} onClick={() => setEditTarget(null)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={savingEdit}>
              {savingEdit ? <><span className="spinner-border spinner-border-sm me-1" />Saving...</> : 'Save Changes'}
            </Button>
          </Modal.Footer>
        </Form>
      </Modal>

      <ConfirmDialog
        show={Boolean(returnTarget)}
        title={`Return "${returnTarget?.productName || ''}"`}
        message={`Remove this product from the loan? Outstanding debt of ${formatMoney(Number(returnTarget?.outstandingBalance) || 0)} will be written off.`}
        confirmLabel="Confirm Return"
        loading={savingReturn}
        onClose={() => setReturnTarget(null)}
        onConfirm={doReturn}
      >
        <Form.Group>
          <Form.Label className="small">Reason</Form.Label>
          <Form.Control as="textarea" rows={2} value={returnReason} onChange={(e) => setReturnReason(e.target.value)} />
        </Form.Group>
      </ConfirmDialog>
    </div>
  )
}
