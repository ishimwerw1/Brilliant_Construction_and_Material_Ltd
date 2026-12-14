import { useMemo, useState } from 'react'
import { Card, Row, Col, Form, Button, Alert, Table, Badge } from 'react-bootstrap'
import api, { getError } from '../../api/client'
import ProductSearchSelect from '../../components/common/ProductSearchSelect'

const MODES = [
  { value: 'SET', label: 'Set counted quantity', hint: 'Replace the system quantity with the counted quantity.' },
  { value: 'INCREASE', label: 'Increase stock', hint: 'Add units to the current system quantity.' },
  { value: 'DECREASE', label: 'Decrease stock', hint: 'Remove units from the current system quantity.' }
]

export default function StockAdjustments() {
  const [product, setProduct] = useState(null)
  const [mode, setMode] = useState('SET')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)
  const [saving, setSaving] = useState(false)

  const currentStock = product ? Number(product.quantity) || 0 : null
  const typedAmount = amount === '' ? null : Number(amount)

  const preview = useMemo(() => {
    if (!product || typedAmount === null || !Number.isFinite(typedAmount)) {
      return { actualQuantity: null, difference: null, invalid: false, message: '' }
    }
    let actualQuantity = typedAmount
    if (mode === 'INCREASE') actualQuantity = currentStock + typedAmount
    if (mode === 'DECREASE') actualQuantity = currentStock - typedAmount

    if (!Number.isInteger(actualQuantity)) {
      return { actualQuantity, difference: null, invalid: true, message: 'Quantity must be a whole number.' }
    }
    if (actualQuantity < 0) {
      return {
        actualQuantity,
        difference: null,
        invalid: true,
        message: mode === 'DECREASE'
          ? `Cannot remove more than the current stock of ${currentStock}.`
          : 'New stock cannot be negative.'
      }
    }
    if ((mode === 'INCREASE' || mode === 'DECREASE') && typedAmount <= 0) {
      return { actualQuantity, difference: null, invalid: true, message: 'Enter a quantity greater than zero.' }
    }
    const difference = actualQuantity - currentStock
    return {
      actualQuantity,
      difference,
      invalid: difference === 0,
      message: difference === 0 ? 'System and counted quantities already match. No adjustment needed.' : ''
    }
  }, [product, mode, typedAmount, currentStock])

  const canSubmit = Boolean(product) && reason.trim() && !preview.invalid && preview.actualQuantity !== null

  const resetPreview = () => {
    setAmount('')
    setResult(null)
  }

  const submit = async (event) => {
    event.preventDefault()
    if (!product) return
    setError('')
    setResult(null)
    setSaving(true)
    try {
      const { data } = await api.post('/stock/adjustments', {
        productId: product._id,
        actualQuantity: preview.actualQuantity,
        reason: reason.trim()
      })
      setResult(data.data)
      setProduct(null)
      setAmount('')
      setReason('')
      setMode('SET')
    } catch (err) {
      setError(getError(err))
    } finally {
      setSaving(false)
    }
  }

  const modeHint = MODES.find((item) => item.value === mode)?.hint

  return (
    <div>
      <h4 className="fw-bold mb-3" style={{ color: '#0d3b66' }}>
        <i className="bi bi-sliders me-2" />Stock Adjustment
      </h4>
      <p className="text-muted small">
        Corrections to system quantities must always be justified. Every adjustment is recorded in the audit log,
        and stock only changes after you apply it.
      </p>

      <Row className="g-3">
        <Col lg={7}>
          <Card body>
            {error && <Alert variant="danger" className="py-2 small">{error}</Alert>}
            {result && (
              <Alert variant="success" className="py-2 small">
                Adjusted &quot;{result.productName}&quot;: {result.systemQuantity} -&gt; {result.actualQuantity}{' '}
                ({result.difference > 0 ? '+' : ''}{result.difference})
              </Alert>
            )}

            <Form onSubmit={submit}>
              <Form.Group className="mb-3">
                <Form.Label>Product *</Form.Label>
                <ProductSearchSelect
                  value={product}
                  onSelect={(selected) => {
                    setProduct(selected)
                    resetPreview()
                  }}
                  onClear={() => {
                    setProduct(null)
                    resetPreview()
                  }}
                  placeholder="Search products by name, SKU or barcode..."
                  priceField="sellingPrice"
                  priceLabel="Selling"
                />
              </Form.Group>

              {product && (
                <>
                  <Row className="g-2 align-items-end mb-3">
                    <Col sm={7}>
                      <Form.Group>
                        <Form.Label>Adjustment type *</Form.Label>
                        <Form.Select
                          value={mode}
                          onChange={(event) => {
                            setMode(event.target.value)
                            setAmount('')
                          }}
                        >
                          {MODES.map((item) => (
                            <option key={item.value} value={item.value}>{item.label}</option>
                          ))}
                        </Form.Select>
                        <Form.Text className="text-muted">{modeHint}</Form.Text>
                      </Form.Group>
                    </Col>
                    <Col sm={5}>
                      <Form.Group>
                        <Form.Label>{mode === 'SET' ? 'Counted quantity *' : 'Quantity *'}</Form.Label>
                        <Form.Control
                          type="number"
                          min={mode === 'SET' ? 0 : 1}
                          step="1"
                          value={amount}
                          onChange={(event) => setAmount(event.target.value)}
                          placeholder={mode === 'SET' ? 'Actual counted' : 'Units'}
                          required
                        />
                      </Form.Group>
                    </Col>
                  </Row>

                  <div className="adjustment-preview mb-3">
                    <div className="adjustment-preview-item">
                      <span className="adjustment-label">Current system stock</span>
                      <span className="adjustment-value">{currentStock}</span>
                    </div>
                    <i className="bi bi-arrow-right adjustment-arrow" />
                    <div className="adjustment-preview-item">
                      <span className="adjustment-label">New stock after adjustment</span>
                      <span className={`adjustment-value ${preview.invalid ? 'text-muted' : 'text-primary'}`}>
                        {preview.actualQuantity === null ? '-' : preview.actualQuantity}
                      </span>
                    </div>
                    <div className="adjustment-preview-item">
                      <span className="adjustment-label">Difference</span>
                      {preview.difference === null || preview.difference === 0 ? (
                        <span className="adjustment-value text-muted">{preview.difference === 0 ? '0' : '-'}</span>
                      ) : (
                        <Badge bg="" className={preview.difference > 0 ? 'badge-soft-success' : 'badge-soft-danger'}>
                          {preview.difference > 0 ? '+' : ''}{preview.difference}
                        </Badge>
                      )}
                    </div>
                  </div>

                  {preview.message && (
                    <Alert variant={preview.invalid ? 'warning' : 'info'} className="py-2 small">
                      <i className="bi bi-info-circle me-1" />{preview.message}
                    </Alert>
                  )}

                  <Table size="sm" bordered className="mb-3 text-center small adjustment-table">
                    <tbody>
                      <tr>
                        <td className="text-muted text-start">Product</td>
                        <td className="fw-semibold">{product.name}</td>
                        <td className="text-muted text-start">SKU</td>
                        <td>{product.sku}</td>
                      </tr>
                      <tr>
                        <td className="text-muted text-start">Unit</td>
                        <td>{product.unit}</td>
                        <td className="text-muted text-start">Category</td>
                        <td>{product.category?.name || '-'}</td>
                      </tr>
                    </tbody>
                  </Table>
                </>
              )}

              <Form.Group className="mb-3">
                <Form.Label>Reason *</Form.Label>
                <Form.Control
                  as="textarea"
                  rows={2}
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  required
                  placeholder="e.g. Damaged products, count correction..."
                />
              </Form.Group>

              <Button type="submit" disabled={saving || !canSubmit}>
                {saving
                  ? <><span className="spinner-border spinner-border-sm me-1" />Adjusting...</>
                  : <><i className="bi bi-check-lg me-1" />Apply Adjustment</>}
              </Button>
            </Form>
          </Card>
        </Col>

        <Col lg={5}>
          <Card body className="h-100 bg-light border-0">
            <h6 className="fw-semibold"><i className="bi bi-info-circle me-2 text-primary" />How adjustments work</h6>
            <ul className="small text-muted ps-3 mb-0">
              <li className="mb-2"><strong>Set</strong> replaces the system quantity with the counted quantity.</li>
              <li className="mb-2"><strong>Increase</strong> adds units, <strong>Decrease</strong> removes units from the current quantity.</li>
              <li className="mb-2">The new stock and difference shown above are only a preview; nothing changes until you apply the adjustment.</li>
              <li className="mb-2">A signed difference is recorded as an <code>ADJUSTMENT</code> stock transaction with the previous and new quantities.</li>
              <li>Adjustments require the <code>stock.adjust</code> permission and appear in Audit Logs with the user and reason.</li>
            </ul>
          </Card>
        </Col>
      </Row>
    </div>
  )
}
