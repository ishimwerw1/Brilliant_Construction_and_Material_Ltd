import AsyncSearchSelect, { highlightMatch } from './AsyncSearchSelect'
import api from '../../api/client'
import { formatMoney } from '../../context/LanguageContext'

const fetchProducts = async (query, { signal }) => {
  const { data } = await api.get('/products/search', { params: { q: query, limit: 12 }, signal })
  return data.data.products || []
}

const stockBadgeClass = (product) => {
  if (Number(product.quantity) <= 0) return 'badge-soft-danger'
  if (Number(product.quantity) <= Number(product.minStockLevel ?? 0)) return 'badge-soft-warning'
  return 'badge-soft-success'
}

export default function ProductSearchSelect({
  value,
  onSelect,
  onClear,
  placeholder = 'Search products by name, SKU or barcode...',
  priceField = null,
  priceLabel = 'Price',
  ...rest
}) {
  return (
    <AsyncSearchSelect
      {...rest}
      value={value}
      onSelect={onSelect}
      onClear={onClear}
      fetchOptions={fetchProducts}
      placeholder={placeholder}
      icon="bi-box-seam"
      ariaLabel="Product search"
      noResultsText="No matching products"
      renderOption={(product, query) => (
        <div className="async-search-row">
          <div className="async-search-row-main min-w-0">
            <div className="async-search-title text-truncate">{highlightMatch(product.name, query)}</div>
            <div className="async-search-meta">
              <span className="async-search-code">{highlightMatch(product.sku || 'NO-SKU', query)}</span>
              {product.category?.name && <span>{product.category.name}</span>}
              {priceField && (
                <span className="async-search-price">
                  {priceLabel}: {formatMoney(product[priceField])}
                </span>
              )}
            </div>
          </div>
          <div className="async-search-row-side flex-shrink-0 text-end">
            <span className={`badge ${stockBadgeClass(product)}`}>
              {Number(product.quantity) || 0} {product.unit || 'unit'}
            </span>
            <div className="async-search-stock-caption">in stock</div>
          </div>
        </div>
      )}
      renderSelected={(product) => (
        <div className="min-w-0">
          <div className="async-search-selected-title text-truncate">{product.name}</div>
          <div className="async-search-selected-meta text-truncate">
            <span className="async-search-code">{product.sku || 'NO-SKU'}</span>
            {product.quantity != null && <span>Stock: <strong>{Number(product.quantity) || 0}</strong> {product.unit || 'unit'}</span>}
            {product.category?.name && <span>{product.category.name}</span>}
            {priceField && <span>{priceLabel}: {formatMoney(product[priceField])}</span>}
          </div>
        </div>
      )}
    />
  )
}
