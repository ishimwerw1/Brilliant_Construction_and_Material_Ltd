import { useEffect, useMemo, useRef, useState } from 'react'
import { Card, Row, Col, Form, Button, InputGroup, Badge, Alert, Modal, OverlayTrigger, Tooltip } from 'react-bootstrap'
import { useNavigate } from 'react-router-dom'
import api, { getError } from '../../api/client'
import { formatMoney } from '../../context/LanguageContext'
import { useAuth } from '../../context/AuthContext'
import QuickAddProduct from '../../components/products/QuickAddProduct'
import ProductSearchSelect from '../../components/common/ProductSearchSelect'
import CustomerSearchSelect from '../../components/common/CustomerSearchSelect'

const PAYMENT_METHODS = [
  ['CASH', 'bi-cash-stack', 'Cash', 'Cash on the spot'],
  ['MOMO', 'bi-phone', 'MoMo', 'Mobile money transfer'],
  ['BANK', 'bi-bank', 'Bank', 'Bank transfer / slip'],
  ['CREDIT', 'bi-journal-text', 'Credit', 'Pay whole amount later'],
  ['LOAN', 'bi-credit-card', 'Loan', 'Down payment + loan'],
]

export default function NewSale() {
  const navigate = useNavigate()
  const { hasPermission, user } = useAuth()
  const [products, setProducts] = useState([])
  const [customer, setCustomer] = useState(null)
  const [newCustomer, setNewCustomer] = useState({ name: '', phone: '' })
  const [cart, setCart] = useState([])
  const [discount, setDiscount] = useState(0)
  const [paymentMethod, setPaymentMethod] = useState('CASH')
  const [amountPaidInput, setAmountPaidInput] = useState('')
  const [payFull, setPayFull] = useState(true)
  const [itemPaid, setItemPaid] = useState({})
  const [paymentReference, setPaymentReference] = useState('')
  const [dueDate, setDueDate] = useState('')
  const [notes, setNotes] = useState('')
  const [error, setError] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [saving, setSaving] = useState(false)
  const [completedSale, setCompletedSale] = useState(null)
  const [showQuickAdd, setShowQuickAdd] = useState(false)
  const [selectedProduct, setSelectedProduct] = useState(null)
  const [itemPrice, setItemPrice] = useState('')
  const [itemQuantity, setItemQuantity] = useState(1)
  const [itemDiscount, setItemDiscount] = useState(0)
  const [showClearConfirm, setShowClearConfirm] = useState(false)
  const productSearchRef = useRef(null)

  useEffect(() => {
    api.get('/products', { params: { limit: 200, status: 'ACTIVE' } })
      .then((r) => setProducts(r.data.data.products))
      .catch((e) => setError(getError(e)))
  }, [])

  useEffect(() => {
    if (!cart.length) return
    const handleBeforeUnload = (event) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [cart.length])

  const quickProducts = useMemo(() => products.slice(0, 12), [products])

  const isCreditType = paymentMethod === 'CREDIT' || paymentMethod === 'LOAN'

  const subtotal = cart.reduce((s, i) => s + i.quantity * i.unitPrice - i.discount, 0)
  const totalCost = cart.reduce((s, i) => s + i.quantity * i.costPrice, 0)
  const total = Math.max(0, subtotal - Number(discount || 0))
  const estimatedProfit = total - totalCost
  const maxPaid = total

  const amountPaid = payFull
    ? (isCreditType ? 0 : total)
    : Math.min(Math.max(0, Number(amountPaidInput || 0)), maxPaid)
  const balance = Math.max(0, total - amountPaid)

  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100
  const lineRevenue = (item) => r2(item.quantity * item.unitPrice - item.discount)

  const showItemAllocation = isCreditType && !payFull && amountPaid > 0
  const itemPaidList = showItemAllocation
    ? cart.map((item) => Math.max(0, Math.min(Number(itemPaid[item.product] || 0), lineRevenue(item))))
    : undefined
  const allocatedSum = itemPaidList ? r2(itemPaidList.reduce((s, v) => s + v, 0)) : amountPaid
  const allocationMismatch = itemPaidList ? Math.abs(allocatedSum - amountPaid) > 0.01 : false

  const setItemPaidClamped = (product, value) => {
    const item = cart.find((i) => i.product === product)
    const max = item ? lineRevenue(item) : 0
    const v = r2(Math.max(0, Math.min(Number(value) || 0, max)))
    setItemPaid((prev) => ({ ...prev, [product]: v }))
  }

  const distributeEvenly = () => {
    const revs = cart.map(lineRevenue)
    const revSum = revs.reduce((s, v) => s + v, 0) || 1
    const next = {}
    let remaining = r2(amountPaid)
    cart.forEach((item, idx) => {
      const isLast = idx === cart.length - 1
      const share = Math.min(1, amountPaid / revSum)
      const p = isLast ? remaining : r2(Math.min(remaining, revs[idx] * share))
      next[item.product] = r2(Math.max(0, Math.min(p, revs[idx])))
      remaining = r2(remaining - next[item.product])
    })
    setItemPaid(next)
  }

  const selectProduct = (p) => {
    if (p.quantity <= 0) {
      setError(`"${p.name}" is out of stock.`)
      return
    }
    setSelectedProduct(p)
    setItemPrice(Number(p.sellingPrice) || 0)
    setItemQuantity(1)
    setItemDiscount(0)
    setError('')
  }

  const addToSale = () => {
    if (!selectedProduct) {
      setError('Select a product before adding it to the sale.')
      return
    }
    const quantity = Number(itemQuantity)
    const unitPrice = Number(itemPrice)
    const discountAmount = Number(itemDiscount || 0)
    if (!Number.isInteger(quantity) || quantity <= 0) {
      setError('Quantity must be a whole number greater than zero.')
      return
    }
    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      setError('Selling price must be zero or more.')
      return
    }
    if (!Number.isFinite(discountAmount) || discountAmount < 0) {
      setError('Discount cannot be negative.')
      return
    }
    const combinedQuantity = cart
      .filter((i) => i.product === selectedProduct._id)
      .reduce((sum, i) => sum + i.quantity, 0) + quantity
    if (combinedQuantity > selectedProduct.quantity) {
      setError(`Insufficient stock for "${selectedProduct.name}". Available: ${selectedProduct.quantity}; cart plus this item: ${combinedQuantity}.`)
      return
    }
    if (discountAmount > quantity * unitPrice) {
      setError('Line discount cannot exceed the line subtotal.')
      return
    }

    setCart((prev) => {
      const matching = prev.find((i) =>
        i.product === selectedProduct._id &&
        Number(i.unitPrice) === unitPrice &&
        Number(i.discount) === discountAmount
      )
      if (matching) {
        return prev.map((i) => i === matching ? { ...i, quantity: i.quantity + quantity } : i)
      }
      return [...prev, {
        product: selectedProduct._id,
        productName: selectedProduct.name,
        sku: selectedProduct.sku,
        unit: selectedProduct.unit,
        quantity,
        unitPrice,
        costPrice: Number(selectedProduct.buyingPrice) || 0,
        discount: discountAmount,
        available: selectedProduct.quantity
      }]
    })
    setSelectedProduct(null)
    setItemPrice('')
    setItemQuantity(1)
    setItemDiscount(0)
    setError('')
    setTimeout(() => productSearchRef.current?.focus(), 0)
  }

  const addToCart = selectProduct

  const updateQty = (productId, qty) => {
    setCart((prev) => prev.map((i) => {
      if (i.product !== productId) return i
      const q = Math.max(0, Number(qty) || 0)
      if (q > i.available) setError(`Insufficient stock for "${i.productName}". Available: ${i.available}`)
      else setError('')
      return { ...i, quantity: Math.min(q, i.available) }
    }))
  }

  const updateUnitPrice = (productId, value) => {
    if (!hasPermission('sales.update') && user?.role?.name !== 'Super Admin') return
    const v = Math.max(0, Number(value) || 0)
    setCart((prev) => prev.map((i) => i.product === productId ? { ...i, unitPrice: v } : i))
  }

  const updateCostPrice = (productId, value) => {
    if (!hasPermission('sales.update') && user?.role?.name !== 'Super Admin') return
    const v = Math.max(0, Number(value) || 0)
    setCart((prev) => prev.map((i) => i.product === productId ? { ...i, costPrice: v } : i))
  }

  const switchMethod = (m) => {
    setPaymentMethod(m)
    setPayFull(m === 'CASH' || m === 'MOMO' || m === 'BANK')
    setAmountPaidInput('')
  }

  const handleQuickCreated = (p) => {
    setProducts((prev) => [p, ...prev])
    setShowQuickAdd(false)
    if (Number(p.quantity) > 0) addToCart(p)
  }

  const submitSale = async () => {
    setSaving(true)
    setError('')
    try {
      if (allocationMismatch) {
        setError(`Product "Paid now" amounts (${formatMoney(allocatedSum)}) must add up to the amount paid (${formatMoney(amountPaid)}).`)
        return
      }
      const payload = {
        customer: customer?._id,
        customerName: customer ? undefined : newCustomer.name,
        customerPhone: customer ? undefined : newCustomer.phone,
        items: cart.map(({ product, quantity, unitPrice, costPrice, discount }) => ({ product, quantity, unitPrice, costPrice, discount })),
        discount: Number(discount || 0),
        amountPaid,
        paymentMethod,
        paymentReference: paymentReference || undefined,
        dueDate: balance > 0 ? dueDate || undefined : undefined,
        notes: notes || undefined,
        ...(itemPaidList ? { itemPaid: itemPaidList } : {})
      }
      const { data } = await api.post('/sales', payload)
      setCompletedSale(data.data.sale)
      setConfirming(false)
    } catch (err) {
      setError(getError(err))
      setConfirming(false)
    } finally {
      setSaving(false)
    }
  }

  const resetAll = () => {
    setCompletedSale(null)
    setCart([]); setDiscount(0); setPaymentMethod('CASH'); setAmountPaidInput(''); setPayFull(true)
    setPaymentReference(''); setDueDate(''); setNotes(''); setCustomer(null)
    setNewCustomer({ name: '', phone: '' }); setError(''); setItemPaid({})
    setSelectedProduct(null); setItemPrice(''); setItemQuantity(1); setItemDiscount(0)
  }

  /* ---------- Success screen ---------- */
  if (completedSale) {
    return (
      <div className="text-center py-5">
        <div className="mb-3"><i className="bi bi-check-circle-fill text-success" style={{ fontSize: '4rem' }} /></div>
        <h3 className="fw-bold" style={{ color: '#0d3b66' }}>Sale {completedSale.saleNumber} completed</h3>
        <p className="text-muted">
          {formatMoney(completedSale.totalCost)} cost · <strong className="text-success">+{formatMoney(completedSale.totalProfit)} profit</strong> · Total: <strong>{formatMoney(completedSale.total)}</strong> · Paid: <strong>{formatMoney(completedSale.amountPaid)}</strong>
          {completedSale.balance > 0 && <> · Balance: <strong className="text-danger">{formatMoney(completedSale.balance)}</strong></>}
        </p>
        <div className="d-flex justify-content-center gap-2 mt-3">
          <Button variant="primary" onClick={() => navigate(`/sales/${completedSale._id}`)}>
            <i className="bi bi-receipt me-1" />View / Print Invoice
          </Button>
          <Button variant="outline-primary" onClick={resetAll}><i className="bi bi-plus-lg me-1" />Start New Sale</Button>
        </div>
      </div>
    )
  }

  return (
    <div>
      <h4 className="fw-bold mb-3" style={{ color: '#0d3b66' }}>
        <i className="bi bi-cart-plus me-2" />New Sale (POS)
      </h4>

      {error && <Alert variant="danger" dismissible onClose={() => setError('')} className="py-2 small">{error}</Alert>}

      <Row className="g-3">
        {/* Left: catalog */}
        <Col lg={7}>
          <Card body className="mb-3">
            <Form.Label className="small fw-semibold">1. Customer</Form.Label>
            <CustomerSearchSelect
              value={customer}
              onSelect={setCustomer}
              onClear={() => setCustomer(null)}
              placeholder="Search customer by name or phone... or type a new customer below"
            />

            {!customer && (
              <Row className="g-2 mt-2">
                <Col md={6}>
                  <Form.Control size="sm" placeholder="New customer name" value={newCustomer.name} onChange={(e) => setNewCustomer({ ...newCustomer, name: e.target.value })} />
                </Col>
                <Col md={6}>
                  <Form.Control size="sm" placeholder="New customer phone (e.g. 0788123456)" value={newCustomer.phone} onChange={(e) => setNewCustomer({ ...newCustomer, phone: e.target.value })} />
                </Col>
              </Row>
            )}
          </Card>

          <Card body>
            <Form.Label className="small fw-semibold">2. Products</Form.Label>
            <div className="d-flex gap-2 mb-3">
              <div className="flex-grow-1">
                <ProductSearchSelect
                  inputRef={productSearchRef}
                  autoFocus
                  placeholder="Search by name, SKU or scan barcode..."
                  onSelect={selectProduct}
                  priceField="sellingPrice"
                  priceLabel="Selling"
                />
              </div>
              <Button variant="outline-primary" className="text-nowrap flex-shrink-0" onClick={() => setShowQuickAdd(true)} title="Create a new product on the spot">
                <i className="bi bi-plus-lg me-1" />Add Product
              </Button>
            </div>

            <div className="d-flex justify-content-between align-items-center mb-2">
              <span className="small text-muted">Quick picks</span>
              <span className="small text-muted">Tap a product to add it instantly</span>
            </div>

            {selectedProduct && (
              <Card className="border-primary mb-3" style={{ background: '#f8fbff' }}>
                <Card.Body className="p-3">
                  <div className="d-flex justify-content-between align-items-start mb-3">
                    <div>
                      <div className="fw-bold" style={{ color: '#0d3b66' }}>{selectedProduct.name}</div>
                      <div className="small text-muted">{selectedProduct.sku} · {selectedProduct.quantity} available</div>
                    </div>
                    <Button size="sm" variant="link" className="text-secondary p-0" onClick={() => setSelectedProduct(null)}><i className="bi bi-x-lg" /></Button>
                  </div>
                  <Row className="g-2 align-items-end">
                    <Col sm={4}>
                      <Form.Label className="small fw-semibold">Selling Price</Form.Label>
                      <InputGroup size="sm">
                        <InputGroup.Text>RWF</InputGroup.Text>
                        <Form.Control type="number" min="0" step="0.01" value={itemPrice} disabled={!hasPermission('sales.update') && user?.role?.name !== 'Super Admin'} onChange={(e) => setItemPrice(e.target.value)} />
                      </InputGroup>
                    </Col>
                    <Col sm={3}>
                      <Form.Label className="small fw-semibold">Quantity</Form.Label>
                      <Form.Control size="sm" type="number" min="1" max={selectedProduct.quantity} step="1" value={itemQuantity} onChange={(e) => setItemQuantity(e.target.value)} />
                    </Col>
                    <Col sm={3}>
                      <Form.Label className="small fw-semibold">Discount</Form.Label>
                      <InputGroup size="sm"><InputGroup.Text>RWF</InputGroup.Text><Form.Control type="number" min="0" step="0.01" value={itemDiscount} onChange={(e) => setItemDiscount(e.target.value)} /></InputGroup>
                    </Col>
                    <Col sm={2}>
                      {(user?.role?.name === 'Super Admin' || hasPermission('products.read')) && (
                        <div className="small text-muted mb-1">Cost: {formatMoney(selectedProduct.buyingPrice)}</div>
                      )}
                    </Col>
                  </Row>
                  <div className="d-flex justify-content-between align-items-center mt-3">
                    <div className="small text-muted">Subtotal: <strong className="text-dark">{formatMoney(Math.max(0, Number(itemQuantity || 0) * Number(itemPrice || 0) - Number(itemDiscount || 0)))}</strong></div>
                    <Button onClick={addToSale}><i className="bi bi-cart-plus me-1" />ADD TO SALE</Button>
                  </div>
                </Card.Body>
              </Card>
            )}

            <Row className="g-2" xs={2} md={3}>
              {quickProducts.map((p) => (
                <Col key={p._id}>
                  <Card className={`pos-product-card ${p.quantity <= 0 ? 'opacity-50' : ''}`} onClick={() => p.quantity > 0 && addToCart(p)}>
                    <Card.Body className="p-2">
                      <div className="d-flex gap-2 align-items-center">
                        {p.image
                          ? <img src={p.image} alt="" className="pos-thumb" style={{ width: 48 }} />
                          : <span className="pos-thumb d-inline-flex align-items-center justify-content-center" style={{ width: 48 }}><i className="bi bi-box text-secondary" /></span>}
                        <div className="min-w-0">
                          <div className="small fw-semibold text-truncate-2">{p.name}</div>
                          <div className="text-muted" style={{ fontSize: '0.72rem' }}>{p.sku}</div>
                        </div>
                      </div>
                      <div className="d-flex justify-content-between align-items-center mt-2">
                        <strong className="small">{formatMoney(p.sellingPrice)}</strong>
                        <Badge bg="" className={p.quantity === 0 ? 'badge-soft-danger' : p.quantity <= p.minStockLevel ? 'badge-soft-warning' : 'badge-soft-success'}>
                          {p.quantity}
                        </Badge>
                      </div>
                    </Card.Body>
                  </Card>
                </Col>
              ))}
              {quickProducts.length === 0 && <Col className="text-center text-muted py-4">No products available yet.</Col>}
            </Row>
          </Card>
        </Col>

        {/* Right: cart & checkout */}
        <Col lg={5}>
          <Card className="sticky-top" style={{ top: 76 }}>
            <Card.Header className="bg-white d-flex justify-content-between align-items-center">
              <span className="fw-semibold"><i className="bi bi-cart3 me-2" />Cart ({cart.length})</span>
              {cart.length > 0 && <Button variant="link" size="sm" className="p-0 text-danger text-decoration-none" onClick={() => setShowClearConfirm(true)}>clear</Button>}
            </Card.Header>
            <Card.Body style={{ maxHeight: 340, overflowY: 'auto' }}>
              {cart.length === 0 ? (
                <div className="text-center text-muted py-4 small"><i className="bi bi-cart-x fs-2 d-block opacity-50 mb-1" />Cart is empty. Add products from the left.</div>
              ) : cart.map((item) => {
                const lineRevenue = item.quantity * item.unitPrice - item.discount
                const lineCost = item.quantity * item.costPrice
                const lineProfit = lineRevenue - lineCost
                return (
                  <div key={item.product} className="cart-line py-2 border-bottom">
                    <div className="d-flex justify-content-between align-items-start">
                      <div className="min-w-0 pe-2">
                        <div className="small fw-semibold text-truncate-2">{item.productName}</div>
                        <div className="text-muted" style={{ fontSize: '0.72rem' }}>{item.sku} · {item.unit}</div>
                      </div>
                      <button className="btn btn-sm btn-link text-danger p-0" onClick={() => setCart(cart.filter((i) => i.product !== item.product))}>
                        <i className="bi bi-x-lg small" />
                      </button>
                    </div>

                    <div className="d-flex align-items-center gap-2 mt-1">
                      <Button size="sm" variant="light" className="border py-0 px-2" onClick={() => updateQty(item.product, item.quantity - 1)}>−</Button>
                      <Form.Control size="sm" type="number" min="1" max={item.available} value={item.quantity} onChange={(e) => updateQty(item.product, e.target.value)} style={{ width: 64 }} />
                      <Button size="sm" variant="light" className="border py-0 px-2" onClick={() => updateQty(item.product, item.quantity + 1)} disabled={item.quantity >= item.available}>+</Button>
                      <small className="text-muted ms-1" style={{ fontSize: '0.72rem' }}>{item.available} in stock</small>
                    </div>

                    <div className="d-flex align-items-center gap-2 mt-1">
                      <div className="flex-grow-1">
                        <Form.Label className="mb-0 d-block" style={{ fontSize: '0.68rem' }}>Selling price</Form.Label>
                        <InputGroup size="sm">
                          <InputGroup.Text style={{ fontSize: '0.72rem' }}>RWF</InputGroup.Text>
                          <Form.Control size="sm" type="number" min="0" step="0.01" value={item.unitPrice} disabled={!hasPermission('sales.update') && user?.role?.name !== 'Super Admin'} onChange={(e) => updateUnitPrice(item.product, e.target.value)} />
                        </InputGroup>
                      </div>
                      <div className="flex-grow-1">
                        <OverlayTrigger placement="top" overlay={(props) => (
                          <Tooltip {...props}>Cost at purchase time. Editing it only affects THIS sale's profit & stock valuation.</Tooltip>
                        )}>
                          <Form.Label className="mb-0 d-block" style={{ fontSize: '0.68rem' }}>Cost price</Form.Label>
                        </OverlayTrigger>
                        <InputGroup size="sm">
                          <InputGroup.Text style={{ fontSize: '0.72rem' }}>RWF</InputGroup.Text>
                          <Form.Control size="sm" type="number" min="0" step="0.01" value={item.costPrice} disabled={!hasPermission('sales.update') && user?.role?.name !== 'Super Admin'} onChange={(e) => updateCostPrice(item.product, e.target.value)} />
                        </InputGroup>
                      </div>
                    </div>

                    <div className="d-flex justify-content-between align-items-center mt-1 small">
                      <span className="text-muted" style={{ fontSize: '0.75rem' }}>Cost {formatMoney(lineCost)} · Revenue {formatMoney(lineRevenue)}</span>
                      <Badge bg="" className={lineProfit >= 0 ? 'badge-soft-success' : 'badge-soft-danger'}>
                        {lineProfit >= 0 ? '+' : ''}{formatMoney(lineProfit)} profit
                      </Badge>
                    </div>

                    {showItemAllocation && (
                      <div className="d-flex align-items-center gap-2 mt-1 bg-light border rounded p-1">
                        <span className="small text-muted" style={{ fontSize: '0.72rem' }}>Paid now</span>
                        <InputGroup size="sm">
                          <InputGroup.Text style={{ fontSize: '0.72rem' }}>RWF</InputGroup.Text>
                          <Form.Control
                            size="sm" type="number" min="0" step="0.01"
                            value={itemPaid[item.product] ?? 0}
                            onChange={(e) => setItemPaidClamped(item.product, e.target.value)}
                          />
                        </InputGroup>
                        <Button size="sm" variant="outline-success" className="text-nowrap px-2 py-0" onClick={() => setItemPaidClamped(item.product, lineRevenue)}>
                          <i className="bi bi-check2-circle me-1" />Full
                        </Button>
                      </div>
                    )}
                  </div>
                )
              })}
            </Card.Body>

            <Card.Footer className="bg-white">
              <div className="d-flex justify-content-between small mb-1">
                <span className="text-muted">Subtotal</span><strong>{formatMoney(subtotal)}</strong>
              </div>
              <div className="d-flex justify-content-between small mb-1">
                <span className="text-muted">Total cost</span><strong>{formatMoney(totalCost)}</strong>
              </div>
              <div className="d-flex justify-content-between small mb-1">
                <span className="text-muted">Est. profit</span>
                <strong className={estimatedProfit >= 0 ? 'text-success' : 'text-danger'}>{estimatedProfit >= 0 ? '+' : ''}{formatMoney(estimatedProfit)}</strong>
              </div>
              <div className="d-flex justify-content-between align-items-center small mb-2">
                <span className="text-muted">Discount (RWF)</span>
                <Form.Control size="sm" type="number" min="0" value={discount} onChange={(e) => setDiscount(e.target.value)} style={{ width: 110 }} />
              </div>
              <hr className="my-2" />
              <div className="d-flex justify-content-between mb-3">
                <span className="fw-bold">TOTAL</span>
                <span className="fw-bold fs-5" style={{ color: '#0d3b66' }}>{formatMoney(total)}</span>
              </div>

              <Form.Group className="mb-2">
                <Form.Label className="small fw-semibold">3. Payment Method *</Form.Label>
                <div className="d-flex gap-2 flex-wrap">
                  {PAYMENT_METHODS.map(([val, icon, label]) => (
                    <Button key={val} size="sm" variant={paymentMethod === val ? 'primary' : 'outline-secondary'} onClick={() => switchMethod(val)}>
                      <i className={`bi ${icon} me-1`} />{label}
                    </Button>
                  ))}
                </div>
              </Form.Group>

              {(paymentMethod === 'MOMO' || paymentMethod === 'BANK') && (
                <Form.Group className="mb-2">
                  <Form.Label className="small">{paymentMethod === 'MOMO' ? 'MoMo Transaction ID (optional)' : 'Bank Slip / Reference (optional)'}</Form.Label>
                  <Form.Control size="sm" value={paymentReference} onChange={(e) => setPaymentReference(e.target.value)} placeholder={paymentMethod === 'MOMO' ? 'e.g. 1234567.ABCD' : 'e.g. BK-889123'} />
                </Form.Group>
              )}

              <Form.Group className="mb-2">
                <div className="d-flex justify-content-between align-items-center">
                  <Form.Label className="small fw-semibold mb-0">Amount Paid (RWF)</Form.Label>
                  <Form.Check
                    type="switch"
                    id="pay-full-switch"
                    label={isCreditType ? 'No down payment' : 'Pay in full'}
                    checked={payFull}
                    onChange={(e) => setPayFull(e.target.checked)}
                    className="small"
                  />
                </div>
                {!payFull && (
                  <InputGroup size="sm" className="mt-1">
                    <InputGroup.Text>RWF</InputGroup.Text>
                    <Form.Control size="sm" type="number" min="0" max={maxPaid} value={amountPaidInput} onChange={(e) => setAmountPaidInput(e.target.value)} placeholder="0" />
                  </InputGroup>
                )}
                <Form.Text className="text-muted d-block small">
                  {balance > 0
                    ? `Paying ${formatMoney(amountPaid)} now leaves a credit balance of ${formatMoney(balance)} - a loan record will be created.`
                    : 'Fully paid - no credit will be created.'}
                </Form.Text>
                {showItemAllocation && (
                  <div className="d-flex align-items-center justify-content-between gap-2 mt-1">
                    <small className={allocationMismatch ? 'text-danger fw-semibold' : 'text-muted'} style={{ fontSize: '0.72rem' }}>
                      {allocationMismatch
                        ? `Product "Paid now" total is ${formatMoney(allocatedSum)}, must equal ${formatMoney(amountPaid)}`
                        : `Product "Paid now" split: ${formatMoney(allocatedSum)} of ${formatMoney(amountPaid)} allocated`}
                    </small>
                    <Button size="sm" variant="outline-secondary" className="px-2 py-0 text-nowrap" onClick={distributeEvenly} disabled={!cart.length || balance < 0}>
                      <i className="bi bi-diagram-3 me-1" />Distribute evenly
                    </Button>
                  </div>
                )}
              </Form.Group>

              {balance > 0 && (
                <Row className="g-2 mb-2">
                  <Col sm={6}>
                    <Form.Group>
                      <Form.Label className="small">Due Date</Form.Label>
                      <Form.Control size="sm" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
                    </Form.Group>
                  </Col>
                  <Col sm={6}>
                    <Form.Group>
                      <Form.Label className="small">Reference (optional)</Form.Label>
                      <Form.Control size="sm" value={paymentReference} onChange={(e) => setPaymentReference(e.target.value)} placeholder="Receipt / note" />
                    </Form.Group>
                  </Col>
                </Row>
              )}

              <Form.Group className="mb-3">
                <Form.Control size="sm" placeholder="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} />
              </Form.Group>

              <Button className="w-100 py-2 fw-semibold" disabled={cart.length === 0 || saving || allocationMismatch} onClick={() => setConfirming(true)}>
                <i className="bi bi-check-circle me-1" />Complete Sale — {formatMoney(total)}
              </Button>
            </Card.Footer>
          </Card>
        </Col>
      </Row>

      {/* Confirmation modal */}
      <Modal show={confirming} onHide={() => !saving && setConfirming(false)} centered backdrop="static">
        <Modal.Header closeButton={!saving}><Modal.Title className="fs-6 fw-bold"><i className="bi bi-patch-check me-2 text-success" />Confirm Sale</Modal.Title></Modal.Header>
        <Modal.Body>
          <table className="table table-sm small mb-3">
            <tbody>
              <tr><td className="text-muted">Customer</td><td className="text-end fw-semibold">{customer ? `${customer.name} (${customer.phone})` : `${newCustomer.name || '-'} (${newCustomer.phone || '-'})`}</td></tr>
              <tr><td className="text-muted">Items</td><td className="text-end">{cart.reduce((s, i) => s + i.quantity, 0)} unit(s), {cart.length} product(s)</td></tr>
              <tr><td className="text-muted">Total cost</td><td className="text-end">{formatMoney(totalCost)}</td></tr>
              <tr><td className="text-muted">Est. profit</td><td className="text-end fw-semibold text-success">+{formatMoney(estimatedProfit)}</td></tr>
              <tr><td className="text-muted">Total</td><td className="text-end fw-bold">{formatMoney(total)}</td></tr>
              <tr><td className="text-muted">Payment Method</td><td className="text-end">{paymentMethod}</td></tr>
              <tr><td className="text-muted">Amount Paid</td><td className="text-end">{formatMoney(amountPaid)}</td></tr>
              {itemPaidList && (
                <tr>
                  <td className="text-muted">Paid per product</td>
                  <td className="text-end small">
                    {cart.map((item, idx) => itemPaidList[idx] > 0 ? `${item.productName}: ${formatMoney(itemPaidList[idx])}` : null)
                      .filter(Boolean).join(' · ') || '—'}
                  </td>
                </tr>
              )}
              {balance > 0 && (
                <tr className="table-warning"><td className="text-muted">Credit Balance</td><td className="text-end fw-bold text-danger">{formatMoney(balance)}</td></tr>
              )}
            </tbody>
          </table>
          <p className="small text-muted mb-0">Stock will be reduced immediately and all movements recorded. Cost & profit reflect the prices above.</p>
        </Modal.Body>
        <Modal.Footer>
          <Button variant="light" onClick={() => setConfirming(false)} disabled={saving}>Cancel</Button>
          <Button onClick={submitSale} disabled={saving}>
            {saving ? <><span className="spinner-border spinner-border-sm me-1" />Processing...</> : <><i className="bi bi-check-lg me-1" />Confirm & Complete</>}
          </Button>
        </Modal.Footer>
      </Modal>

      <QuickAddProduct
        show={showQuickAdd}
        onClose={() => !saving && setShowQuickAdd(false)}
        onCreated={handleQuickCreated}
      />
      <Modal show={showClearConfirm} onHide={() => setShowClearConfirm(false)} centered>
        <Modal.Header closeButton><Modal.Title className="fs-6 fw-bold">Clear current cart?</Modal.Title></Modal.Header>
        <Modal.Body className="text-muted small">All unsaved products will be removed. This cannot be undone.</Modal.Body>
        <Modal.Footer>
          <Button variant="light" onClick={() => setShowClearConfirm(false)}>Keep Cart</Button>
          <Button variant="danger" onClick={() => { setCart([]); setItemPaid({}); setShowClearConfirm(false); setTimeout(() => productSearchRef.current?.focus(), 0) }}>Clear Cart</Button>
        </Modal.Footer>
      </Modal>
    </div>
  )
}