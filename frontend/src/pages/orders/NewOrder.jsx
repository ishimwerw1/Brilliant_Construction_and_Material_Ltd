import { Alert } from 'react-bootstrap'
import { useNavigate } from 'react-router-dom'
import OrderForm from '../../components/orders/OrderForm'

export default function NewOrder() {
  const navigate = useNavigate()

  return (
    <div>
      <div className="mb-3">
        <h4 className="fw-bold mb-0" style={{ color: '#0d3b66' }}>
          <i className="bi bi-clipboard-plus me-2" />New Order
        </h4>
        <small className="text-muted">Create an order without touching stock or sales. Complete the payment later to convert it into a sale.</small>
      </div>

      <Alert variant="light" className="border small py-2">
        <i className="bi bi-lightbulb me-1 text-warning" />
        Product search updates instantly as you type. Orders do not reserve or deduct stock until they are completed.
      </Alert>

      <OrderForm
        mode="create"
        onCancel={() => navigate('/orders')}
        onSaved={(order, message) => {
          if (order?._id) navigate(`/orders/${order._id}`, { state: { flash: message } })
          else navigate('/orders')
        }}
      />
    </div>
  )
}
