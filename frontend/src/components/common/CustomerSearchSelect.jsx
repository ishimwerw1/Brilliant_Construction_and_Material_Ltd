import AsyncSearchSelect, { highlightMatch } from './AsyncSearchSelect'
import api from '../../api/client'
import { formatMoney } from '../../context/LanguageContext'

const fetchCustomers = async (query, { signal }) => {
  const { data } = await api.get('/customers/search', { params: { q: query, limit: 10 }, signal })
  return data.data.customers || []
}

export default function CustomerSearchSelect({
  value,
  onSelect,
  onClear,
  placeholder = 'Search customers by name or phone...',
  ...rest
}) {
  return (
    <AsyncSearchSelect
      {...rest}
      value={value}
      onSelect={onSelect}
      onClear={onClear}
      fetchOptions={fetchCustomers}
      placeholder={placeholder}
      icon="bi-person-search"
      ariaLabel="Customer search"
      noResultsText="No matching customers"
      renderOption={(customer, query) => (
        <div className="async-search-row">
          <div className="async-search-row-main min-w-0">
            <div className="async-search-title text-truncate">{highlightMatch(customer.name, query)}</div>
            <div className="async-search-meta">
              <span className="async-search-code">{highlightMatch(customer.phone, query)}</span>
              {customer.email && <span className="text-truncate">{customer.email}</span>}
              {customer.address && <span className="text-truncate">{customer.address}</span>}
            </div>
          </div>
          {Number(customer.outstandingBalance) > 0 && (
            <div className="async-search-row-side flex-shrink-0">
              <span className="badge badge-soft-danger">Owes {formatMoney(customer.outstandingBalance)}</span>
            </div>
          )}
        </div>
      )}
      renderSelected={(customer) => (
        <div className="min-w-0">
          <div className="async-search-selected-title text-truncate">{customer.name}</div>
          <div className="async-search-selected-meta text-truncate">
            <span className="async-search-code">{customer.phone}</span>
            {customer.email && <span>{customer.email}</span>}
            {Number(customer.outstandingBalance) > 0 && (
              <span className="text-danger">Owes {formatMoney(customer.outstandingBalance)}</span>
            )}
          </div>
        </div>
      )}
    />
  )
}
