import { useCallback, useEffect, useMemo, useState } from 'react'
import { Alert, Badge, Button, Card, Col, Form, Modal, Nav, Row, Spinner, Table } from 'react-bootstrap'
import { useSearchParams } from 'react-router-dom'
import api, { getError } from '../../api/client'
import { useAuth } from '../../context/AuthContext'
import { formatMoney } from '../../context/LanguageContext'
import InvoiceFormModal from '../../components/financial/InvoiceFormModal'
import Loading from '../../components/common/Loading'
import { INVOICE_STATUS, RECON_STATUS, exportReportFile, presetRange } from '../../utils/financial'

const tabs = [
  ['overview', 'Overview', 'bi-speedometer2'],
  ['purchase', 'Purchase EBM', 'bi-cart4'],
  ['sales', 'Sales EBM', 'bi-receipt'],
  ['reconciliation', 'Reconciliation', 'bi-diagram-3'],
  ['vat', 'VAT', 'bi-percent'],
  ['settings', 'Tax & Settings', 'bi-sliders'],
  ['reports', 'Reports', 'bi-file-earmark-bar-chart']
]

const dateParams = (range) => range.from && range.to ? { from: range.from, to: range.to } : {}

export default function FinancialIntelligence() {
  const { hasPermission } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const tabParam = searchParams.get('tab')
  const tab = tabs.some(([key]) => key === tabParam) ? tabParam : 'overview'
  const [preset, setPreset] = useState('month')
  const [custom, setCustom] = useState(presetRange('month'))
  const [range, setRange] = useState(presetRange('month'))
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [dashboard, setDashboard] = useState(null)
  const [purchases, setPurchases] = useState([])
  const [sales, setSales] = useState([])
  const [reconciliations, setReconciliations] = useState([])
  const [vat, setVat] = useState(null)
  const [settings, setSettings] = useState(null)
  const [taxRates, setTaxRates] = useState([])
  const [invoiceModal, setInvoiceModal] = useState({ show: false, type: 'PURCHASE', editing: null })
  const [runModal, setRunModal] = useState(null)
  const [resolveModal, setResolveModal] = useState(null)
  const [voidModal, setVoidModal] = useState(null)
  const [newRate, setNewRate] = useState({ name: '', code: '', ratePercent: 0, appliesTo: 'BOTH', inputRecoverable: true, effectiveFrom: '' })

  const params = useMemo(() => dateParams(range), [range])

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const calls = [
        api.get('/financial/dashboard', { params }),
        api.get('/financial/invoices/PURCHASE', { params: { ...params, limit: 100 } }),
        api.get('/financial/invoices/SALES', { params: { ...params, limit: 100 } }),
        api.get('/financial/reconciliation', { params: { ...params, limit: 100 } }),
        api.get('/financial/vat', { params }),
        api.get('/financial/settings'),
        api.get('/financial/tax-rates', { params: { activeOnly: 'false' } })
      ]
      const results = await Promise.allSettled(calls)
      if (results[0].status === 'fulfilled') setDashboard(results[0].value.data.data)
      if (results[1].status === 'fulfilled') setPurchases(results[1].value.data.data.invoices || [])
      if (results[2].status === 'fulfilled') setSales(results[2].value.data.data.invoices || [])
      if (results[3].status === 'fulfilled') setReconciliations(results[3].value.data.data.reconciliations || [])
      if (results[4].status === 'fulfilled') setVat(results[4].value.data.data)
      if (results[5].status === 'fulfilled') setSettings(results[5].value.data.data.settings)
      if (results[6].status === 'fulfilled') setTaxRates(results[6].value.data.data.rates || [])
      const failed = results.find((r) => r.status === 'rejected')
      if (failed) setError(getError(failed.reason))
    } finally {
      setLoading(false)
    }
  }, [params])

  useEffect(() => { load() }, [load])

  const selectTab = (key) => {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous)
      if (key === 'overview') next.delete('tab')
      else next.set('tab', key)
      return next
    }, { replace: true })
  }

  const applyPreset = (key) => {
    setPreset(key)
    if (key === 'custom') setRange(custom)
    else setRange(presetRange(key))
  }

  const refreshAndNotify = async (message) => {
    setSuccess(message)
    await load()
  }

  const approve = async (type, invoice) => {
    if (!hasPermission('financial.invoices.approve')) return
    setError('')
    try {
      await api.post(`/financial/invoices/${type}/${invoice._id}/approve`)
      await refreshAndNotify('Invoice approved.')
    } catch (err) { setError(getError(err)) }
  }

  const runRecon = async (invoiceType, invoiceId, transactionId = '') => {
    try {
      await api.post('/financial/reconciliation/run', { invoiceType, invoiceId, transactionId })
      setRunModal(null)
      await refreshAndNotify('Reconciliation completed.')
    } catch (err) { setError(getError(err)) }
  }

  const resolveRecon = async (reconciliationId, note) => {
    try {
      await api.post(`/financial/reconciliation/${reconciliationId}/resolve`, { resolutionNote: note })
      setResolveModal(null)
      await refreshAndNotify('Discrepancy resolved and recorded.')
    } catch (err) { setError(getError(err)) }
  }

  const saveSettings = async (e) => {
    e.preventDefault()
    try {
      await api.put('/financial/settings', settings)
      await refreshAndNotify('Financial settings saved.')
    } catch (err) { setError(getError(err)) }
  }

  const createTaxRate = async (e) => {
    e.preventDefault()
    try {
      await api.post('/financial/tax-rates', newRate)
      setNewRate({ name: '', code: '', ratePercent: 0, appliesTo: 'BOTH', inputRecoverable: true, effectiveFrom: '' })
      await refreshAndNotify('Tax rate saved.')
    } catch (err) { setError(getError(err)) }
  }

  const voidInvoice = async (type, invoice, reason) => {
    try {
      await api.post(`/financial/invoices/${type}/${invoice._id}/void`, { reason })
      setVoidModal(null)
      await refreshAndNotify('Invoice voided with audit trail.')
    } catch (err) { setError(getError(err)) }
  }

  if (!dashboard && loading) return <Loading full />

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
        <div>
          <h4 className="fw-bold mb-0" style={{ color: '#0d3b66' }}>
            <i className="bi bi-bank me-2" />Financial Intelligence
          </h4>
          <div className="text-muted small">EBM invoices, VAT, reconciliation and profitability</div>
        </div>
        <div className="d-flex flex-wrap gap-2">
          <Form.Select size="sm" value={preset} onChange={(e) => applyPreset(e.target.value)} style={{ width: 145 }}>
            <option value="today">Today</option>
            <option value="week">This Week</option>
            <option value="month">This Month</option>
            <option value="last-month">Last Month</option>
            <option value="quarter">This Quarter</option>
            <option value="year">This Year</option>
            <option value="custom">Custom Range</option>
          </Form.Select>
          {preset === 'custom' && (
            <>
              <Form.Control size="sm" type="date" value={custom.from} onChange={(e) => setCustom((x) => ({ ...x, from: e.target.value }))} style={{ width: 145 }} />
              <Form.Control size="sm" type="date" value={custom.to} onChange={(e) => setCustom((x) => ({ ...x, to: e.target.value }))} style={{ width: 145 }} />
              <Button size="sm" variant="primary" onClick={() => setRange(custom)}>Apply</Button>
            </>
          )}
        </div>
      </div>

      {error && <Alert variant="danger" dismissible onClose={() => setError('')} className="py-2">{error}</Alert>}
      {success && <Alert variant="success" dismissible onClose={() => setSuccess('')} className="py-2">{success}</Alert>}

      <Nav variant="pills" className="gap-1 mb-3 overflow-auto flex-nowrap">
        {tabs.map(([key, label, icon]) => (
          <Nav.Item key={key}>
            <Nav.Link active={tab === key} onClick={() => selectTab(key)} className="small text-nowrap">
              <i className={`bi ${icon} me-1`} />{label}
            </Nav.Link>
          </Nav.Item>
        ))}
      </Nav>

      {loading && <div className="text-muted small mb-2"><Spinner size="sm" className="me-1" />Refreshing financial data…</div>}

      {tab === 'overview' && dashboard && (
        <>
          <Row className="g-3 mb-3">
            {[
              ['EBM Purchases', dashboard.cards.totalEbmPurchases, 'bi-cart4', 'primary'],
              ['EBM Sales', dashboard.cards.totalEbmSales, 'bi-receipt', 'success'],
              ['Cost of Goods Sold', dashboard.cards.costOfGoodsSold, 'bi-box-seam', 'secondary'],
              ['Gross Profit', dashboard.cards.grossProfit, 'bi-graph-up', 'info'],
              ['Operating Expenses', dashboard.cards.operatingExpenses, 'bi-receipt-cutoff', 'warning'],
              ['Net Profit', dashboard.cards.netProfit, dashboard.cards.netProfit >= 0 ? 'bi-trophy' : 'bi-exclamation-triangle', dashboard.cards.netProfit >= 0 ? 'success' : 'danger'],
              ['Profit Margin', `${dashboard.cards.profitMargin}%`, 'bi-percent', 'primary'],
              ['VAT Position', dashboard.cards.vatPosition, 'bi-bank', dashboard.cards.vatPosition > 0 ? 'danger' : 'success']
            ].map(([label, value, icon, color]) => (
              <Col xl={3} md={4} sm={6} key={label}>
                <Card body className="h-100">
                  <div className="d-flex justify-content-between"><span className="small text-muted">{label}</span><i className={`bi ${icon} text-${color}`} /></div>
                  <div className="fs-5 fw-bold mt-1">{typeof value === 'number' ? formatMoney(value) : value}</div>
                </Card>
              </Col>
            ))}
          </Row>
          <Row className="g-3">
            <Col lg={8}>
              <Card body>
                <Card.Title className="fs-6">Profit Trend</Card.Title>
                <div className="table-responsive">
                  <Table size="sm" hover>
                    <thead><tr><th>Period</th><th className="text-end">Net Sales</th><th className="text-end">COGS</th><th className="text-end">Net Profit</th></tr></thead>
                    <tbody>
                      {(dashboard.trend || []).map((r) => <tr key={r.label}><td>{r.label}</td><td className="text-end">{formatMoney(r.sales)}</td><td className="text-end">{formatMoney(r.cogs)}</td><td className={`text-end fw-semibold ${r.netProfit >= 0 ? 'text-success' : 'text-danger'}`}>{formatMoney(r.netProfit)}</td></tr>)}
                    </tbody>
                  </Table>
                </div>
              </Card>
            </Col>
            <Col lg={4}>
              <Card body className="h-100">
                <Card.Title className="fs-6">Business Health Insights</Card.Title>
                {(dashboard.insights || []).map((i, n) => (
                  <Alert key={n} variant={i.type === 'positive' ? 'success' : i.type === 'negative' ? 'danger' : i.type === 'warning' ? 'warning' : 'info'} className="py-2 small mb-2">
                    <strong>{i.title}</strong><div>{i.message}</div>
                  </Alert>
                ))}
              </Card>
            </Col>
          </Row>
        </>
      )}

      {(tab === 'purchase' || tab === 'sales') && (
        <InvoiceTable
          type={tab === 'purchase' ? 'PURCHASE' : 'SALES'}
          rows={tab === 'purchase' ? purchases : sales}
          onCreate={() => setInvoiceModal({ show: true, type: tab === 'purchase' ? 'PURCHASE' : 'SALES', editing: null })}
          onEdit={(invoice) => setInvoiceModal({ show: true, type: tab === 'purchase' ? 'PURCHASE' : 'SALES', editing: invoice })}
          onApprove={(invoice) => approve(tab === 'purchase' ? 'PURCHASE' : 'SALES', invoice)}
          onRun={(invoice) => setRunModal({ type: tab === 'purchase' ? 'PURCHASE' : 'SALES', invoice })}
          onVoid={(invoice) => setVoidModal({ type: tab === 'purchase' ? 'PURCHASE' : 'SALES', invoice })}
          canApprove={hasPermission('financial.invoices.approve')}
          canReconcile={hasPermission('financial.reconcile')}
          canVoid={hasPermission('financial.invoices.void')}
        />
      )}

      {tab === 'reconciliation' && (
        <Card body>
          <div className="d-flex justify-content-between mb-2"><h6 className="fw-semibold mb-0">Invoice Reconciliation</h6></div>
          <div className="table-responsive">
            <Table size="sm" hover>
              <thead><tr><th>Type</th><th>Invoice</th><th>Transaction</th><th>Status</th><th>Score</th><th>Issues</th><th /></tr></thead>
              <tbody>
                {reconciliations.length === 0 && <tr><td colSpan={7} className="text-center text-muted py-3">No reconciliation records</td></tr>}
                {reconciliations.map((r) => (
                  <tr key={r._id}>
                    <td>{r.invoiceType}</td>
                    <td>{r.invoiceNumber}</td>
                    <td>{r.transactionNumber || '-'}</td>
                    <td><Badge bg={RECON_STATUS[r.status]?.color || 'secondary'}>{RECON_STATUS[r.status]?.label || r.status}</Badge></td>
                    <td>{r.score}%</td>
                    <td>{(r.discrepancies || []).length}</td>
                    <td className="text-end">
                      {hasPermission('financial.reconcile') && r.status !== 'MATCHED' && (
                        <Button size="sm" variant="outline-primary" onClick={() => setResolveModal(r)}>Resolve</Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        </Card>
      )}

      {tab === 'vat' && vat && (
        <Row className="g-3">
          {[
            ['Output VAT', vat.outputVat],
            ['Input VAT', vat.inputVat],
            ['Recoverable Input VAT', vat.recoverableInputVat],
            ['Non-recoverable Input VAT', vat.nonRecoverableInputVat],
            ['Net VAT Position', vat.netVatPosition],
            ['Taxable Sales', vat.taxableSales],
            ['Taxable Purchases', vat.taxablePurchases],
            ['Exempt Sales', vat.taxExemptSales]
          ].map(([label, value]) => (
            <Col md={3} sm={6} key={label}><Card body><div className="small text-muted">{label}</div><div className="fs-5 fw-bold">{formatMoney(value)}</div></Card></Col>
          ))}
          <Col xs={12}><Alert variant="info" className="small mb-0">{vat.notes?.join(' ')}</Alert></Col>
        </Row>
      )}

      {tab === 'settings' && settings && (
        <Card body>
          <Form onSubmit={saveSettings}>
            <Row className="g-3">
              <Col md={3}><Form.Label>Costing Method</Form.Label><Form.Select value={settings.costingMethod} onChange={(e) => setSettings({ ...settings, costingMethod: e.target.value })}><option>FIFO</option><option>WAC</option></Form.Select></Col>
              <Col md={3}><Form.Label>Currency</Form.Label><Form.Control value={settings.currency} onChange={(e) => setSettings({ ...settings, currency: e.target.value })} /></Col>
              <Col md={3}><Form.Check className="mt-4" label="Tax registered" checked={settings.taxRegistered} onChange={(e) => setSettings({ ...settings, taxRegistered: e.target.checked })} /></Col>
              <Col md={3}><Form.Check className="mt-4" label="VAT enabled" checked={settings.vatEnabled} onChange={(e) => setSettings({ ...settings, vatEnabled: e.target.checked })} /></Col>
              <Col md={4}><Form.Label>Company TIN</Form.Label><Form.Control value={settings.companyTin || ''} onChange={(e) => setSettings({ ...settings, companyTin: e.target.value })} /></Col>
              <Col md={4}><Form.Label>Income tax rate %</Form.Label><Form.Control type="number" min="0" max="100" value={settings.incomeTaxRatePercent || 0} onChange={(e) => setSettings({ ...settings, incomeTaxRatePercent: Number(e.target.value) })} /></Col>
              <Col md={4}><Form.Check className="mt-4" label="Enable estimated income tax" checked={settings.incomeTaxEnabled} onChange={(e) => setSettings({ ...settings, incomeTaxEnabled: e.target.checked })} /></Col>
            </Row>
            {hasPermission('financial.settings.manage') && <Button className="mt-3" type="submit">Save settings</Button>}
          </Form>
          <hr />
          <h6>Configured Tax Rates</h6>
          {hasPermission('financial.tax.manage') && (
            <Form onSubmit={createTaxRate} className="border rounded p-3 mb-3">
              <Row className="g-2 align-items-end">
                <Col md={3}><Form.Label className="small">Rate name</Form.Label><Form.Control size="sm" required value={newRate.name} onChange={(e) => setNewRate({ ...newRate, name: e.target.value })} /></Col>
                <Col md={2}><Form.Label className="small">Code</Form.Label><Form.Control size="sm" value={newRate.code} onChange={(e) => setNewRate({ ...newRate, code: e.target.value })} /></Col>
                <Col md={1}><Form.Label className="small">Rate %</Form.Label><Form.Control size="sm" type="number" min="0" max="100" required value={newRate.ratePercent} onChange={(e) => setNewRate({ ...newRate, ratePercent: Number(e.target.value) })} /></Col>
                <Col md={2}><Form.Label className="small">Applies to</Form.Label><Form.Select size="sm" value={newRate.appliesTo} onChange={(e) => setNewRate({ ...newRate, appliesTo: e.target.value })}><option>BOTH</option><option>PURCHASE</option><option>SALES</option></Form.Select></Col>
                <Col md={2}><Form.Label className="small">Effective from</Form.Label><Form.Control size="sm" type="date" required value={newRate.effectiveFrom} onChange={(e) => setNewRate({ ...newRate, effectiveFrom: e.target.value })} /></Col>
                <Col md={1}><Form.Check className="mt-4" label="Recover" checked={newRate.inputRecoverable} onChange={(e) => setNewRate({ ...newRate, inputRecoverable: e.target.checked })} /></Col>
                <Col md={1}><Button size="sm" type="submit">Add</Button></Col>
              </Row>
            </Form>
          )}
          <Table size="sm"><thead><tr><th>Name</th><th>Rate</th><th>Applies To</th><th>Effective From</th><th>Purchase Recoverable</th><th>Active</th></tr></thead><tbody>{taxRates.map((r) => <tr key={r._id}><td>{r.name}</td><td>{r.ratePercent}%</td><td>{r.appliesTo}</td><td>{r.effectiveFrom ? new Date(r.effectiveFrom).toLocaleDateString() : '-'}</td><td>{r.inputRecoverable ? 'Yes' : 'No'}</td><td>{r.isActive ? 'Yes' : 'No'}</td></tr>)}</tbody></Table>
        </Card>
      )}

      {tab === 'reports' && (
        <Card body>
          <h6>Financial Reports</h6>
          <Row className="g-2">
            {[
              ['profit-loss', 'Profit & Loss'],
              ['purchase-ebm', 'Purchase EBM'],
              ['sales-ebm', 'Sales EBM'],
              ['vat', 'VAT'],
              ['reconciliation', 'Reconciliation'],
              ['inventory-valuation', 'Inventory Valuation'],
              ['unmatched', 'Unmatched Invoices']
            ].map(([key, label]) => (
              <Col md={4} sm={6} key={key}>
                <Card body className="border">
                  <div className="fw-semibold mb-2">{label}</div>
                  <div className="d-flex gap-2">
                    <Button size="sm" variant="outline-primary" onClick={() => exportReportFile({ report: key, format: 'pdf', ...params })}>PDF</Button>
                    <Button size="sm" variant="outline-success" onClick={() => exportReportFile({ report: key, format: 'excel', ...params })}>Excel</Button>
                  </div>
                </Card>
              </Col>
            ))}
          </Row>
        </Card>
      )}

      <InvoiceFormModal
        show={invoiceModal.show}
        onHide={() => setInvoiceModal((x) => ({ ...x, show: false }))}
        type={invoiceModal.type}
        editing={invoiceModal.editing}
        onSaved={load}
      />
      {runModal && <RunReconciliationModal modal={runModal} onHide={() => setRunModal(null)} onRun={runRecon} />}
      {resolveModal && <ResolveModal reconciliation={resolveModal} onHide={() => setResolveModal(null)} onResolve={resolveRecon} />}
      {voidModal && <VoidModal modal={voidModal} onHide={() => setVoidModal(null)} onVoid={voidInvoice} />}
    </div>
  )
}

function InvoiceTable({ type, rows, onCreate, onEdit, onApprove, onRun, onVoid, canApprove, canReconcile, canVoid }) {
  const isPurchase = type === 'PURCHASE'
  return (
    <Card body>
      <div className="d-flex justify-content-between align-items-center mb-2">
        <h6 className="fw-semibold mb-0">{isPurchase ? 'Purchase' : 'Sales'} EBM Invoices</h6>
        <Button size="sm" onClick={onCreate}><i className="bi bi-plus-lg me-1" />Register invoice</Button>
      </div>
      <div className="table-responsive">
        <Table size="sm" hover>
          <thead><tr><th>Invoice</th><th>Date</th><th>{isPurchase ? 'Supplier' : 'Customer'}</th><th className="text-end">Taxable</th><th className="text-end">VAT</th><th className="text-end">Total</th><th>Status</th><th>Reconciliation</th><th /></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={9} className="text-center text-muted py-3">No invoices in this period</td></tr>}
            {rows.map((r) => (
              <tr key={r._id}>
                <td className="fw-semibold">{r.invoiceNumber}</td>
                <td>{r.invoiceDate ? new Date(r.invoiceDate).toLocaleDateString() : '-'}</td>
                <td>{isPurchase ? r.supplierName : r.customerName}</td>
                <td className="text-end">{formatMoney(r.taxableAmount)}</td>
                <td className="text-end">{formatMoney(r.vatAmount)}</td>
                <td className="text-end fw-semibold">{formatMoney(r.totalAmount)}</td>
                <td><Badge bg={INVOICE_STATUS[r.status]?.color || 'secondary'}>{INVOICE_STATUS[r.status]?.label || r.status}</Badge></td>
                <td><Badge bg={RECON_STATUS[r.reconciliationStatus]?.color || 'secondary'}>{RECON_STATUS[r.reconciliationStatus]?.label || r.reconciliationStatus}</Badge></td>
                <td className="text-end text-nowrap">
                  {r.document && <Button size="sm" variant="outline-secondary" className="me-1" onClick={() => window.open(`/api/financial/documents/${r.document._id || r.document}/preview`, '_blank')}><i className="bi bi-eye" /></Button>}
                  {r.status !== 'APPROVED' && r.status !== 'VOID' && <Button size="sm" variant="outline-primary" className="me-1" onClick={() => onEdit(r)}><i className="bi bi-pencil" /></Button>}
                  {r.status !== 'APPROVED' && r.status !== 'VOID' && canApprove && <Button size="sm" variant="outline-success" className="me-1" onClick={() => onApprove(r)}>Approve</Button>}
                  {canReconcile && r.status !== 'VOID' && <Button size="sm" variant="outline-info" onClick={() => onRun(r)}>Reconcile</Button>}
                  {canVoid && r.status !== 'VOID' && <Button size="sm" variant="outline-danger" className="ms-1" onClick={() => onVoid(r)}>Void</Button>}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
    </Card>
  )
}

function RunReconciliationModal({ modal, onHide, onRun }) {
  const [candidates, setCandidates] = useState([])
  const [selected, setSelected] = useState('')
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    api.get('/financial/reconciliation/candidates', {
      params: { invoiceType: modal.type, invoiceId: modal.invoice._id }
    }).then((r) => setCandidates(r.data.data?.candidates || r.data.data || []))
      .catch((err) => setError(getError(err)))
  }, [modal])

  const submit = async () => {
    setRunning(true)
    setError('')
    try {
      await onRun(modal.type, modal.invoice._id, selected)
    } catch (err) {
      setError(getError(err))
    } finally {
      setRunning(false)
    }
  }

  return (
    <Modal show onHide={onHide} centered>
      <Modal.Header closeButton><Modal.Title className="fs-6">Reconcile {modal.invoice.invoiceNumber}</Modal.Title></Modal.Header>
      <Modal.Body>
        {error && <Alert variant="danger" className="py-2">{error}</Alert>}
        <Form.Label>Match an existing transaction</Form.Label>
        <Form.Select value={selected} onChange={(e) => setSelected(e.target.value)}>
          <option value="">Automatic / existing link</option>
          {candidates.map((c) => (
            <option key={c.transactionId} value={c.transactionId}>
              {c.transactionNumber} · {formatMoney(c.total)} · {Math.round(c.score)}% match
            </option>
          ))}
        </Form.Select>
        {!candidates.length && <div className="small text-muted mt-2">No close candidate was found. Automatic matching will still compare the current link.</div>}
      </Modal.Body>
      <Modal.Footer>
        <Button variant="light" onClick={onHide}>Cancel</Button>
        <Button disabled={running} onClick={submit}>{running ? 'Running…' : 'Run reconciliation'}</Button>
      </Modal.Footer>
    </Modal>
  )
}

function ResolveModal({ reconciliation, onHide, onResolve }) {
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    if (!note.trim()) {
      setError('A resolution explanation is required.')
      return
    }
    setSaving(true)
    setError('')
    try {
      await onResolve(reconciliation._id, note)
    } catch (err) {
      setError(getError(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal show onHide={onHide} centered>
      <Modal.Header closeButton><Modal.Title className="fs-6">Resolve reconciliation</Modal.Title></Modal.Header>
      <Modal.Body>
        {error && <Alert variant="danger" className="py-2">{error}</Alert>}
        {(reconciliation.discrepancies || []).length > 0 && (
          <Alert variant="warning" className="small">
            {(reconciliation.discrepancies || []).map((d, i) => <div key={i}>{d.message}</div>)}
          </Alert>
        )}
        <Form.Group>
          <Form.Label>Resolution explanation *</Form.Label>
          <Form.Control as="textarea" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
        </Form.Group>
      </Modal.Body>
      <Modal.Footer>
        <Button variant="light" onClick={onHide}>Cancel</Button>
        <Button disabled={saving} onClick={submit}>{saving ? 'Saving…' : 'Resolve mismatch'}</Button>
      </Modal.Footer>
    </Modal>
  )
}

function VoidModal({ modal, onHide, onVoid }) {
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    if (!reason.trim()) {
      setError('A void reason is required.')
      return
    }
    setSaving(true)
    setError('')
    try {
      await onVoid(modal.type, modal.invoice, reason)
    } catch (err) {
      setError(getError(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal show onHide={onHide} centered>
      <Modal.Header closeButton><Modal.Title className="fs-6">Void EBM invoice</Modal.Title></Modal.Header>
      <Modal.Body>
        {error && <Alert variant="danger" className="py-2">{error}</Alert>}
        <Alert variant="warning" className="small">Voiding preserves the record and audit history. It does not reverse an existing purchase or sale.</Alert>
        <Form.Group>
          <Form.Label>Void reason *</Form.Label>
          <Form.Control as="textarea" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Form.Group>
      </Modal.Body>
      <Modal.Footer>
        <Button variant="light" onClick={onHide}>Cancel</Button>
        <Button variant="danger" disabled={saving} onClick={submit}>{saving ? 'Voiding…' : 'Void invoice'}</Button>
      </Modal.Footer>
    </Modal>
  )
}
