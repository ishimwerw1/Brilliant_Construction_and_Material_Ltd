import { useCallback, useEffect, useMemo, useState } from 'react'
import { Alert, Button, Card, Col, Form, InputGroup, Pagination, Row, Spinner, Table } from 'react-bootstrap'
import { useNavigate } from 'react-router-dom'
import api, { getError } from '../../api/client'
import StatCard from '../../components/common/StatCard'
import StatusBadge from '../../components/common/StatusBadge'
import ProductPaymentModal from '../../components/loans/ProductPaymentModal'
import ProductHistoryModal from '../../components/loans/ProductHistoryModal'
import { formatMoney } from '../../context/LanguageContext'
import { useAuth } from '../../context/AuthContext'
import { downloadCsv } from '../../utils/export'
import { EPS, LOAN_VARIANTS, formatDate } from '../../utils/loanUtils'

const EMPTY_STATS = {
  totalCustomers: 0, totalLoans: 0, productCount: 0, totalLoanAmount: 0,
  totalPaidAmount: 0, outstandingBalance: 0, paidCount: 0, unpaidCount: 0,
  partialCount: 0, overdueCount: 0, overdueAmount: 0
}

const SORT_OPTIONS = [
  { value: 'lastBorrowingDate_desc', label: 'Newest borrowing first' },
  { value: 'lastBorrowingDate_asc', label: 'Oldest borrowing first' },
  { value: 'outstandingBalance_desc', label: 'Outstanding (high → low)' },
  { value: 'outstandingBalance_asc', label: 'Outstanding (low → high)' },
  { value: 'totalAmount_desc', label: 'Total debt (high → low)' },
  { value: 'totalPaid_desc', label: 'Total paid (high → low)' },
  { value: 'productCount_desc', label: 'Most products' },
  { value: 'customerName_asc', label: 'Customer (A–Z)' }
]

const customerBadge = (customer) => (customer.isOverdue ? 'OVERDUE' : customer.overallStatus)

