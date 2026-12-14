import { useEffect, useRef, useState } from 'react'
import { Table, Pagination, Form, InputGroup, Button } from 'react-bootstrap'
import { useLanguage } from '../../context/LanguageContext'
import useDebouncedValue from '../../hooks/useDebouncedValue'

export default function DataTable({
  columns,
  data,
  loading,
  page,
  pages,
  total,
  onPageChange,
  search,
  onSearchChange,
  searchPlaceholder,
  searchDebounceMs = 280,
  toolbar,
  emptyText
}) {
  const { t } = useLanguage()
  const controlled = search !== undefined
  const [input, setInput] = useState(search ?? '')
  const debounced = useDebouncedValue(input, searchDebounceMs)
  const lastSent = useRef(search ?? '')
  const lastExternal = useRef(search ?? '')

  // Keep the field in sync when a page resets or applies a search externally.
  useEffect(() => {
    if (!controlled) return
    const next = search ?? ''
    if (next === lastExternal.current) return
    lastExternal.current = next
    lastSent.current = next
    setInput(next)
  }, [search, controlled])

  // Emit only after the user pauses typing.
  useEffect(() => {
    if (debounced === lastSent.current) return
    lastSent.current = debounced
    lastExternal.current = debounced
    onSearchChange?.(debounced)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced])

  const applyInput = (value) => setInput(value)

  return (
    <div>
      {(onSearchChange || toolbar) && (
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          {onSearchChange ? (
            <InputGroup style={{ maxWidth: 360 }}>
              <InputGroup.Text><i className="bi bi-search" /></InputGroup.Text>
              <Form.Control
                type="search"
                placeholder={searchPlaceholder || t('searchPlaceholder')}
                value={input}
                aria-label={searchPlaceholder || t('searchPlaceholder')}
                onChange={(event) => applyInput(event.target.value)}
              />
              {input && (
                <button
                  type="button"
                  className="async-search-clear-input"
                  title={t('clear') || 'Clear'}
                  aria-label={t('clear') || 'Clear'}
                  onClick={() => {
                    setInput('')
                    lastSent.current = ''
                    lastExternal.current = ''
                    onSearchChange('')
                  }}
                >
                  <i className="bi bi-x-lg" />
                </button>
              )}
            </InputGroup>
          ) : <span />}
          <div className="d-flex gap-2 flex-wrap">{toolbar}</div>
        </div>
      )}

      <div className="table-responsive">
        <Table hover size="sm" className="align-middle bg-white mb-2">
          <thead>
            <tr>
              {columns.map((col) => (
                <th key={col.key} style={{ minWidth: col.minWidth }}>{col.label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={columns.length} className="text-center py-4 text-muted">
                  <span className="spinner-border spinner-border-sm me-2" />{t('loading')}
                </td>
              </tr>
            ) : !data || data.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className="text-center py-5 text-muted empty-state">
                  <i className="bi bi-inbox" />
                  {emptyText || t('noData')}
                </td>
              </tr>
            ) : (
              data.map((row, idx) => (
                <tr key={row._id || idx}>
                  {columns.map((col) => (
                    <td key={col.key}>{col.render ? col.render(row) : row[col.key]}</td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </Table>
      </div>

      {pages > 1 && (
        <div className="d-flex justify-content-between align-items-center flex-wrap gap-2">
          <small className="text-muted">
            {t('page')} {page} {t('of')} {pages} &middot; {total?.toLocaleString()} {t('records')}
          </small>
          <Pagination size="sm" className="mb-0">
            <Pagination.First disabled={page <= 1} onClick={() => onPageChange(1)} />
            <Pagination.Prev disabled={page <= 1} onClick={() => onPageChange(page - 1)} />
            {Array.from({ length: Math.min(5, pages) }, (_, i) => {
              let p
              if (pages <= 5) p = i + 1
              else if (page <= 3) p = i + 1
              else if (page >= pages - 2) p = pages - 4 + i
              else p = page - 2 + i
              return <Pagination.Item key={p} active={p === page} onClick={() => onPageChange(p)}>{p}</Pagination.Item>
            })}
            <Pagination.Next disabled={page >= pages} onClick={() => onPageChange(page + 1)} />
            <Pagination.Last disabled={page >= pages} onClick={() => onPageChange(pages)} />
          </Pagination>
        </div>
      )}
    </div>
  )
}
