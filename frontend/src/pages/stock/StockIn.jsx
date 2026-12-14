import { useMemo, useState } from 'react'
import { Card, Row, Col, Form, Button, Alert, Table, Badge } from 'react-bootstrap'
import api, { getError } from '../../api/client'
import ProductSearchSelect from '../../components/common/ProductSearchSelect'
import SupplierSearchSelect from '../../components/common/SupplierSearchSelect'

const emptyLine = () => ({ product: null, quantity: '', buyingPrice: '' })

export default function StockIn() {
  const [supplier, setSupplier] = useState(null)
  const [reference, setReference] = useState(`GRN-${Date.now().toString().slice(-6)}`)
  const [lines, setLines] = useState([emptyLine()])
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(null)
  const [saving, setSaving] = useState(false)

  const addLine = () => setLines((prev) => [...prev, emptyLine()])
  const removeLine = (index) => setLines((prev) => prev.filter((_, i) => i !== index))

  const updateLine = (index, patch) => {
    setLines((prev) => prev.map((line, i) => (i === index ? { ...line, ...patch } : line)))
  }

  const selectProduct = (index, product) => {
    updateLine(index, {
      product,
      buyingPrice: product ? (Number(product.buyingPrice) || 0) : ''
    })
  }

  const totalValue = useMemo(
    () => lines.reduce((sum, line) => sum + (Number(line.quantity) || 0) * (Number(line.buyingPrice) || 0), 0),
    [lines]
  )

  const totalUnits = useMemo(
    () => lines.reduce((sum, line) => sum + (Number(line.quantity) || 0), 0),
    [lines]
  )

  const submit = async (event) => {
    event.preventDefault()
    setError('')
    setSuccess(null)
    const items = lines
      .filter((line) => line.product && Number(line.quantity) > 0)
      .map((line) => ({
        product: line.product._id,
        quantity: Number(line.quantity),
        buyingPrice: line.buyingPrice === '' ? undefined : Number(line.buyingPrice)
      }))
    if (items.length === 0) {
      setError('Add at least one product line with a quantity.')
      return
    }
    setSaving(true)
    try {
      const { data } = await api.post('/stock/in', {
        supplier: supplier?._id || undefined,
        items,
        reference
      })
      setSuccess(data.data)
      setLines([emptyLine()])
      setReference(`GRN-${Date.now().toString().slice(-6)}`)
    } catch (err) {
      setError(getError(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div>
      <h4 className="fw-bold mb-3" style={{ color: '#0d3b66' }}>
        <i className="bi bi-box-arrow-in-down me-2" />Stock In - Receive Goods
      </h4>

      {success && (
        <Alert variant="success" dismissible onClose={() => setSuccess(null)}>
          <strong>{success.reference}</strong> recorded:{' '}
          {success.results.map((result) => `${result.product} (${result.previousQuantity} -> ${result.newQuantity})`).join(', ')}
        </Alert>
      )}

      <Form onSubmit={submit}>
        <Row className="g-3">
          <Col md={5} lg={4}>
            <Card body>
              <Form.Group className="mb-3">
                <Form.Label>GRN / Reference</Form.Label>
                <Form.Control value={reference} onChange={(event) => setReference(event.target.value)} required />
              </Form.Group>
              <Form.Group>
                <Form.Label>Received From (Supplier)</Form.Label>
                <SupplierSearchSelect
                  value={supplier}
                  onSelect={setSupplier}
                  onClear={() => setSupplier(null)}
                  placeholder="Search supplier by name or phone..."
                />
                <Form.Text className="text-muted">Optional. Start typing to find an existing supplier.</Form.Text>
              </Form.Group>
              <hr />
              <div className="d-flex justify-content-between small text-muted">
                <span>Total units:</span>
                <strong className="text-dark">{totalUnits.toLocaleString()}</strong>
              </div>
              <div className="d-flex justify-content-between small text-muted mt-1">
                <span>Total receipt value:</span>
                <strong className="text-dark">{totalValue.toLocaleString()} RWF</strong>
              </div>
            </Card>
          </Col>

          <Col md={7} lg={8}>
            <Card body>
              <div className="d-flex justify-content-between align-items-center mb-2 flex-wrap gap-2">
                <div>
                  <div className="fw-semibold"><i className="bi bi-box-seam me-2 text-primary" />Product lines</div>
                  <div className="small text-muted">Search by product name, SKU or barcode, then enter the received quantity.</div>
                </div>
                <Badge bg="" className="badge-soft-info align-self-center">Previous + Stock In = New Stock</Badge>
              </div>

              <div className="table-responsive">
                <Table size="sm" className="align-middle mb-2 stock-in-table">
                  <thead>
                    <tr>
                      <th style={{ minWidth: 260 }}>Product</th>
                      <th style={{ width: 110 }}>Quantity</th>
                      <th style={{ width: 140 }}>Buying Price</th>
                      <th style={{ minWidth: 110 }}>New Stock</th>
                      <th style={{ width: 44 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((line, index) => {
                      const newQuantity = line.product
                        ? Number(line.product.quantity || 0) + (Number(line.quantity) || 0)
                        : null
                      return (
                        <tr key={index}>
                          <td>
                            <ProductSearchSelect
                              size="sm"
                              value={line.product}
                              onSelect={(product) => selectProduct(index, product)}
                              onClear={() => selectProduct(index, null)}
                              placeholder="Search product by name, SKU or barcode..."
                              priceField="buyingPrice"
                              priceLabel="Cost"
                            />
                          </td>
                          <td>
                            <Form.Control
                              size="sm"
                              type="number"
                              min="1"
                              step="1"
                              value={line.quantity}
                              onChange={(event) => updateLine(index, { quantity: event.target.value })}
                              required
                              placeholder="Qty"
                            />
                          </td>
                          <td>
                            <Form.Control
                              size="sm"
                              type="number"
                              min="0"
                              step="0.01"
                              value={line.buyingPrice}
                              onChange={(event) => updateLine(index, { buyingPrice: event.target.value })}
                              placeholder="RWF"
                            />
                          </td>
                          <td>
                            {line.product ? (
                              <div className="small lh-sm">
                                <div className="text-muted">{Number(line.product.quantity) || 0} now</div>
                                <strong className={Number(line.quantity) > 0 ? 'text-success' : 'text-muted'}>
                                  {newQuantity} after
                                </strong>
                              </div>
                            ) : (
                              <span className="text-muted small">Select product</span>
                            )}
                          </td>
                          <td>
                            {lines.length > 1 && (
                              <Button
                                size="sm"
                                variant="link"
                                className="text-danger p-0"
                                onClick={() => removeLine(index)}
                                title="Remove line"
                              >
                                <i className="bi bi-x-lg" />
                              </Button>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </Table>
              </div>

              <Button variant="outline-primary" size="sm" onClick={addLine}>
                <i className="bi bi-plus-lg me-1" />Add line
              </Button>
            </Card>

            {error && <Alert variant="danger" className="mt-3 py-2 small">{error}</Alert>}

            <div className="d-flex justify-content-end mt-3 gap-2">
              <Button type="submit" disabled={saving}>
                {saving
                  ? <><span className="spinner-border spinner-border-sm me-1" />Recording...</>
                  : <><i className="bi bi-check-lg me-1" />Receive Stock</>}
              </Button>
            </div>
          </Col>
        </Row>
      </Form>
    </div>
  )
}