export default function LoansList({ variant = 'all' }) {
  const config = LOAN_VARIANTS[variant] || LOAN_VARIANTS.all
  const navigate = useNavigate()
  const { hasPermission } = useAuth()

  const [customers, setCustomers] = useState([])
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
  const [sort, setSort] = useState('lastBorrowingDate_desc')

  const [expanded, setExpanded] = useState(() => new Set())
  const [payTarget, setPayTarget] = useState(null)
  const [historyTarget, setHistoryTarget] = useState(null)

  const canPay = hasPermission('payments.create') || hasPermission('loans.update')

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 350)
    return () => clearTimeout(timer)
  }, [search])

  useEffect(() => { setPage(1) }, [config.category, debouncedSearch, from, to, sort])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const { data } = await api.get('/loans/grouped', {
        params: {
          category: config.category,
          search: debouncedSearch || undefined,
          from: from || undefined,
          to: to || undefined,
          sort,
          page,
          limit: 15
        }
      })
      setCustomers(data.data.customers || [])
      setStats({ ...EMPTY_STATS, ...(data.data.stats || {}) })
      setTotal(data.data.total || 0)
      setPages(data.data.pages || 1)
      setPage(data.data.page || 1)
    } catch (err) {
      setError(getError(err))
      setCustomers([])
    } finally {
      setLoading(false)
    }
  }, [config.category, debouncedSearch, from, to, sort, page])

  useEffect(() => { load() }, [load])

  const toggle = (customerId) => {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(customerId)) next.delete(customerId)
      else next.add(customerId)
      return next
    })
  }

  const clearFilters = () => {
    setSearch('')
    setFrom('')
    setTo('')
    setSort('lastBorrowingDate_desc')
  }

  const openPay = (customer, product) => {
    setPayTarget({
      ...product,
      customerName: customer.customerName,
      customerPhone: customer.customerPhone
    })
  }

  const openHistory = (customer, product) => {
    setHistoryTarget({
      ...product,
      customerName: customer.customerName,
      customerPhone: customer.customerPhone
    })
  }

  const onPaymentSaved = (message) => {
    setSuccess(message)
    load()
  }

  const exportRows = () => {
    const rows = []
    customers.forEach((customer) => {
      (customer.products || []).forEach((product) => {
        rows.push({
          customerName: customer.customerName,
          customerPhone: customer.customerPhone,
          loanNumber: product.loanNumber,
          saleNumber: product.saleNumber,
          productName: product.productName,
          productSku: product.productSku,
          quantity: product.quantity,
          unitPrice: product.unitPrice,
          originalDebt: product.originalDebt,
          amountPaid: product.amountPaid,
          outstandingBalance: product.outstandingBalance,
          borrowedAt: product.borrowedAt,
          status: product.status
        })
      })
    })
    downloadCsv(`loans-${config.key}`, rows, [
      { key: (r) => r.customerName, label: 'Customer' },
      { key: (r) => r.customerPhone, label: 'Phone' },
      { key: (r) => r.loanNumber, label: 'Loan Ref' },
      { key: (r) => r.saleNumber, label: 'Sale Ref' },
      { key: (r) => r.productName, label: 'Product' },
      { key: (r) => r.productSku, label: 'SKU' },
      { key: (r) => r.quantity, label: 'Qty' },
      { key: (r) => r.unitPrice, label: 'Unit Price' },
      { key: (r) => r.originalDebt, label: 'Original Debt' },
      { key: (r) => r.amountPaid, label: 'Total Paid' },
      { key: (r) => r.outstandingBalance, label: 'Outstanding' },
      { key: (r) => formatDate(r.borrowedAt), label: 'Borrowed On' },
      { key: (r) => r.status, label: 'Status' }
    ])
  }

  const statCards = useMemo(() => ([
    { icon: 'bi-people', color: 'primary', label: 'Customers', value: Number(stats.totalCustomers || 0).toLocaleString() },
    { icon: 'bi-cash-stack', color: 'info', label: 'Total Loan Amount', value: formatMoney(stats.totalLoanAmount) },
    { icon: 'bi-check2-circle', color: 'success', label: 'Total Paid', value: formatMoney(stats.totalPaidAmount) },
    {
      icon: 'bi-exclamation-octagon',
      color: 'danger',
      label: 'Outstanding',
      value: formatMoney(stats.outstandingBalance),
      sub: stats.overdueCount ? `${stats.overdueCount} customer(s) overdue` : undefined
    }
  ]), [stats])

  const pageItems = useMemo(() => {
    if (pages <= 5) return Array.from({ length: pages }, (_, i) => i + 1)
    if (page <= 3) return [1, 2, 3, 4, 5]
    if (page >= pages - 2) return [pages - 4, pages - 3, pages - 2, pages - 1, pages]
    return [page - 2, page - 1, page, page + 1, page + 2]
  }, [pages, page])

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <div>
          <h4 className="fw-bold mb-0" style={{ color: '#0d3b66' }}>
            <i className={`bi ${config.icon} me-2`} />{config.title}
          </h4>
          <small className="text-muted">
            {total.toLocaleString()} customer(s) with loans · {Number(stats.productCount || 0).toLocaleString()} product debt(s).
          </small>
        </div>
        <div className="d-flex gap-2 flex-wrap">
          <Button variant="outline-primary" size="sm" onClick={() => navigate('/loans')}><i className="bi bi-speedometer2 me-1" />Dashboard</Button>
          <Button variant="outline-secondary" size="sm" onClick={() => navigate('/loans/payments')}><i className="bi bi-wallet2 me-1" />Loan Payments</Button>
          <Button variant="outline-secondary" size="sm" onClick={exportRows}><i className="bi bi-download me-1" />Export CSV</Button>
          <Button variant="outline-secondary" size="sm" onClick={() => window.print()}><i className="bi bi-printer me-1" />Print</Button>
        </div>
      </div>

      {error && <Alert variant="danger" dismissible onClose={() => setError('')} className="py-2 small">{error}</Alert>}
      {success && <Alert variant="success" dismissible onClose={() => setSuccess('')} className="py-2 small">{success}</Alert>}

      <Row className="g-2 mb-3">
        {statCards.map((card) => (
          <Col xs={6} lg={3} key={card.label}>
            <StatCard icon={card.icon} color={card.color} label={card.label} value={card.value} sub={card.sub} />
          </Col>
        ))}
      </Row>

      <Card>
        <Card.Body>
          <div className="d-flex flex-wrap gap-2 align-items-end mb-3">
            <div style={{ minWidth: 240, flex: '1 1 260px' }}>
              <Form.Label className="small fw-semibold mb-1">Search</Form.Label>
              <InputGroup size="sm">
                <InputGroup.Text><i className="bi bi-search" /></InputGroup.Text>
                <Form.Control
                  placeholder="Customer name or phone number"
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
              <Form.Select size="sm" value={sort} onChange={(e) => setSort(e.target.value)} style={{ minWidth: 200 }}>
                {SORT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </Form.Select>
            </div>
            <Button size="sm" variant="light" className="border" onClick={clearFilters}><i className="bi bi-x-circle me-1" />Clear</Button>
          </div>

          <div className="table-responsive">
            <Table hover className="align-middle bg-white mb-2 loans-grouped-table">
              <thead>
                <tr>
                  <th style={{ width: 34 }} aria-label="Expand" />
                  <th>Customer</th>
                  <th className="text-center">Products</th>
                  <th className="text-end">Total Debt</th>
                  <th className="text-end">Total Paid</th>
                  <th className="text-end">Outstanding</th>
                  <th className="text-center">Status</th>
                  <th>Last Borrowing</th>
                  <th className="text-end">Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={9} className="text-center py-5 text-muted">
                      <Spinner size="sm" className="me-2" />Loading customer loans...
                    </td>
                  </tr>
                ) : customers.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="text-center py-5 text-muted empty-state">
                      <i className="bi bi-inbox d-block mb-2" />
                      {config.emptyText}
                    </td>
                  </tr>
                ) : customers.map((customer) => {
                  const isOpen = expanded.has(customer._id)
                  return (
                    <CustomerRows
                      key={customer._id}
                      customer={customer}
                      isOpen={isOpen}
                      canPay={canPay}
                      onToggle={() => toggle(customer._id)}
                      onStatement={() => navigate(`/loans/customer/${customer.customerId}`)}
                      onPay={(product) => openPay(customer, product)}
                      onHistory={(product) => openHistory(customer, product)}
                    />
                  )
                })}
              </tbody>
            </Table>
          </div>

          {pages > 1 && (
            <div className="d-flex justify-content-between align-items-center flex-wrap gap-2">
              <small className="text-muted">Page {page} of {pages} · {total.toLocaleString()} customer(s)</small>
              <Pagination size="sm" className="mb-0">
                <Pagination.First disabled={page <= 1} onClick={() => setPage(1)} />
                <Pagination.Prev disabled={page <= 1} onClick={() => setPage(page - 1)} />
                {pageItems.map((p) => (
                  <Pagination.Item key={p} active={p === page} onClick={() => setPage(p)}>{p}</Pagination.Item>
                ))}
                <Pagination.Next disabled={page >= pages} onClick={() => setPage(page + 1)} />
                <Pagination.Last disabled={page >= pages} onClick={() => setPage(pages)} />
              </Pagination>
            </div>
          )}
        </Card.Body>
      </Card>

      {config.key === 'partial' && (
        <div className="text-muted small mt-2">
          <i className="bi bi-info-circle me-1" />Payment status updates automatically as additional payments are recorded.
        </div>
      )}
      {config.key === 'overdue' && (
        <div className="text-muted small mt-2">
          <i className="bi bi-info-circle me-1" />Only product debts with a due date in the past and a remaining balance are listed.
        </div>
      )}

      <ProductPaymentModal
        show={Boolean(payTarget)}
        target={payTarget}
        onClose={() => setPayTarget(null)}
        onSaved={onPaymentSaved}
      />
      <ProductHistoryModal
        show={Boolean(historyTarget)}
        target={historyTarget}
        onClose={() => setHistoryTarget(null)}
        onPay={canPay ? (product) => { setHistoryTarget(null); setPayTarget(product) } : undefined}
      />
    </div>
  )
}

