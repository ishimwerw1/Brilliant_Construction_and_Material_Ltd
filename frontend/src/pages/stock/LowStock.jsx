import { useEffect, useState } from 'react'
import { Card, Row, Col, Badge, Form, InputGroup } from 'react-bootstrap'
import { Link } from 'react-router-dom'
import api from '../../api/client'
import Loading from '../../components/common/Loading'
import useDebouncedValue from '../../hooks/useDebouncedValue'

const matchesQuery = (product, term) => {
  if (!term) return true
  const q = term.toLowerCase()
  return [product.name, product.sku, product.category?.name].some((value) =>
    String(value || '').toLowerCase().includes(q)
  )
}

export default function LowStock() {
  const [low, setLow] = useState([])
  const [out, setOut] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 250)

  useEffect(() => {
    Promise.all([api.get('/stock/low'), api.get('/stock/out-of-stock')])
      .then(([l, o]) => {
        setLow(l.data.data.products)
        setOut(o.data.data.products)
      })
      .finally(() => setLoading(false))
  }, [])

  if (loading) return <Loading full />

  const filteredLow = low.filter((p) => matchesQuery(p, debouncedSearch))
  const filteredOut = out.filter((p) => matchesQuery(p, debouncedSearch))

  const Table = ({ items, emptyText }) => (
    <div className="table-responsive">
      <table className="table table-sm table-hover align-middle mb-0">
        <thead>
          <tr><th>Product</th><th>SKU</th><th>Qty</th><th>Min</th><th>Category</th><th></th></tr>
        </thead>
        <tbody>
          {items.length === 0 && <tr><td colSpan={6} className="text-center text-muted py-4">{emptyText}</td></tr>}
          {items.map((p) => (
            <tr key={p._id}>
              <td className="small fw-semibold">{p.name}</td>
              <td><code className="small">{p.sku}</code></td>
              <td className={`fw-bold ${p.quantity === 0 ? 'text-danger' : 'text-warning'}`}>{p.quantity}</td>
              <td>{p.minStockLevel}</td>
              <td className="small">{p.category?.name || '-'}</td>
              <td><Link to={`/products/${p._id}`} className="btn btn-sm btn-light border"><i className="bi bi-eye" /></Link></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2">
        <h4 className="fw-bold mb-0" style={{ color: '#0d3b66' }}>
          <i className="bi bi-exclamation-triangle me-2" />Stock Alerts
        </h4>
        <InputGroup size="sm" style={{ maxWidth: 340 }}>
          <InputGroup.Text><i className="bi bi-search" /></InputGroup.Text>
          <Form.Control
            type="search"
            placeholder="Filter by name, SKU or category..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Filter stock alerts"
          />
          {search && (
            <button
              type="button"
              className="async-search-clear-input"
              onClick={() => setSearch('')}
              title="Clear filter"
              aria-label="Clear filter"
            >
              <i className="bi bi-x-lg" />
            </button>
          )}
        </InputGroup>
      </div>
      {debouncedSearch && (
        <div className="small text-muted mb-2">
          Showing {filteredLow.length + filteredOut.length} match(es) for “{debouncedSearch}”.
        </div>
      )}
      <Row className="g-3">
        <Col lg={6}>
          <Card className="h-100 border-top border-3" style={{ borderTopColor: '#f9a825' }}>
            <Card.Header className="bg-white d-flex justify-content-between align-items-center">
              <span className="fw-semibold"><i className="bi bi-exclamation-triangle text-warning me-2" />Low Stock</span>
              <Badge bg="" className="badge-soft-warning">{filteredLow.length}</Badge>
            </Card.Header>
            <Card.Body className="p-0 pt-2">
              <Table items={filteredLow} emptyText={debouncedSearch ? 'No low-stock products match your filter.' : 'No low-stock products. Well done!'} />
            </Card.Body>
          </Card>
        </Col>
        <Col lg={6}>
          <Card className="h-100 border-top border-3" style={{ borderTopColor: '#c0392b' }}>
            <Card.Header className="bg-white d-flex justify-content-between align-items-center">
              <span className="fw-semibold"><i className="bi bi-x-octagon text-danger me-2" />Out of Stock</span>
              <Badge bg="" className="badge-soft-danger">{filteredOut.length}</Badge>
            </Card.Header>
            <Card.Body className="p-0 pt-2">
              <Table items={filteredOut} emptyText={debouncedSearch ? 'No out-of-stock products match your filter.' : 'Nothing is out of stock.'} />
            </Card.Body>
          </Card>
        </Col>
      </Row>
      <Link to="/stock/in" className="btn btn-primary btn-sm mt-3"><i className="bi bi-box-arrow-in-down me-1" />Go to Stock In</Link>
    </div>
  )
}
