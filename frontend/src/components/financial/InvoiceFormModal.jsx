import { useCallback, useEffect, useMemo, useState } from 'react'
import { Alert, Badge, Button, Col, Form, Modal, Row, Table } from 'react-bootstrap'
import api, { getError } from '../../api/client'
import { formatMoney } from '../../context/LanguageContext'
import CustomerSearchSelect from '../common/CustomerSearchSelect'
import SupplierSearchSelect from '../common/SupplierSearchSelect'
import ProductSearchSelect from '../common/ProductSearchSelect'
import { lineTotals, num, todayStr } from '../../utils/financial'

const emptyItem = () => ({
  product: '',
  productName: '',
  sku: '',
  description: '',
  quantity: 1,
  unit: 'piece',
  unitPrice: '',
  discount: 0,
  taxRate: '',
  taxRatePercent: 0,
  vatRecoverable: true
})

const emptyForm = (type) => ({
  invoiceNumber: '',
  invoiceDate: todayStr(),
  invoiceType: type === 'PURCHASE' ? 'PURCHASE' : 'SALE',
  partyId: '',
  partyName: '',
  partyTin: '',
  partyPhone: '',
  partyEmail: '',
  partyContact: '',
  currency: 'RWF',
  paymentStatus: 'UNPAID',
  amountPaid: '',
  paymentMethod: 'CASH',
  notes: '',
  related: '',
  items: [emptyItem()]
})

const normalizeItems = (invoice) =>
  (invoice.items || []).map((it) => ({
    product: it.product?._id || it.product || '',
    productName: it.productName || '',
    sku: it.sku || '',
    description: it.description || '',
    quantity: num(it.quantity) || 1,
    unit: it.unit || 'piece',
    unitPrice: num(it.unitPrice),
    discount: num(it.discount),
    taxRate: it.taxRate?._id || it.taxRate || '',
    taxRatePercent: num(it.taxRatePercent),
    vatRecoverable: it.vatRecoverable !== false
  }))