function CustomerRows({ customer, isOpen, canPay, onToggle, onStatement, onPay, onHistory }) {
  return (
    <>
      <tr className={isOpen ? 'table-active' : undefined}>
        <td>
          <button
            type="button"
            className="btn btn-sm btn-light border-0 px-1"
            onClick={onToggle}
            aria-expanded={isOpen}
            title={isOpen ? 'Collapse products' : 'Expand products'}
          >
            <i className={`bi ${isOpen ? 'bi-chevron-down' : 'bi-chevron-right'}`} />
          </button>
        </td>
        <td>
          <div className="small">
            <div className="fw-semibold">{customer.customerName || '—'}</div>
            <div className="text-muted">{customer.customerPhone || '—'}</div>
          </div>
        </td>
        <td className="text-center small">
          <span className="badge badge-soft-primary">{customer.productCount}</span>
          <div className="text-muted" style={{ fontSize: '0.68rem' }}>
            {customer.paidCount} paid · {customer.partialCount} partial · {customer.unpaidCount} unpaid
          </div>
        </td>
        <td className="text-end small">{formatMoney(customer.totalOriginalDebt)}</td>
        <td className="text-end small text-success">{formatMoney(customer.totalPaid)}</td>
        <td className={`text-end small fw-semibold ${Number(customer.outstandingBalance) > EPS ? 'text-danger' : 'text-success'}`}>
          {formatMoney(customer.outstandingBalance)}
        </td>
        <td className="text-center"><StatusBadge value={customerBadge(customer)} /></td>
        <td className="small">
          {formatDate(customer.lastBorrowingDate)}
          {customer.overdueCount > 0 && (
            <div className="text-danger" style={{ fontSize: '0.68rem' }}>{customer.overdueCount} overdue</div>
          )}
        </td>
        <td className="text-end">
          <Button size="sm" variant="outline-primary" className="me-1" onClick={onStatement} title="Open customer statement">
            <i className="bi bi-file-earmark-text me-1" />Statement
          </Button>
          <Button size="sm" variant="light" className="border" onClick={onToggle} title={isOpen ? 'Hide products' : 'Show products'}>
            <i className={`bi ${isOpen ? 'bi-chevron-up' : 'bi-chevron-down'}`} />
          </Button>
        </td>
      </tr>

      {isOpen && (
        <tr>
          <td colSpan={9} className="bg-light p-0">
            <div className="p-3">
              <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">
                <div className="small fw-semibold" style={{ color: '#0d3b66' }}>
                  <i className="bi bi-box-seam me-1" />Product debts for {customer.customerName}
                </div>
                <div className="small text-muted">
                  All products are listed, including fully paid history.
                </div>
              </div>

              {(customer.products || []).length === 0 ? (
                <div className="text-muted small py-2">No product debts on record.</div>
              ) : (
                <div className="table-responsive">
                  <Table size="sm" bordered hover className="mb-0 align-middle bg-white">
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
                        <th className="text-end">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(customer.products || []).map((product) => {
                        const settled = product.status === 'PAID' || Number(product.outstandingBalance) <= EPS
                        return (
                          <tr key={product.productDebtId || `${product.loanId}-${product.itemIndex}`}>
                            <td className="small">
                              <div className="fw-semibold">{product.productName}</div>
                              <div className="text-muted" style={{ fontSize: '0.68rem' }}>
                                {product.productSku ? `SKU: ${product.productSku} · ` : ''}
                                Loan {product.loanNumber}
                                {product.saleNumber ? ` · Sale ${product.saleNumber}` : ''}
                              </div>
                            </td>
                            <td className="text-center small">{product.quantity}</td>
                            <td className="text-end small">{formatMoney(product.unitPrice)}</td>
                            <td className="text-end small">{formatMoney(product.originalDebt)}</td>
                            <td className="text-end small text-success">{formatMoney(product.amountPaid)}</td>
                            <td className={`text-end small fw-semibold ${settled ? 'text-success' : 'text-danger'}`}>{formatMoney(product.outstandingBalance)}</td>
                            <td className="small">{formatDate(product.borrowedAt)}</td>
                            <td className="text-center"><StatusBadge value={product.status} /></td>
                            <td className="text-end">
                              {canPay && !settled && (
                                <Button size="sm" variant="success" className="me-1" onClick={() => onPay(product)} title="Record payment for this product">
                                  <i className="bi bi-cash-stack me-1" />Pay
                                </Button>
                              )}
                              <Button size="sm" variant="light" className="border" onClick={() => onHistory(product)} title="View payment history">
                                <i className="bi bi-clock-history" />
                              </Button>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </Table>
                </div>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  )
}
