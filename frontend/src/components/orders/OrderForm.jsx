import { useEffect, useMemo, useState } from 'react'
import { Card, Row, Col, Form, Button, Alert, Table, Badge, Modal } from 'react-bootstrap'
import api, { getError } from '../../api/client'
import { formatMoney } from '../../context/LanguageContext'
import CustomerSearchSelect from '../common/CustomerSearchSelect'
import ProductSearchSelect from '../common/ProductSearchSelect'

const emptyCustomer = { name: '', phone: '', email: '', address: '' }

export default function OrderForm({ mode = 'create', order, onSaved, onCancel }) {
  const isEdit = mode === 'edit'
  const [selectedCustomer, setSelectedCustomer] = useState(null)
  const [showNewCustomer, setShowNewCustomer] = useState(false)
  const [newCustomer, setNewCustomer] = useState(emptyCustomer)
  const [savingCustomer, setSavingCustomer] = useState(false)
  const [customerError, setCustomerError] = useState('')

  const [items, setItems] = useState([])
  const [discount, setDiscount] = useState('')
  const [expectedDeliveryDate, setExpectedDeliveryDate] = useState('')
  const [notes, setNotes] = useState('')
  const [allowBackorders, setAllowBackorders] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    api.get('/settings').then(({ data }) => setAllowBackorders(Boolean(data.data.settings?.allowBackorders))).catch(() => {})
  }, [])

  // Hydrate when editing an existing order.
  useEffect(() => {
    if (!isEdit || !order) return
    const customer = typeof order.customer === 'object' && order.customer
      ? order.customer
      : { _id: order.customer, name: order.customerName, phone: order.customerPhone }
    setSelectedCustomer(customer)
    setItems((order.items || []).map((item) => ({
      product: typeof item.product === 'object' ? item.product._id : item.product,
      productName: item.productName,
      sku: item.sku,
      quantity: Number(item.quantity) || 1,
      unitPrice: Number(item.unitPrice) || 0,
      stock: Number(item.stock) || null
    })))
    setDiscount(order.discount ? String(order.discount) : '')
    setExpectedDeliveryDate(order.expectedDeliveryDate ? order.expectedDeliveryDate.slice(0, 10) : '')
    setNotes(order.notes || '')
  }, [isEdit, order])

  const subtotal = useMemo(
    () => items.reduce((sum, item) => sum + (Number(item.quantity) || 0) * (Number(item.unitPrice) || 0), 0),
    [items]
  )
  const discountValue = Math.min(Math.max(Number(discount) || 0, 0), subtotal)
  const total = Math.max(0, subtotal - discountValue)
  const totalQuantity = items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0)

  const stockWarning = (item) =>
    !allowBackorders && item.stock !== null && Number(item.quantity) > Number(item.stock)

  const addProduct = (product) => {
    if (!product?._id) return
    setItems((prev) => {
      const existing = prev.findIndex((item) => String(item.product) === String(product._id))
      if (existing >= 0) {
        const next = [...prev]
        next[existing] = { ...next[existing], quantity: Number(next[existing].quantity) + 1 }
        return next
      }
      return [...prev, {
        product: product._id,
        productName: product.name,
        sku: product.sku,
        quantity: 1,
        unitPrice: Number(product.sellingPrice) || 0,
        stock: Number(product.quantity) || 0
      }]
    })
  }

  const updateItem = (index, patch) => {
    setItems((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)))
  }

  const removeItem = (index) => setItems((prev) => prev.filter((_, i) => i !== index))

  const createCustomer = async () => {
    if (!newCustomer.name.trim() || !newCustomer.phone.trim()) {
      return setCustomerError('Customer name and phone are required.')
    }
    setSavingCustomer(true)
    setCustomerError('')
    try {
      const { data } = await api.post('/customers', newCustomer)
      setSelectedCustomer(data.data.customer)
      setShowNewCustomer(false)
      setNewCustomer(emptyCustomer)
    } catch (err) {
      setCustomerError(getError(err))
    } finally {
      setSavingCustomer(false)
    }
  }

  const submit = async (event) => {
    event.preventDefault()
    setError('')
    if (!selectedCustomer?._id) return setError('Select an existing customer or create a new one.')
    if (items.length === 0) return setError('Add at least one product to the order.')
    const invalid = items.find((item) => !item.quantity || Number(item.quantity) < 1)
    if (invalid) return setError(`Quantity for "${invalid.productName}" must be at least 1.`)
    if (!allowBackorders) {
      const over = items.find((item) => item.stock !== null && Number(item.quantity) > Number(item.stock))
      if (over) return setError(`Only ${over.stock} unit(s) of "${over.productName}" are in stock. Enable backorders in Settings to order more.`)
    }
    setSaving(true)
    try {
      const payload = {
        customer: selectedCustomer._id,
        items: items.map((item) => ({
          product: item.product,
          quantity: Number(item.quantity),
          unitPrice: Number(item.unitPrice)
        })),
        discount: Number(discount) || 0,
        expectedDeliveryDate: expectedDeliveryDate || undefined,
        notes: notes || undefined
      }
      const { data } = isEdit
        ? await api.put(`/orders/${order._id}`, payload)
        : await api.post('/orders', payload)
      onSaved?.(data.data.order, data.message)
    } catch (err) {
      setError(getError(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Form onSubmit={submit}>
      {error && <Alert variant="danger" dismissible onClose={() => setError('')} className="py-2 small">{error}</Alert>}

      <Row className="g-3">
        <Col lg={7}>
          <Card className="mb-3">
            <Card.Header className="bg-white fw-semibold small"><i className="bi bi-person me-2 text-primary" />Customer</Card.Header>
            <Card.Body>
              <CustomerSearchSelect
                value={selectedCustomer}
                onSelect={setSelectedCustomer}
                onClear={() => setSelectedCustomer(null)}
                placeholder="Search customer by name or phone..."
              />
              <div className="d-flex justify-content-end mt-2">
                <Button size="sm" variant="outline-primary" type="button" onClick={() => { setCustomerError(''); setShowNewCustomer(true) }}>
                  <i className="bi bi-person-plus me-1" />New customer
                </Button>
              </div>
            </Card.Body>
          </Card>

          <Card>
            <Card.Header className="bg-white fw-semibold small"><i className="bi bi-box-seam me-2 text-primary" />Products</Card.Header>
            <Card.Body>
              <div className="mb-3">
                <ProductSearchSelect
                  onSelect={addProduct}
                  placeholder="Type to search products by name, SKU or barcode..."
                  priceField="sellingPrice"
                  priceLabel="Sell"
                />
              </div>

              <div className="table-responsive">
                <Table size="sm" className="align-middle mb-0">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th style={{ width: 95 }}>Qty</th>
                      <th style={{ width: 130 }}>Unit Price</th>
                      <th className="text-end">Subtotal</th>
                      <th style={{ width: 44 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {items.length === 0 ? (
                      <tr><td colSpan={5} className="text-center text-muted py-4">Search above and click a product to add it.</td></tr>
                    ) : items.map((item, index) => (
                      <tr key={`${item.product}-${index}`}>
                        <td className="small">
                          <div className="fw-semibold">{item.productName}</div>
                          <div className="text-muted" style={{ fontSize: '0.7rem' }}>
                            {item.sku || '—'} {item.stock !== null ? `· stock ${item.stock}` : ''}
                            {stockWarning(item) && <Badge bg="danger" className="ms-1">over stock</Badge>}
                          </div>
                        </td>
                        <td>
                          <Form.Control
                            size="sm"
                            type="number"
                            min="1"
                            value={item.quantity}
                            onChange={(e) => updateItem(index, { quantity: e.target.value })}
                          />
                        </td>
                        <td>
                          <Form.Control
                            size="sm"
                            type="number"
                            min="0"
                            step="0.01"
                            value={item.unitPrice}
                            onChange={(e) => updateItem(index, { unitPrice: e.target.value })}
                          />
                        </td>
                        <td className="text-end small fw-semibold">{formatMoney((Number(item.quantity) || 0) * (Number(item.unitPrice) || 0))}</td>
                        <td className="text-end">
                          <Button size="sm" variant="light" className="border-0 text-danger" type="button" onClick={() => removeItem(index)} title="Remove">
                            <i className="bi bi-x-lg" />
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </div>
            </Card.Body>
          </Card>
        </Col>

        <Col lg={5}>
          <Card className="mb-3">
            <Card.Header className="bg-white fw-semibold small"><i className="bi bi-receipt me-2 text-primary" />Order Summary</Card.Header>
            <Card.Body>
              <div className="d-flex justify-content-between small py-1"><span className="text-muted">Products</span><span>{items.length}</span></div>
              <div className="d-flex justify-content-between small py-1"><span className="text-muted">Total quantity</span><span>{totalQuantity}</span></div>
              <div className="d-flex justify-content-between small py-1 border-top mt-1 pt-2"><span className="text-muted">Subtotal</span><span className="fw-semibold">{formatMoney(subtotal)}</span></div>
              <Form.Group className="my-2">
                <Form.Label className="small fw-semibold mb-1">Discount (RWF)</Form.Label>
                <Form.Control
                  size="sm"
                  type="number"
                  min="0"
                  step="0.01"
                  max={subtotal}
                  value={discount}
                  onChange={(e) => setDiscount(e.target.value)}
                  placeholder="0"
                />
              </Form.Group>
              <div className="d-flex justify-content-between py-2 border-top">
                <strong>Total</strong>
                <strong className="text-primary fs-6">{formatMoney(total)}</strong>
              </div>
              <Form.Group className="mb-2">
                <Form.Label className="small fw-semibold mb-1">Expected Delivery Date</Form.Label>
                <Form.Control size="sm" type="date" value={expectedDeliveryDate} onChange={(e) => setExpectedDeliveryDate(e.target.value)} />
              </Form.Group>
              <Form.Group>
                <Form.Label className="small fw-semibold mb-1">Notes</Form.Label>
                <Form.Control as="textarea" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Delivery instructions, special requests..." />
              </Form.Group>
              <Alert variant="info" className="py-2 small mt-3 mb-0">
                <i className="bi bi-info-circle me-1" />
                Creating an order does not deduct stock or create a sale. Stock moves only when the order is completed and converted to a sale.
              </Alert>
            </Card.Body>
          </Card>

          <div className="d-flex gap-2">
            <Button type="submit" variant="primary" className="flex-grow-1" disabled={saving}>
              {saving ? <><span className="spinner-border spinner-border-sm me-1" />Saving...</> : isEdit ? 'Save Changes' : 'Create Order'}
            </Button>
            {onCancel && <Button type="button" variant="light" className="border" onClick={onCancel}>Cancel</Button>}
          </div>
        </Col>
      </Row>

      <Modal show={showNewCustomer} onHide={() => !savingCustomer && setShowNewCustomer(false)} centered>
        <Modal.Header closeButton={!savingCustomer}><Modal.Title className="fs-6 fw-bold">New Customer</Modal.Title></Modal.Header>
        <Modal.Body>
          {customerError && <Alert variant="danger" dismissible onClose={() => setCustomerError('')} className="py-2 small">{customerError}</Alert>}
          <Form.Group className="mb-2">
            <Form.Label className="small fw-semibold">Full Name *</Form.Label>
            <Form.Control value={newCustomer.name} onChange={(e) => setNewCustomer({ ...newCustomer, name: e.target.value })} autoFocus />
          </Form.Group>
          <Form.Group className="mb-2">
            <Form.Label className="small fw-semibold">Phone *</Form.Label>
            <Form.Control value={newCustomer.phone} onChange={(e) => setNewCustomer({ ...newCustomer, phone: e.target.value })} placeholder="e.g. 0788123456" />
          </Form.Group>
          <Form.Group className="mb-2">
            <Form.Label className="small">Email</Form.Label>
            <Form.Control type="email" value={newCustomer.email} onChange={(e) => setNewCustomer({ ...newCustomer, email: e.target.value })} />
          </Form.Group>
          <Form.Group>
            <Form.Label className="small">Address</Form.Label>
            <Form.Control value={newCustomer.address} onChange={(e) => setNewCustomer({ ...newCustomer, address: e.target.value })} />
          </Form.Group>
        </Modal.Body>
        <Modal.Footer>
          <Button variant="light" disabled={savingCustomer} onClick={() => setShowNewCustomer(false)}>Cancel</Button>
          <Button variant="primary" disabled={savingCustomer} onClick={createCustomer}>
            {savingCustomer ? <><span className="spinner-border spinner-border-sm me-1" />Saving...</> : 'Create & Select'}
          </Button>
        </Modal.Footer>
      </Modal>
    </Form>
  )
}
