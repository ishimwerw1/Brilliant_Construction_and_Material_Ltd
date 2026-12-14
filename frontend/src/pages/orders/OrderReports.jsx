import { useCallback, useEffect, useMemo, useState } from 'react'
import { Card, Row, Col, Form, Button, Table, Alert } from 'react-bootstrap'
import { Link } from 'react-router-dom'
import api, { getError } from '../../api/client'
import StatCard from '../../components/common/StatCard'
import StatusBadge from '../../components/common/StatusBadge'
import Chart, { barChart } from '../../components/common/Charts'
import { formatMoney } from '../../context/LanguageContext'
import { downloadCsv } from '../../utils/export'
import { formatDate } from '../../utils/orderUtils'

export default function OrderReports() {
  const [data, setData] = useState(null)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [applied, setApplied] = useState({ from: '', to: '' })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const { data: res } = await api.get('/orders/reports', { params: applied })
      setData(res.data)
    } catch (err) {
      setError(getError(err))
    } finally {
      setLoading(false)
    }
  }, [applied])

  useEffect(() => { load() }, [load])

  const monthlyChart = useMemo(() => {
    if (!data?.monthly) return null
    return barChart(data.monthly.map((m) => m._id), data.monthly.map((m) => m.value), 'Order value')
  }, [data])

  const stats = data?.stats || {}

  const exportMonthly = () => {
    downloadCsv('order-report-monthly', data?.monthly || [], [
      { key: (m) => m._id, label: 'Month' },
      { key: (m) => m.count, label: 'Orders' },
      { key: (m) => m.value, label: 'Value' },
      { key: (m) => m.cancelled, label: 'Cancelled' }
    ])
  }

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <div>
          <h4 className="fw-bold mb-0" style={{ color: '#0d3b66' }}><i className="bi bi-bar-chart-line me-2" />Order Reports</h4>
          <small className="text-muted">Order volume, value and customer/product performance.</small>
        </div>
        <div className="d-flex gap-2 flex-wrap">
          <Button as={Link} to="/orders" variant="outline-primary" size="sm"><i className="bi bi-list-ul me-1" />All Orders</Button>
          <Button variant="outline-secondary" size="sm" onClick={exportMonthly} disabled={!data?.monthly?.length}><i className="bi bi-download me-1" />Export Monthly</Button>
        </div>
      </div>

      {error && <Alert variant="danger" dismissible onClose={() => setError('')} className="py-2 small">{error}</Alert>}

      <Card className="mb-3">
        <Card.Body className="py-2">
          <Form onSubmit={(e) => { e.preventDefault(); setApplied({ from, to }) }} className="row g-2 align-items-end">
            <Col xs={6} md={3}>
              <Form.Label className="small fw-semibold mb-1">From</Form.Label>
              <Form.Control size="sm" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            </Col>
            <Col xs={6} md={3}>
              <Form.Label className="small fw-semibold mb-1">To</Form.Label>
              <Form.Control size="sm" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
            </Col>
            <Col xs={12} md={6} className="d-flex gap-2">
              <Button size="sm" type="submit" variant="primary"><i className="bi bi-funnel me-1" />Apply</Button>
              <Button size="sm" type="button" variant="light" className="border" onClick={() => { setFrom(''); setTo(''); setApplied({ from: '', to: '' }) }}>Clear</Button>
              {data?.range && <span className="small text-muted align-self-center ms-2">{formatDate(data.range.from)} → {formatDate(data.range.to)}</span>}
            </Col>
          </Form>
        </Card.Body>
      </Card>

      <Row className="g-3 mb-3">
        <Col xs={6} lg={3}><StatCard icon="bi-clipboard-check" color="primary" label="Total Orders" value={(stats.total || 0).toLocaleString()} /></Col>
        <Col xs={6} lg={3}><StatCard icon="bi-currency-exchange" color="info" label="Order Value" value={formatMoney(stats.value)} /></Col>
        <Col xs={6} lg={3}><StatCard icon="bi-check2-circle" color="success" label="Completed Value" value={formatMoney(stats.completedValue)} /></Col>
        <Col xs={6} lg={3}><StatCard icon="bi-exclamation-octagon" color="danger" label="Outstanding" value={formatMoney(stats.outstanding)} /></Col>
      </Row>

      <Row className="g-3">
        <Col lg={7}>
          <Card className="h-100">
            <Card.Header className="bg-white fw-semibold small"><i className="bi bi-graph-up me-2 text-primary" />Monthly Order Value</Card.Header>
            <Card.Body style={{ height: 300 }}>
              {loading ? (
                <div className="h-100 d-flex align-items-center justify-content-center text-muted"><span className="spinner-border spinner-border-sm me-2" />Loading...</div>
              ) : data?.monthly?.length ? (
                <Chart type="bar" {...monthlyChart} />
              ) : (
                <div className="h-100 d-flex align-items-center justify-content-center text-muted">No data for this range.</div>
              )}
            </Card.Body>
          </Card>
        </Col>

        <Col lg={5}>
          <Card className="h-100">
            <Card.Header className="bg-white fw-semibold small"><i className="bi bi-pie-chart me-2 text-primary" />Status Breakdown</Card.Header>
            <Table size="sm" hover responsive className="mb-0 align-middle">
              <thead><tr><th>Status</th><th className="text-center">Orders</th><th className="text-end">Value</th><th className="text-end">Outstanding</th></tr></thead>
              <tbody>
                {(data?.statusBreakdown || []).length === 0 ? (
                  <tr><td colSpan={4} className="text-center text-muted py-4">No data.</td></tr>
                ) : data.statusBreakdown.map((row) => (
                  <tr key={row._id}>
                    <td><StatusBadge value={row._id} /></td>
                    <td className="text-center small">{row.count}</td>
                    <td className="text-end small">{formatMoney(row.value)}</td>
                    <td className="text-end small text-danger">{formatMoney(row.outstanding)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        </Col>

        <Col lg={6}>
          <Card>
            <Card.Header className="bg-white fw-semibold small"><i className="bi bi-people me-2 text-primary" />Top Customers</Card.Header>
            <Table size="sm" hover responsive className="mb-0 align-middle">
              <thead><tr><th>Customer</th><th className="text-center">Orders</th><th className="text-end">Value</th><th className="text-end">Outstanding</th></tr></thead>
              <tbody>
                {(data?.topCustomers || []).length === 0 ? (
                  <tr><td colSpan={4} className="text-center text-muted py-4">No data.</td></tr>
                ) : data.topCustomers.map((row) => (
                  <tr key={row._id}>
                    <td className="small"><div className="fw-semibold">{row.name || '—'}</div><div className="text-muted">{row.phone || ''}</div></td>
                    <td className="text-center small">{row.count}</td>
                    <td className="text-end small">{formatMoney(row.value)}</td>
                    <td className="text-end small text-danger">{formatMoney(row.outstanding)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        </Col>

        <Col lg={6}>
          <Card>
            <Card.Header className="bg-white fw-semibold small"><i className="bi bi-box-seam me-2 text-primary" />Top Products</Card.Header>
            <Table size="sm" hover responsive className="mb-0 align-middle">
              <thead><tr><th>Product</th><th className="text-center">Qty Ordered</th><th className="text-end">Value</th></tr></thead>
              <tbody>
                {(data?.topProducts || []).length === 0 ? (
                  <tr><td colSpan={3} className="text-center text-muted py-4">No data.</td></tr>
                ) : data.topProducts.map((row) => (
                  <tr key={row._id}>
                    <td className="small">{row._id}</td>
                    <td className="text-center small">{row.quantity}</td>
                    <td className="text-end small">{formatMoney(row.value)}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>
        </Col>
      </Row>

      <div className="text-muted small mt-3">
        <i className="bi bi-info-circle me-1" />Orders remain separate from sales. Only completed orders contribute a linked sale, and cancelled orders are excluded from customer/product totals here.
      </div>
    </div>
  )
}
