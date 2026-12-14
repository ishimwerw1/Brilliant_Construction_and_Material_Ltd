import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, Row, Col, Form, Button, InputGroup, Table, Alert } from 'react-bootstrap'
import { Link } from 'react-router-dom'
import api, { getError } from '../../api/client'
import StatCard from '../../components/common/StatCard'
import StatusBadge from '../../components/common/StatusBadge'
import Chart, { doughnutChart } from '../../components/common/Charts'
import { formatMoney, useLanguage } from '../../context/LanguageContext'
import {
  formatDate,
  loanProductSummary,
  loanStatusForBadge
} from '../../utils/loanUtils'

const EMPTY_STATS = {
  totalLoans: 0, totalLoanAmount: 0, totalPaidAmount: 0, outstandingBalance: 0,
  paidCount: 0, unpaidCount: 0, partialCount: 0, overdueCount: 0, overdueAmount: 0
}

export default function LoansDashboard() {
  const { t } = useLanguage()
  const [stats, setStats] = useState(EMPTY_STATS)
  const [recent, setRecent] = useState([])
  const [overdue, setOverdue] = useState([])
  const [filters, setFilters] = useState({ search: '', from: '', to: '' })
  const [applied, setApplied] = useState({ search: '', from: '', to: '' })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async (nextFilters = applied) => {
    setLoading(true)
    setError('')
    try {
      const params = { limit: 6, ...nextFilters }
      const [summaryRes, recentRes, overdueRes] = await Promise.all([
        api.get('/loans/summary', { params: nextFilters }),
        api.get('/loans/records', { params: { ...params, category: 'all', sort: 'createdAt_desc' } }),
        api.get('/loans/records', { params: { ...params, category: 'overdue', sort: 'dueDate_asc' } })
      ])
      setStats({ ...EMPTY_STATS, ...summaryRes.data.data.stats })
      setRecent(recentRes.data.data.loans || [])
      setOverdue(overdueRes.data.data.loans || [])
    } catch (err) {
      setError(getError(err))
    } finally {
      setLoading(false)
    }
  }, [applied])

  useEffect(() => { load(applied) }, [applied, load])

  const applyFilters = (event) => {
    event?.preventDefault()
    setApplied({ ...filters })
  }

  const clearFilters = () => {
    setFilters({ search: '', from: '', to: '' })
    setApplied({ search: '', from: '', to: '' })
  }

  const composition = useMemo(() => doughnutChart(
    ['Paid', 'Unpaid', 'Partially Paid', 'Overdue'],
    [stats.paidCount, stats.unpaidCount, stats.partialCount, stats.overdueCount]
  ), [stats])

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <div>
          <h4 className="fw-bold mb-0" style={{ color: '#0d3b66' }}>
            <i className="bi bi-cash-coin me-2" />{t('loans')} Dashboard
          </h4>
          <small className="text-muted">Credit given, repayments received and outstanding balances at a glance.</small>
        </div>
        <div className="d-flex gap-2 flex-wrap">
          <Button as={Link} to="/loans/all" variant="primary"><i className="bi bi-list-ul me-1" />All Loans</Button>
          <Button as={Link} to="/loans/payments" variant="outline-primary"><i className="bi bi-wallet2 me-1" />Loan Payments</Button>
        </div>
      </div>

      {error && <Alert variant="danger" dismissible onClose={() => setError('')} className="py-2 small">{error}</Alert>}

      <Card className="mb-3">
        <Card.Body className="py-2">
          <Form onSubmit={applyFilters} className="row g-2 align-items-end">
            <Col xs={12} md={4}>
              <Form.Label className="small fw-semibold mb-1">Customer search</Form.Label>
              <InputGroup size="sm">
                <InputGroup.Text><i className="bi bi-search" /></InputGroup.Text>
                <Form.Control
                  placeholder="Name, phone, loan number..."
                  value={filters.search}
                  onChange={(e) => setFilters({ ...filters, search: e.target.value })}
                />
              </InputGroup>
            </Col>
            <Col xs={6} md={2}>
              <Form.Label className="small fw-semibold mb-1">From</Form.Label>
              <Form.Control size="sm" type="date" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
            </Col>
            <Col xs={6} md={2}>
              <Form.Label className="small fw-semibold mb-1">To</Form.Label>
              <Form.Control size="sm" type="date" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
            </Col>
            <Col xs={12} md={4} className="d-flex gap-2">
              <Button size="sm" type="submit" variant="primary"><i className="bi bi-funnel me-1" />Apply</Button>
              <Button size="sm" type="button" variant="light" className="border" onClick={clearFilters}>Clear</Button>
            </Col>
          </Form>
        </Card.Body>
      </Card>

      <Row className="g-3 mb-3">
        {loading && !stats.totalLoans ? (
          <Col xs={12}><Card body className="text-center text-muted py-4"><span className="spinner-border spinner-border-sm me-2" />Loading loans...</Card></Col>
        ) : (
          <>
            <Col xs={6} lg={3}><StatCard icon="bi-cash-stack" color="primary" label="Total Loans" value={stats.totalLoans.toLocaleString()} /></Col>
            <Col xs={6} lg={3}><StatCard icon="bi-currency-exchange" color="info" label="Total Loan Amount" value={formatMoney(stats.totalLoanAmount)} /></Col>
            <Col xs={6} lg={3}><StatCard icon="bi-check2-circle" color="success" label="Total Paid Amount" value={formatMoney(stats.totalPaidAmount)} /></Col>
            <Col xs={6} lg={3}><StatCard icon="bi-exclamation-octagon" color="danger" label="Outstanding Balance" value={formatMoney(stats.outstandingBalance)} /></Col>
            <Col xs={6} lg={3}><StatCard icon="bi-check-circle" color="success" label="Fully Paid" value={stats.paidCount.toLocaleString()} /></Col>
            <Col xs={6} lg={3}><StatCard icon="bi-x-circle" color="danger" label="Unpaid" value={stats.unpaidCount.toLocaleString()} /></Col>
            <Col xs={6} lg={3}><StatCard icon="bi-circle-half" color="warning" label="Partially Paid" value={stats.partialCount.toLocaleString()} /></Col>
            <Col xs={6} lg={3}><StatCard icon="bi-alarm" color="danger" label="Overdue" value={stats.overdueCount.toLocaleString()} sub={`${formatMoney(stats.overdueAmount)} overdue`} /></Col>
          </>
        )}
      </Row>

      <Row className="g-3">
        <Col lg={4}>
          <Card className="h-100">
            <Card.Header className="bg-white fw-semibold small"><i className="bi bi-pie-chart me-2 text-primary" />Loan Composition</Card.Header>
            <Card.Body style={{ height: 280 }}>
              <Chart type="doughnut" {...composition} />
            </Card.Body>
          </Card>
        </Col>

        <Col lg={8}>
          <Card className="h-100">
            <Card.Header className="bg-white fw-semibold small d-flex justify-content-between align-items-center">
              <span><i className="bi bi-alarm me-2 text-danger" />Overdue Loans</span>
              <Link to="/loans/overdue" className="small text-decoration-none">View all <i className="bi bi-arrow-right" /></Link>
            </Card.Header>
            <Table size="sm" hover responsive className="mb-0 align-middle">
              <thead><tr><th>Customer</th><th>Loan</th><th className="text-end">Outstanding</th><th>Due</th><th className="text-center">Status</th></tr></thead>
              <tbody>
                {overdue.length === 0 ? (
                  <tr><td colSpan={5} className="text-center text-muted py-4"><i className="bi bi-check-circle me-1 text-success" />No overdue loans.</td></tr>
                ) : overdue.map((loan) => (
                  <tr key={loan._id}>
                    <td className="small fw-semibold">{loan.customerName}<div className="text-muted fw-normal">{loan.customerPhone}</div></td>
                    <td className="small"><Link to={`/loans/${loan._id}`}>{loan.loanNumber}</Link></td>
                    <td className="text-end small fw-semibold text-danger">{formatMoney(loan.outstandingBalance)}</td>
                    <td className="small">{formatDate(loan.dueDate)}</td>
                    <td className="text-center"><StatusBadge value="OVERDUE" /></td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        </Col>

        <Col xs={12}>
          <Card>
            <Card.Header className="bg-white fw-semibold small d-flex justify-content-between align-items-center">
              <span><i className="bi bi-clock-history me-2 text-primary" />Recent Loans</span>
              <Link to="/loans/all" className="small text-decoration-none">View all <i className="bi bi-arrow-right" /></Link>
            </Card.Header>
            <Table size="sm" hover responsive className="mb-0 align-middle">
              <thead><tr><th>Customer</th><th>Loan Ref</th><th>Products</th><th className="text-end">Total</th><th className="text-end">Paid</th><th className="text-end">Outstanding</th><th className="text-center">Status</th></tr></thead>
              <tbody>
                {recent.length === 0 ? (
                  <tr><td colSpan={7} className="text-center text-muted py-4">No loans found.</td></tr>
                ) : recent.map((loan) => (
                  <tr key={loan._id}>
                    <td className="small fw-semibold">{loan.customerName}</td>
                    <td className="small"><Link to={`/loans/${loan._id}`}>{loan.loanNumber}</Link></td>
                    <td className="small text-muted">{loanProductSummary(loan)}</td>
                    <td className="text-end small">{formatMoney(loan.totalAmount)}</td>
                    <td className="text-end small text-success">{formatMoney(loan.amountPaid)}</td>
                    <td className="text-end small text-danger">{formatMoney(loan.outstandingBalance)}</td>
                    <td className="text-center"><StatusBadge value={loanStatusForBadge(loan)} /></td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        </Col>
      </Row>
    </div>
  )
}
