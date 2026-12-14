import AsyncSearchSelect, { highlightMatch } from './AsyncSearchSelect'
import api from '../../api/client'

const fetchSuppliers = async (query, { signal }) => {
  const { data } = await api.get('/suppliers/search', { params: { q: query, limit: 10 }, signal })
  return data.data.suppliers || []
}

export default function SupplierSearchSelect({
  value,
  onSelect,
  onClear,
  placeholder = 'Search suppliers by name, company or phone...',
  ...rest
}) {
  return (
    <AsyncSearchSelect
      {...rest}
      value={value}
      onSelect={onSelect}
      onClear={onClear}
      fetchOptions={fetchSuppliers}
      placeholder={placeholder}
      icon="bi-truck"
      ariaLabel="Supplier search"
      noResultsText="No matching suppliers"
      renderOption={(supplier, query) => (
        <div className="async-search-row">
          <div className="async-search-row-main min-w-0">
            <div className="async-search-title text-truncate">{highlightMatch(supplier.name, query)}</div>
            <div className="async-search-meta">
              <span className="async-search-code">{highlightMatch(supplier.phone, query)}</span>
              {supplier.companyName && <span className="text-truncate">{supplier.companyName}</span>}
              {supplier.email && <span className="text-truncate">{supplier.email}</span>}
            </div>
          </div>
        </div>
      )}
      renderSelected={(supplier) => (
        <div className="min-w-0">
          <div className="async-search-selected-title text-truncate">{supplier.name}</div>
          <div className="async-search-selected-meta text-truncate">
            <span className="async-search-code">{supplier.phone}</span>
            {supplier.companyName && <span>{supplier.companyName}</span>}
            {supplier.email && <span>{supplier.email}</span>}
          </div>
        </div>
      )}
    />
  )
}