export default function InvoiceFormModal({ show, onHide, type, editing, onSaved }) {
  const isPurchase = type === 'PURCHASE'
  const [form, setForm] = useState(() => emptyForm(type))
  const [parties, setParties] = useState([])
  const [rates, setRates] = useState([])
  const [transactions, setTransactions] = useState([])
  const [documentId, setDocumentId] = useState('')
  const [uploadedName, setUploadedName] = useState('')
  const [uploading, setUploading] = useState(false)
  const [ocrWarnings, setOcrWarnings] = useState([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [duplicates, setDuplicates] = useState(null)
  const [duplicateReason, setDuplicateReason] = useState('')

  const loadLookups = useCallback(async () => {
    const results = await Promise.allSettled([
      api.get(isPurchase ? '/suppliers' : '/customers', { params: { limit: 300 } }),
      api.get('/financial/tax-rates/form'),
      api.get(isPurchase ? '/purchases' : '/sales', { params: { limit: 200 } })
    ])
    const [partyRes, rateRes, txRes] = results
    setParties(
      partyRes.status === 'fulfilled'
        ? (isPurchase ? partyRes.value.data.data.suppliers : partyRes.value.data.data.customers) || []
        : []
    )
    setRates(rateRes.status === 'fulfilled' ? rateRes.value.data.data.rates || [] : [])
    setTransactions(
      txRes.status === 'fulfilled'
        ? (isPurchase ? txRes.value.data.data.purchases : txRes.value.data.data.sales) || []
        : []
    )
  }, [isPurchase])

  useEffect(() => {
    if (!show) return
    setError('')
    setDuplicates(null)
    setDuplicateReason('')
    setOcrWarnings([])
    setObservation()
    loadLookups()
    if (editing) {
      setForm({
        ...emptyForm(type),
        invoiceNumber: editing.invoiceNumber || '',
        invoiceDate: new Date(editing.invoiceDate || Date.now()).toISOString().slice(0, 10),
        invoiceType: editing.invoiceType || (isPurchase ? 'PURCHASE' : 'SALE'),
        partyId: editing[isPurchase ? 'supplier' : 'customer']?._id || editing[isPurchase ? 'supplier' : 'customer'] || '',
        partyName: editing[isPurchase ? 'supplierName' : 'customerName'] || '',
        partyTin: editing[isPurchase ? 'supplierTin' : 'customerTin'] || '',
        partyPhone: editing[isPurchase ? 'supplierPhone' : 'customerPhone'] || '',
        partyEmail: editing[isPurchase ? 'supplierEmail' : 'customerEmail'] || '',
        partyContact: editing.supplierContactName || '',
        currency: editing.currency || 'RWF',
        paymentStatus: editing.paymentStatus || 'UNPAID',
        amountPaid: editing.amountPaid ?? '',
        paymentMethod: editing.paymentMethod || 'CASH',
        notes: editing.notes || '',
        related: editing[isPurchase ? 'purchase' : 'sale']?._id || editing[isPurchase ? 'purchase' : 'sale'] || '',
        items: normalizeItems(editing)
      })
      setDocumentId('')
      setUploadedName(editing.attachment?.originalName || '')
    } else {
      setForm(emptyForm(type))
      setDocumentId('')
      setUploadedName('')
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show, editing, type])

  // Helper kept inside the effect to avoid stale setters in the dependency list.
  function setObservation() { /* no-op placeholder replaced below */ }

  const set = (patch) => setForm((prev) => ({ ...prev, ...patch }))

  const updateItem = (index, patch) => {
    setForm((prev) => ({
      ...prev,
      items: prev.items.map((item, i) => (i === index ? { ...item, ...patch } : item))
    }))
  }

  const addItem = () => setForm((prev) => ({ ...prev, items: [...prev.items, emptyItem()] }))
  const removeItem = (index) => setForm((prev) => ({
    ...prev,
    items: prev.items.length > 1 ? prev.items.filter((_, i) => i !== index) : [emptyItem()]
  }))

  const totals = useMemo(() => {
    const rows = form.items.map((it) => lineTotals(it))
    return rows.reduce(
      (acc, row) => ({
        taxable: acc.taxable + row.taxable,
        vat: acc.vat + row.vat,
        total: acc.total + row.total
      }),
      { taxable: 0, vat: 0, total: 0 }
    )
  }, [form.items])

  const onProductSelect = (index, product) => {
    updateItem(index, {
      product: product?._id || '',
      productName: product?.name || '',
      sku: product?.sku || '',
      unit: product?.unit || 'piece',
      unitPrice: product ? (isPurchase ? product.buyingPrice : product.sellingPrice) : ''
    })
  }

  const onPartySelect = (party) => {
    set({
      partyId: party?._id || '',
      partyName: party?.name || '',
      partyPhone: party?.phone || form.partyPhone,
      partyEmail: party?.email || form.partyEmail
    })
  }

  const onPartyClear = () => {
    set({ partyId: '', partyName: '', partyPhone: '', partyEmail: '' })
  }

  const selectedParty = form.partyId
    ? parties.find((p) => p._id === form.partyId) || {
        _id: form.partyId,
        name: form.partyName,
        phone: form.partyPhone,
        email: form.partyEmail
      }
    : null

  const PartySearch = isPurchase ? SupplierSearchSelect : CustomerSearchSelect

  const onRateChange = (index, rateId) => {
    const rate = rates.find((r) => r._id === rateId)
    updateItem(index, {
      taxRate: rateId,
      taxRatePercent: rate ? num(rate.ratePercent) : 0,
      ...(isPurchase && rate ? { vatRecoverable: rate.inputRecoverable !== false } : {})
    })
  }

  const handleUpload = async (file) => {
    if (!file) return
    setUploading(true)
    setError('')
    setOcrWarnings([])
    try {
      const data = new FormData()
      data.append('file', file)
      data.append('invoiceType', type)
      const response = await api.post('/financial/documents', data, {
        headers: { 'Content-Type': 'multipart/form-data' }
      })
      const result = response.data.data
      setDocumentId(result.document._id)
      setUploadedName(result.document.originalName)
      const draft = result.draft
      if (draft) {
        setForm((prev) => ({
          ...prev,
          invoiceNumber: draft.invoiceNumber || prev.invoiceNumber,
          invoiceDate: draft.invoiceDate || prev.invoiceDate,
          partyName: (isPurchase ? draft.supplierName : draft.customerName) || prev.partyName,
          partyTin: (isPurchase ? draft.supplierTin : draft.customerTin) || prev.partyTin,
          source: 'OCR',
          items: draft.items?.length
            ? draft.items.map((it) => ({
                ...emptyItem(),
                productName: it.productName || '',
                quantity: num(it.quantity) || 1,
                unit: it.unit || 'piece',
                unitPrice: num(it.unitPrice),
                taxRatePercent: num(it.vatRatePercent)
              }))
            : prev.items
        }))
        const warnings = [...(draft.warnings || [])]
        if (draft.missingFields?.length) warnings.unshift(`Missing fields to complete: ${draft.missingFields.join(', ')}`)
        setOcrWarnings(warnings)
      } else {
        setOcrWarnings([result.reason || 'Automatic extraction was not possible. Enter the invoice manually.'])
      }
      if (result.duplicateDocument) {
        setOcrWarnings((prev) => [
          ...prev,
          `The same document was already uploaded on ${new Date(result.duplicateDocument.createdAt).toLocaleString()}. Check for a duplicate invoice.`
        ])
      }
    } catch (err) {
      setError(getError(err))
    } finally {
      setUploading(false)
    }
  }

  const submit = async (e, allowDuplicate = false) => {
    e?.preventDefault()
    if (allowDuplicate && !duplicateReason.trim()) {
      setError('Enter a reason before saving an acknowledged duplicate invoice.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const payload = {
        invoiceNumber: form.invoiceNumber,
        invoiceDate: form.invoiceDate,
        invoiceType: form.invoiceType,
        currency: form.currency,
        paymentStatus: form.paymentStatus,
        amountPaid: form.amountPaid === '' ? 0 : num(form.amountPaid),
        paymentMethod: form.paymentMethod,
        notes: form.notes,
        source: form.source || 'MANUAL',
        [isPurchase ? 'supplier' : 'customer']: form.partyId || undefined,
        [isPurchase ? 'supplierName' : 'customerName']: form.partyName,
        [isPurchase ? 'supplierTin' : 'customerTin']: form.partyTin,
        [isPurchase ? 'supplierPhone' : 'customerPhone']: form.partyPhone,
        [isPurchase ? 'supplierEmail' : 'customerEmail']: form.partyEmail,
        ...(isPurchase ? { supplierContactName: form.partyContact } : {}),
        [isPurchase ? 'purchase' : 'sale']: form.related || undefined,
        allowDuplicate,
        duplicateReason: allowDuplicate ? duplicateReason.trim() : '',
        ...(documentId ? { document: documentId } : {}),
        items: form.items.map((it) => ({
          product: it.product || undefined,
          productName: it.productName,
          sku: it.sku,
          description: it.description,
          quantity: num(it.quantity),
          unit: it.unit,
          unitPrice: num(it.unitPrice),
          discount: num(it.discount),
          taxRate: it.taxRate || undefined,
          taxRatePercent: num(it.taxRatePercent),
          ...(isPurchase ? { vatRecoverable: it.vatRecoverable } : {})
        }))
      }
      if (editing) await api.put(`/financial/invoices/${type}/${editing._id}`, payload)
      else await api.post(`/financial/invoices/${type}`, payload)
      onSaved?.()
      onHide()
    } catch (err) {
      const found = err?.response?.data?.duplicates
      if (found?.length && !allowDuplicate) {
        setDuplicates(found)
      } else {
        setError(getError(err))
      }
    } finally {
      setSaving(false)
    }
  }

  const title = editing
    ? `Edit ${isPurchase ? 'Purchase' : 'Sales'} EBM Invoice`
    : `Register ${isPurchase ? 'Purchase' : 'Sales'} EBM Invoice`

  return (
    <Modal show={show} onHide={onHide} size="xl" centered backdrop="static" scrollable>
      <Form onSubmit={submit}>
        <Modal.Header closeButton>
          <Modal.Title className="fs-6 fw-bold">
            <i className={`bi ${isPurchase ? 'bi-cart4' : 'bi-receipt'} me-2`} />
            {title}
          </Modal.Title>
        </Modal.Header>
        <Modal.Body>
          {error && <Alert variant="danger" className="py-2 small">{error}</Alert>}
          {duplicates && (
            <Alert variant="warning" className="small">
              <div className="fw-semibold mb-1">
                <i className="bi bi-exclamation-triangle me-1" />Possible duplicate invoice found
              </div>
              <ul className="mb-2 ps-3">
                {duplicates.map((d) => (
                  <li key={d._id}>
                    {d.invoiceNumber} · {new Date(d.invoiceDate).toLocaleDateString()} · {formatMoney(d.totalAmount)} · {d.status}
                  </li>
                ))}
              </ul>
              <Form.Group className="mb-2">
                <Form.Label className="small fw-semibold">Reason for accepting this duplicate *</Form.Label>
                <Form.Control
                  size="sm"
                  value={duplicateReason}
                  onChange={(e) => setDuplicateReason(e.target.value)}
                  placeholder="Explain why this is a separate, legitimate invoice"
                />
              </Form.Group>
              <Button size="sm" variant="warning" onClick={() => submit(null, true)} disabled={saving}>
                Save anyway with audit trail
              </Button>
            </Alert>
          )}

          <Cardish title="Document (optional)">
            <Row className="g-2 align-items-end">
              <Col md={7}>
                <Form.Control
                  type="file"
                  size="sm"
                  accept=".pdf,.jpg,.jpeg,.png"
                  disabled={uploading}
                  onChange={(e) => handleUpload(e.target.files?.[0])}
                />
                <Form.Text muted>
                  PDF, JPG, JPEG or PNG up to 10 MB. The original is always preserved; OCR is only a suggestion and
                  never auto-approves an invoice.
                </Form.Text>
              </Col>
              <Col md={5}>
                {uploading && <span className="small text-muted"><span className="spinner-border spinner-border-sm me-1" />Reading document…</span>}
                {!uploading && uploadedName && (
                  <span className="small text-success"><i className="bi bi-paperclip me-1" />{uploadedName}</span>
                )}
              </Col>
            </Row>
            {ocrWarnings.length > 0 && (
              <Alert variant="info" className="small mt-2 mb-0">
                {ocrWarnings.map((w, i) => <div key={i}><i className="bi bi-info-circle me-1" />{w}</div>)}
              </Alert>
            )}
          </Cardish>

          <Cardish title="Invoice details">
            <Row className="g-2">
              <Col md={4}>
                <Form.Group>
                  <Form.Label className="small">EBM Invoice Number *</Form.Label>
                  <Form.Control size="sm" required value={form.invoiceNumber} onChange={(e) => set({ invoiceNumber: e.target.value })} />
                </Form.Group>
              </Col>
              <Col md={3}>
                <Form.Group>
                  <Form.Label className="small">Invoice Date *</Form.Label>
                  <Form.Control size="sm" type="date" required value={form.invoiceDate} onChange={(e) => set({ invoiceDate: e.target.value })} />
                </Form.Group>
              </Col>
              <Col md={3}>
                <Form.Group>
                  <Form.Label className="small">Invoice Type</Form.Label>
                  <Form.Select size="sm" value={form.invoiceType} onChange={(e) => set({ invoiceType: e.target.value })}>
                    {(isPurchase ? ['PURCHASE', 'IMPORT', 'LOCAL', 'CREDIT_NOTE', 'OTHER'] : ['SALE', 'CREDIT_NOTE', 'OTHER']).map((t) => (
                      <option key={t} value={t}>{t.replace('_', ' ')}</option>
                    ))}
                  </Form.Select>
                </Form.Group>
              </Col>
              <Col md={2}>
                <Form.Group>
                  <Form.Label className="small">Currency</Form.Label>
                  <Form.Control size="sm" value={form.currency} onChange={(e) => set({ currency: e.target.value })} />
                </Form.Group>
              </Col>
            </Row>
          </Cardish>

          <Cardish title={isPurchase ? 'Supplier' : 'Customer'}>
            <Row className="g-2">
              <Col md={4}>
                <Form.Group>
                  <Form.Label className="small">{isPurchase ? 'Registered supplier' : 'Registered customer'}</Form.Label>
                  <PartySearch
                    size="sm"
                    value={selectedParty}
                    onSelect={onPartySelect}
                    onClear={onPartyClear}
                    placeholder={isPurchase ? 'Search supplier by name or phone...' : 'Search customer by name or phone...'}
                  />
                  <Form.Text muted className="small">Or type the name manually below.</Form.Text>
                </Form.Group>
              </Col>
              <Col md={4}>
                <Form.Group>
                  <Form.Label className="small">{isPurchase ? 'Supplier' : 'Customer'} name on invoice *</Form.Label>
                  <Form.Control size="sm" required value={form.partyName} onChange={(e) => set({ partyName: e.target.value })} />
                </Form.Group>
              </Col>
              <Col md={2}>
                <Form.Group>
                  <Form.Label className="small">TIN</Form.Label>
                  <Form.Control size="sm" value={form.partyTin} onChange={(e) => set({ partyTin: e.target.value })} />
                </Form.Group>
              </Col>
              <Col md={2}>
                <Form.Group>
                  <Form.Label className="small">Phone</Form.Label>
                  <Form.Control size="sm" value={form.partyPhone} onChange={(e) => set({ partyPhone: e.target.value })} />
                </Form.Group>
              </Col>
              <Col md={4}>
                <Form.Group>
                  <Form.Label className="small">Email</Form.Label>
                  <Form.Control size="sm" type="email" value={form.partyEmail} onChange={(e) => set({ partyEmail: e.target.value })} />
                </Form.Group>
              </Col>
              {isPurchase && (
                <Col md={4}>
                  <Form.Group>
                    <Form.Label className="small">Contact person</Form.Label>
                    <Form.Control size="sm" value={form.partyContact} onChange={(e) => set({ partyContact: e.target.value })} />
                  </Form.Group>
                </Col>
              )}
            </Row>
          </Cardish>

          <Cardish title="Items">
            <div className="table-responsive">
              <Table size="sm" bordered className="align-middle mb-2">
                <thead className="table-light">
                  <tr>
                    <th style={{ minWidth: 190 }}>Product</th>
                    <th style={{ minWidth: 150 }}>Description / name *</th>
                    <th style={{ minWidth: 70 }}>Qty *</th>
                    <th style={{ minWidth: 60 }}>Unit</th>
                    <th style={{ minWidth: 100 }}>Unit price *</th>
                    <th style={{ minWidth: 80 }}>Discount</th>
                    <th style={{ minWidth: 170 }}>Tax rate</th>
                    <th style={{ minWidth: 80 }}>VAT %</th>
                    {isPurchase && <th style={{ minWidth: 70 }}>Recoverable</th>}
                    <th style={{ minWidth: 110 }} className="text-end">Line total</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {form.items.map((item, index) => {
                    const line = lineTotals(item)
                    return (
                      <tr key={index}>
                        <td>
                          <ProductSearchSelect
                            size="sm"
                            value={item.product ? { _id: item.product, name: item.productName, sku: item.sku, unit: item.unit } : null}
                            onSelect={(product) => onProductSelect(index, product)}
                            onClear={() => updateItem(index, { product: '', sku: '' })}
                            placeholder="Search or free-text"
                            priceField={isPurchase ? 'buyingPrice' : 'sellingPrice'}
                            priceLabel={isPurchase ? 'Buy' : 'Sell'}
                          />
                        </td>
                        <td>
                          <Form.Control size="sm" required value={item.productName} onChange={(e) => updateItem(index, { productName: e.target.value })} />
                        </td>
                        <td>
                          <Form.Control size="sm" type="number" min="0.0001" step="any" required value={item.quantity} onChange={(e) => updateItem(index, { quantity: e.target.value })} />
                        </td>
                        <td>
                          <Form.Control size="sm" value={item.unit} onChange={(e) => updateItem(index, { unit: e.target.value })} />
                        </td>
                        <td>
                          <Form.Control size="sm" type="number" min="0" step="any" required value={item.unitPrice} onChange={(e) => updateItem(index, { unitPrice: e.target.value })} />
                        </td>
                        <td>
                          <Form.Control size="sm" type="number" min="0" step="any" value={item.discount} onChange={(e) => updateItem(index, { discount: e.target.value })} />
                        </td>
                        <td>
                          <Form.Select size="sm" value={item.taxRate} onChange={(e) => onRateChange(index, e.target.value)}>
                            <option value="">No configured rate</option>
                            {rates.map((r) => <option key={r._id} value={r._id}>{r.name} ({r.ratePercent}%)</option>)}
                          </Form.Select>
                        </td>
                        <td>
                          <Form.Control
                            size="sm"
                            type="number"
                            min="0"
                            max="100"
                            step="any"
                            value={item.taxRatePercent}
                            onChange={(e) => updateItem(index, { taxRatePercent: e.target.value, taxRate: '' })}
                          />
                        </td>
                        {isPurchase && (
                          <td className="text-center">
                            <Form.Check
                              type="checkbox"
                              checked={item.vatRecoverable}
                              onChange={(e) => updateItem(index, { vatRecoverable: e.target.checked })}
                            />
                          </td>
                        )}
                        <td className="text-end fw-semibold">{formatMoney(line.total)}</td>
                        <td>
                          <Button size="sm" variant="outline-danger" onClick={() => removeItem(index)} type="button">
                            <i className="bi bi-x-lg" />
                          </Button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </Table>
            </div>
            <Button size="sm" variant="light" className="border" type="button" onClick={addItem}>
              <i className="bi bi-plus-lg me-1" />Add item
            </Button>
          </Cardish>

          <Cardish title="Payment and linkage">
            <Row className="g-2">
              <Col md={3}>
                <Form.Group>
                  <Form.Label className="small">Payment status</Form.Label>
                  <Form.Select size="sm" value={form.paymentStatus} onChange={(e) => set({ paymentStatus: e.target.value })}>
                    <option value="UNPAID">Unpaid</option>
                    <option value="PARTIALLY_PAID">Partially paid</option>
                    <option value="PAID">Paid</option>
                  </Form.Select>
                </Form.Group>
              </Col>
              <Col md={3}>
                <Form.Group>
                  <Form.Label className="small">Amount paid</Form.Label>
                  <Form.Control size="sm" type="number" min="0" step="any" value={form.amountPaid} onChange={(e) => set({ amountPaid: e.target.value })} />
                </Form.Group>
              </Col>
              <Col md={3}>
                <Form.Group>
                  <Form.Label className="small">Payment method</Form.Label>
                  <Form.Select size="sm" value={form.paymentMethod} onChange={(e) => set({ paymentMethod: e.target.value })}>
                    {['CASH', 'MOMO', 'BANK', 'CREDIT', 'OTHER'].map((m) => <option key={m} value={m}>{m}</option>)}
                  </Form.Select>
                </Form.Group>
              </Col>
              <Col md={3}>
                <Form.Group>
                  <Form.Label className="small">Related {isPurchase ? 'purchase' : 'sale'} (optional)</Form.Label>
                  <Form.Select size="sm" value={form.related} onChange={(e) => set({ related: e.target.value })}>
                    <option value="">Not linked yet</option>
                    {transactions.map((t) => (
                      <option key={t._id} value={t._id}>
                        {(isPurchase ? t.purchaseNumber : t.saleNumber)} · {formatMoney(isPurchase ? t.totalAmount : t.total)}
                      </option>
                    ))}
                  </Form.Select>
                </Form.Group>
              </Col>
              <Col md={12}>
                <Form.Group>
                  <Form.Label className="small">Notes</Form.Label>
                  <Form.Control as="textarea" rows={2} size="sm" value={form.notes} onChange={(e) => set({ notes: e.target.value })} />
                </Form.Group>
              </Col>
            </Row>
          </Cardish>

          <div className="d-flex flex-wrap justify-content-end gap-4 border-top pt-3 mt-3 small">
            <div>Taxable: <strong>{formatMoney(totals.taxable)}</strong></div>
            <div>VAT: <strong>{formatMoney(totals.vat)}</strong></div>
            <div className="fs-6">Invoice total: <strong className="text-primary">{formatMoney(totals.total)}</strong></div>
          </div>
          {!editing && (
            <div className="small text-muted mt-2">
              New invoices are saved as <Badge bg="warning" text="dark">Pending Review</Badge> and must be approved before they count towards VAT.
            </div>
          )}
        </Modal.Body>
        <Modal.Footer>
          <Button variant="light" type="button" onClick={onHide}>Cancel</Button>
          <Button type="submit" disabled={saving || uploading}>
            {saving ? <><span className="spinner-border spinner-border-sm me-1" />Saving…</> : (editing ? 'Save changes' : 'Save invoice')}
          </Button>
        </Modal.Footer>
      </Form>
    </Modal>
  )
}

function Cardish({ title, children }) {
  return (
    <div className="border rounded-3 p-3 mb-3 bg-white">
      <div className="fw-semibold small text-uppercase text-muted mb-2" style={{ letterSpacing: '.04em' }}>{title}</div>
      {children}
    </div>
  )
}
