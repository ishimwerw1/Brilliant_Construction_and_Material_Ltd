import { useEffect, useState } from 'react'
import { Modal, Form, Row, Col, Button, Alert, Badge, Card } from 'react-bootstrap'
import api from '../../api/client'
import { getError } from '../../api/client'
import SupplierSearchSelect from '../../components/common/SupplierSearchSelect'

const UNITS = ['piece', 'meter', 'box', 'bag', 'packet', 'roll', 'liter', 'kg', 'carton']

const empty = {
  name: '', sku: '', barcode: '', category: '', brand: '', description: '',
  unit: 'piece', buyingPrice: '', sellingPrice: '', quantity: 0,
  minStockLevel: 5, supplier: '', location: '', status: 'ACTIVE'
}

export default function ProductForm({ show, onClose, onSaved, product }) {
  const isEdit = Boolean(product)
  const [form, setForm] = useState(empty)
  const [categories, setCategories] = useState([])
  const [selectedSupplier, setSelectedSupplier] = useState(null)
  const [imageFile, setImageFile] = useState(null)
  const [preview, setPreview] = useState(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [fieldErrors, setFieldErrors] = useState({})

  useEffect(() => {
    if (!show) return
    setError('')
    setFieldErrors({})
    setImageFile(null)
    setPreview(null)
    if (product) {
      const { _id, image, createdAt, updatedAt, stockState, __v, ...rest } = product
      const supplierRef = rest.supplier
      const supplierId = supplierRef?._id || supplierRef || ''
      setForm({
        ...empty,
        ...rest,
        category: rest.category?._id || rest.category || '',
        supplier: supplierId
      })
      setSelectedSupplier(supplierId ? { _id: supplierId, name: supplierRef?.name || 'Linked supplier' } : null)
      if (image) setPreview(image)
    } else {
      setForm(empty)
      setSelectedSupplier(null)
    }
    api.get('/categories').then((catRes) => {
      setCategories(catRes.data.data.categories)
    }).catch(() => {})
  }, [show, product])

  const set = (field) => (e) => setForm((f) => ({ ...f, [field]: e.target.value }))

  // Fetch an auto-generated SKU suggestion for the selected category
  const suggestSku = async (categoryId) => {
    try {
      const { data } = await api.get('/products/next-sku', { params: categoryId ? { categoryId } : {} })
      setForm((f) => ({ ...f, sku: data.data.sku }))
    } catch { /* keep manual entry */ }
  }

  const onCategoryChange = (e) => {
    const categoryId = e.target.value
    setForm((f) => ({ ...f, category: categoryId }))
    if (!isEdit && !form.sku.trim()) suggestSku(categoryId)
  }

  const pickImage = (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    setImageFile(file)
    setPreview(URL.createObjectURL(file))
  }

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    const nextErrors = {}
    if (!form.name.trim()) nextErrors.name = 'Product name is required.'
    if (!form.category) nextErrors.category = 'Select a category.'
    if (form.buyingPrice === '' || Number(form.buyingPrice) < 0) nextErrors.buyingPrice = 'Buying price must be zero or more.'
    if (form.sellingPrice === '' || Number(form.sellingPrice) < 0) nextErrors.sellingPrice = 'Selling price must be zero or more.'
    if (Number(form.buyingPrice) > Number(form.sellingPrice)) nextErrors.sellingPrice = 'Selling price should not be below buying price.'
    if (form.quantity === '' || Number(form.quantity) < 0) nextErrors.quantity = 'Initial stock cannot be negative.'
    if (form.minStockLevel === '' || Number(form.minStockLevel) < 0) nextErrors.minStockLevel = 'Minimum stock cannot be negative.'
    if (Object.keys(nextErrors).length) {
      setFieldErrors(nextErrors)
      setError('Please correct the highlighted fields.')
      return
    }
    setFieldErrors({})
    setSaving(true)
    try {
      const payload = new FormData()
      Object.entries(form).forEach(([k, v]) => {
        if (v !== '' && v !== null && v !== undefined) payload.append(k, v)
      })
      if (imageFile) payload.append('image', imageFile)
      if (isEdit) {
        await api.put(`/products/${product._id}`, payload)
      } else {
        await api.post('/products', payload)
      }
      onSaved()
    } catch (err) {
      setError(getError(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal show={show} onHide={onClose} centered size="lg" backdrop="static">
      <Form onSubmit={submit}>
        <Modal.Header closeButton>
          <Modal.Title className="fs-6 fw-bold">
            <i className="bi bi-box-seam me-2 text-primary" />
            {isEdit ? 'Edit Product' : 'Add Product'}
          </Modal.Title>
        </Modal.Header>
        <Modal.Body className="bcml-product-modal-body">
          {error && <Alert variant="danger" className="py-2 small mb-3">{error}</Alert>}
          <Card className="bcml-form-section mb-3">
            <Card.Header><i className="bi bi-info-circle me-2" />Product Information</Card.Header>
            <Card.Body>
              <Row className="g-3">
                <Col md={8}>
                  <Form.Group>
                    <Form.Label>Product Name <span className="text-danger">*</span></Form.Label>
                    <Form.Control value={form.name} onChange={set('name')} isInvalid={Boolean(fieldErrors.name)} placeholder="e.g. PVC Pipe 25mm" />
                    <Form.Control.Feedback type="invalid">{fieldErrors.name}</Form.Control.Feedback>
                  </Form.Group>
                </Col>
                <Col md={4}>
                  <Form.Group>
                    <Form.Label>SKU / Product Code</Form.Label>
                    <div className="d-flex gap-2">
                      <Form.Control value={form.sku} onChange={set('sku')} placeholder="Auto-generated" style={{ textTransform: 'uppercase' }} />
                      {!isEdit && <Button variant="outline-primary" type="button" title="Generate unique SKU" onClick={() => suggestSku(form.category)}><i className="bi bi-magic" /></Button>}
                    </div>
                    <Form.Text muted>Unique code; leave empty to generate.</Form.Text>
                  </Form.Group>
                </Col>
                <Col md={4}>
                  <Form.Group>
                    <Form.Label>Category <span className="text-danger">*</span></Form.Label>
                    <Form.Select value={form.category} onChange={onCategoryChange} isInvalid={Boolean(fieldErrors.category)}>
                      <option value="">Select category</option>
                      {categories.map((c) => <option key={c._id} value={c._id}>{c.parent ? `${c.parent.name} → ${c.name}` : c.name}</option>)}
                    </Form.Select>
                    <Form.Control.Feedback type="invalid">{fieldErrors.category}</Form.Control.Feedback>
                  </Form.Group>
                </Col>
                <Col md={4}>
                  <Form.Group><Form.Label>Brand</Form.Label><Form.Control value={form.brand} onChange={set('brand')} placeholder="Optional brand" /></Form.Group>
                </Col>
                <Col md={4}>
                  <Form.Group><Form.Label>Barcode</Form.Label><Form.Control value={form.barcode} onChange={set('barcode')} placeholder="Scan or enter" /></Form.Group>
                </Col>
                <Col md={8}>
                  <Form.Group><Form.Label>Description</Form.Label><Form.Control as="textarea" rows={3} value={form.description} onChange={set('description')} placeholder="Optional product details" /></Form.Group>
                </Col>
                <Col md={4}>
                  <Form.Group>
                    <Form.Label>Product Image</Form.Label>
                    <div className="bcml-image-upload">
                      {preview && <img src={preview} alt="Product preview" />}
                      <Form.Control type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={pickImage} />
                    </div>
                  </Form.Group>
                </Col>
              </Row>
            </Card.Body>
          </Card>

          <Card className="bcml-form-section mb-3">
            <Card.Header><i className="bi bi-currency-dollar me-2" />Pricing Information <Badge bg="" className="badge-soft-primary ms-2">RWF</Badge></Card.Header>
            <Card.Body>
              <Row className="g-3">
                <Col md={4}>
                  <Form.Group><Form.Label>Buying Price <span className="text-danger">*</span></Form.Label><Form.Control type="number" min="0" step="0.01" value={form.buyingPrice} onChange={set('buyingPrice')} isInvalid={Boolean(fieldErrors.buyingPrice)} /><Form.Control.Feedback type="invalid">{fieldErrors.buyingPrice}</Form.Control.Feedback></Form.Group>
                </Col>
                <Col md={4}>
                  <Form.Group><Form.Label>Selling Price <span className="text-danger">*</span></Form.Label><Form.Control type="number" min="0" step="0.01" value={form.sellingPrice} onChange={set('sellingPrice')} isInvalid={Boolean(fieldErrors.sellingPrice)} /><Form.Control.Feedback type="invalid">{fieldErrors.sellingPrice}</Form.Control.Feedback></Form.Group>
                </Col>
                <Col md={4}>
                  <Form.Group><Form.Label>Currency</Form.Label><Form.Control value="RWF" disabled /></Form.Group>
                </Col>
              </Row>
            </Card.Body>
          </Card>

          <Card className="bcml-form-section">
            <Card.Header><i className="bi bi-boxes me-2" />Initial Stock</Card.Header>
            <Card.Body>
              <Row className="g-3">
                {!isEdit && <Col md={3}><Form.Group><Form.Label>Opening Quantity</Form.Label><Form.Control type="number" min="0" value={form.quantity} onChange={set('quantity')} isInvalid={Boolean(fieldErrors.quantity)} /><Form.Control.Feedback type="invalid">{fieldErrors.quantity}</Form.Control.Feedback></Form.Group></Col>}
                <Col md={3}><Form.Group><Form.Label>Minimum Stock Level</Form.Label><Form.Control type="number" min="0" value={form.minStockLevel} onChange={set('minStockLevel')} isInvalid={Boolean(fieldErrors.minStockLevel)} /><Form.Control.Feedback type="invalid">{fieldErrors.minStockLevel}</Form.Control.Feedback></Form.Group></Col>
                <Col md={3}><Form.Group><Form.Label>Unit of Measurement <span className="text-danger">*</span></Form.Label><Form.Select value={form.unit} onChange={set('unit')}>{UNITS.map((u) => <option key={u} value={u}>{u}</option>)}</Form.Select></Form.Group></Col>
                <Col md={isEdit ? 6 : 3}>
                  <Form.Group>
                    <Form.Label>Supplier</Form.Label>
                    <SupplierSearchSelect
                      value={selectedSupplier}
                      onSelect={(supplier) => {
                        setSelectedSupplier(supplier)
                        setForm((f) => ({ ...f, supplier: supplier._id }))
                      }}
                      onClear={() => {
                        setSelectedSupplier(null)
                        setForm((f) => ({ ...f, supplier: '' }))
                      }}
                      placeholder="Search supplier by name or phone..."
                      size="sm"
                    />
                  </Form.Group>
                </Col>
                <Col md={12}><Form.Group><Form.Label>Storage Location</Form.Label><Form.Control value={form.location} onChange={set('location')} placeholder="e.g. Warehouse A, Shelf 2" /></Form.Group></Col>
              </Row>
            </Card.Body>
          </Card>
        </Modal.Body>
        <Modal.Footer>
          <Button variant="light" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" disabled={saving}>
            {saving ? <><span className="spinner-border spinner-border-sm me-1" />Saving...</> : <><i className="bi bi-check-lg me-1" />Save Product</>}
          </Button>
        </Modal.Footer>
      </Form>
    </Modal>
  )
}
