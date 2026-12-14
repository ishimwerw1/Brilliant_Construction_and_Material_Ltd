import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, Row, Col, Form, Button, InputGroup, Alert, Modal, Table } from 'react-bootstrap'
import { Link } from 'react-router-dom'
import api, { getError } from '../../api/client'
import DataTable from '../../components/common/DataTable'
import StatCard from '../../components/common/StatCard'
import StatusBadge from '../../components/common/StatusBadge'
import { formatMoney } from '../../context/LanguageContext'
import { downloadCsv } from '../../utils/export'
import { formatDateTime } from '../../utils/loanUtils'

const METHOD_LABEL = { CASH: 'Cash', MOMO: 'MoMo', BANK: 'Bank' }

export default function LoanPayments() {
  const [payments, setPayments] = useState([])
  const [totals, setTotals] = useState({ totalAmount: 0, byMethod: {} })
  const [total, setTotal] = useState(0)
  const [pages, setPages] = useState(1)
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [method, setMethod] = useState('ALL')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [detail, setDetail] = useState(null)

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 350)
    return () => clearTimeout(timer)
  }, [search])

  useEffect(() => { setPage(1) }, [debouncedSearch, method, from, to])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const { data } = await api.get('/loans/payments', {
        params: {
          search: debouncedSearch || undefined,
          method: method === 'ALL' ? undefined : method,
          from: from || undefined,
          to: to || undefined,
          page,
          limit: 20
        }
      })
      setPayments(data.data.payments || [])
      setTotals({ totalAmount: data.data.totalAmount || 0, byMethod: data.data.byMethod || {} })
      setTotal(data.data.total || 0)
      setPages(data.data.pages || 1)
    } catch (err) {
      setError(getError(err))
      setPayments([])
    } finally {
      setLoading(false)
    }
  }, [debouncedSearch, method, from, to, page])

  useEffect(() => { load() }, [load])

  const clearFilters = () => {
    setSearch('')
    setMethod('ALL')
    setFrom('')
    setTo('')
  }

  const exportRows = () => {
    downloadCsv('loan-payments', payments, [
      { key: (p) => p.paymentNumber, label: 'Payment Ref' },
      { key: (p) => p.customerName || p.customer?.name, label: 'Customer' },
      { key: (p) => p.customer?.phone || '', label: 'Phone' },
      { key: (p) => p.loan?.loanNumber || '', label: 'Loan Ref' },
      { key: (p) => p.loanItemName || '', label: 'Product' },
      { key: (p) => Number(p.amount) || 0, label: 'Amount' },
      { key: (p) => p.method, label: 'Method' },
      { key: (p) => p.reference || '', label: 'Reference' },
      { key: (p) => formatDateTime(p.paymentDate || p.createdAt), label: 'Payment Date' },
      { key: (p) => p.receivedBy?.fullName || '', label: 'Recorded By' }
    ])
  }

  const columns = useMemo(() => [
    { key: 'ref', label: 'Payment Ref', render: (p) => <span className="small fw-semibold">{p.paymentNumber}</span> },
    {
      key: 'customer',
      label: 'Customer',
      render: (p) => (
        <div className="small">
          <div className="fw-semibold">{p.customerName || p.customer?.name || '—'}</div>
          <div className="text-muted">{p.customer?.phone || '—'}</div>
        </div>
      )
    },
    {
      key: 'loan',
      label: 'Loan Ref',
      render: (p) => (p.loan?._id
        ? <Link to={`/loans/${p.loan._id}`} className="small text-decoration-none">{p.loan.loanNumber}</Link>
        : <span className="small text-muted">—</span>)
    },
    { key: 'product', label: 'Product', render: (p) => <span className="small">{p.loanItemName || <span className="text-muted">Unallocated</span>}</span> },
    { key: 'amount', label: 'Amount', render: (p) => <span className="small d-block text-end fw-semibold text-success">{formatMoney(p.amount)}</span> },
    { key: 'method', label: 'Method', render: (p) => <StatusBadge value={p.method} /> },
    { key: 'date', label: 'Payment Date', render: (p) => <span className="small">{formatDateTime(p.paymentDate || p.createdAt)}</span> },
    { key: 'by', label: 'Recorded By', render: (p) => <span className="small">{p.receivedBy?.fullName || '—'}</span> },
    {
      key: 'actions',
      label: <span className="float-end">Actions</span>,
      render: (p) => (
        <div className="text-end">
          <Button size="sm" variant="light" className="border px-2" onClick={() => setDetail(p)} title="View payment details">
            <i className="bi bi-eye" />
          </Button>
        </div>
      )
    }
  ], [])

  const methodEntries = Object.entries(totals.byMethod || {})

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <div>
          <h4 className="fw-bold mb-0" style={{ color: '#0d3b66' }}>
            <i className="bi bi-wallet2 me-2" />Loan Payments
          </h4>
          <small className="text-muted">Every repayment recorded against customer loans.</small>
        </div>
        <div className="d-flex gap-2 flex-wrap">
          <Button as={Link} to="/loans" variant="outline-primary" size="sm"><i className="bi bi-speedometer2 me-1" />Dashboard</Button>
          <Button as={Link} to="/loans/all" variant="outline-primary" size="sm"><i className="bi bi-list-ul me-1" />All Loans</Button>
          <Button variant="outline-secondary" size="sm" onClick={exportRows}><i className="bi bi-download me-1" />Export CSV</Button>
        </div>
      </div>

      {error && <Alert variant="danger" dismissible onClose={() => setError('')} className="py-2 small">{error}</Alert>}

      <Row className="g-2 mb-3">
        <Col xs={6} lg={3}><StatCard icon="bi-wallet2" color="primary" label="Payments Listed" value={total.toLocaleString()} /></Col>
        <Col xs={6} lg={3}><StatCard icon="bi-cash-stack" color="success" label="Total Amount" value={formatMoney(totals.totalAmount)} /></Col>
        {methodEntries.slice(0, 2).map(([key, value]) => (
          <Col xs={6} lg={3} key={key}>
            <StatCard icon="bi-credit-card" color="info" label={`${METHOD_LABEL[key] || key} Received`} value={formatMoney(value)} />
          </Col>
        ))}
      </Row>

      <Card>
        <Card.Body>
          <div className="d-flex flex-wrap gap-2 align-items-end mb-3">
            <div style={{ minWidth: 240, flex: '1 1 280px' }}>
              <Form.Label className="small fw-semibold mb-1">Search</Form.Label>
              <InputGroup size="sm">
                <InputGroup.Text><i className="bi bi-search" /></InputGroup.Text>
                <Form.Control
                  placeholder="Receipt no., customer, loan ref..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </InputGroup>
            </div>
            <div>
              <Form.Label className="small fw-semibold mb-1">Method</Form.Label>
              <Form.Select size="sm" value={method} onChange={(e) => setMethod(e.target.value)}>
                <option value="ALL">All methods</option>
                <option value="CASH">Cash</option>
                <option value="MOMO">MoMo</option>
                <option value="BANK">Bank</option>
              </Form.Select>
            </div>
            <div>
              <Form.Label className="small fw-semibold mb-1">From</Form.Label>
              <Form.Control size="sm" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div>
              <Form.Label className="small fw-semibold mb-1">To</Form.Label>
              <Form.Control size="sm" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
            <Button size="sm" variant="light" className="border" onClick={clearFilters}><i className="bi bi-x-circle me-1" />Clear</Button>
          </div>

          <DataTable
            columns={columns}
            data={payments}
            loading={loading}
            page={page}
            pages={pages}
            total={total}
            onPageChange={setPage}
            emptyText="No loan payments found for the selected filters."
          />
        </Card.Body>
      </Card>

      <Modal show={Boolean(detail)} onHide={() => setDetail(null)} centered>
        <Modal.Header closeButton><Modal.Title className="fs-6 fw-bold">Payment {detail?.paymentNumber}</Modal.Title></Modal.Header>
        <Modal.Body>
          {detail && (
            <Table size="sm" className="mb-0">
              <tbody>
                <tr><td className="text-muted">Customer</td><td className="text-end fw-semibold">{detail.customerName || detail.customer?.name}</td></tr>
                <tr><td className="text-muted">Phone</td><td className="text-end">{detail.customer?.phone || '—'}</td></tr>
                <tr><td className="text-muted">Loan Ref</td><td className="text-end">{detail.loan?.loanNumber || '—'}</td></tr>
                <tr><td className="text-muted">Amount</td><td className="text-end fw-bold text-success">{formatMoney(detail.amount)}</td></tr>
                <tr><td className="text-muted">Method</td><td className="text-end"><StatusBadge value={detail.method} /></td></tr>
                <tr><td className="text-muted">Reference</td><td className="text-end">{detail.reference || '—'}</td></tr>
                <tr><td className="text-muted">Product</td><td className="text-end">{detail.loanItemName || 'Unallocated'}</td></tr>
                <tr><td className="text-muted">Payment Date</td><td className="text-end">{formatDateTime(detail.paymentDate || detail.createdAt)}</td></tr>
                <tr><td className="text-muted">Recorded At</td><td className="text-end">{formatDateTime(detail.createdAt)}</td></tr>
                <tr><td className="text-muted">Recorded By</td><td className="text-end">{detail.receivedBy?.fullName || '—'}</td></tr>
                <tr><td className="text-muted">Notes</td><td className="text-end">{detail.notes || '—'}</td></tr>
              </tbody>
            </Table>
          )}
        </Modal.Body>
        <Modal.Footer>
          {detail?.loan?._id && <Button as={Link} to={`/loans/${detail.loan._id}`} variant="outline-primary" size="sm">Open Loan</Button>}
          <Button variant="light" onClick={() => setDetail(null)}>Close</Button>
        </Modal.Footer>
      </Modal>
    </div>
  )
}
