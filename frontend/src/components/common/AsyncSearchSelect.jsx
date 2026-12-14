import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Form, InputGroup } from 'react-bootstrap'

/** Highlight the first case-insensitive occurrence of the typed query. */
export function highlightMatch(text, query) {
  const source = String(text ?? '')
  const term = String(query ?? '').trim()
  if (!term) return source
  const index = source.toLowerCase().indexOf(term.toLowerCase())
  if (index < 0) return source
  return (
    <>
      {source.slice(0, index)}
      <mark className="async-search-mark">{source.slice(index, index + term.length)}</mark>
      {source.slice(index + term.length)}
    </>
  )
}

/**
 * Shared live-search autocomplete.
 *
 * - Debounced backend queries with AbortController + sequence guard so stale
 *   responses can never overwrite newer ones.
 * - Portal-rendered panel positioned above containers/modals, scrollable and
 *   with a high z-index.
 * - Full keyboard support (ArrowUp/ArrowDown/Enter/Escape), highlight matches,
 *   loading / empty / error / selected states, and outside-click dismissal.
 * - When `value` is set the field collapses into a selected chip with
 *   change/clear actions; typing is resumed through the change action.
 */
export default function AsyncSearchSelect({
  fetchOptions,
  value = null,
  onSelect,
  onClear,
  getOptionId = (option) => option?._id,
  getOptionLabel = (option) => option?.name || '',
  renderOption,
  renderSelected,
  placeholder = 'Search...',
  icon = 'bi-search',
  minChars = 1,
  debounceMs = 280,
  limit = 12,
  disabled = false,
  size,
  autoFocus = false,
  className = '',
  inputRef,
  noResultsText = 'No matches found',
  initialHint = 'Type to search',
  errorText = 'Search failed. Please try again.',
  changeLabel = 'Change',
  clearLabel = 'Clear selection',
  ariaLabel,
}) {
  const [editing, setEditing] = useState(!value)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [results, setResults] = useState([])
  const [error, setError] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const [panelStyle, setPanelStyle] = useState({})

  const wrapperRef = useRef(null)
  const inputElRef = useRef(null)
  const panelRef = useRef(null)
  const fetchRef = useRef(fetchOptions)
  const sequence = useRef(0)
  const listId = useId()

  useEffect(() => {
    fetchRef.current = fetchOptions
  }, [fetchOptions])

  const selectedId = value ? String(getOptionId(value) ?? '') : ''

  // Collapse into the selected chip whenever a value is chosen externally,
  // and reopen the input when the selection is cleared.
  useEffect(() => {
    if (selectedId) {
      setEditing(false)
      setOpen(false)
      setQuery('')
    } else {
      setEditing(true)
    }
  }, [selectedId])

  const assignInputRef = useCallback((node) => {
    inputElRef.current = node
    if (typeof inputRef === 'function') inputRef(node)
    else if (inputRef && typeof inputRef === 'object') inputRef.current = node
  }, [inputRef])

  useEffect(() => {
    if (!editing) return undefined
    const timer = setTimeout(() => inputElRef.current?.focus(), 0)
    return () => clearTimeout(timer)
  }, [editing])

  const closePanel = useCallback(() => {
    setOpen(false)
  }, [])

  const revertEditing = useCallback(() => {
    setOpen(false)
    if (selectedId) setEditing(false)
  }, [selectedId])

  // Debounced search with cancellation + stale-response protection.
  useEffect(() => {
    const term = query.trim()
    if (term.length < minChars) {
      sequence.current += 1
      setResults([])
      setLoading(false)
      setError('')
      setOpen(false)
      return undefined
    }

    const controller = new AbortController()
    const requestId = sequence.current + 1
    sequence.current = requestId
    setLoading(true)
    setError('')

    const timer = setTimeout(async () => {
      try {
        const options = await fetchRef.current(term, { signal: controller.signal })
        if (sequence.current !== requestId) return
        const list = Array.isArray(options) ? options.slice(0, limit) : []
        setResults(list)
        setActiveIndex(0)
        setOpen(true)
      } catch (err) {
        if (err?.name === 'CanceledError' || err?.name === 'AbortError' || err?.code === 'ERR_CANCELED') return
        if (sequence.current !== requestId) return
        setResults([])
        setError(errorText)
        setOpen(true)
      } finally {
        if (sequence.current === requestId) setLoading(false)
      }
    }, debounceMs)

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query, minChars, debounceMs, limit, errorText])

  // Position the portal panel next to the field, flipping above when needed.
  const positionPanel = useCallback(() => {
    const anchor = wrapperRef.current
    if (!anchor) return
    const rect = anchor.getBoundingClientRect()
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth
    const width = Math.min(Math.max(rect.width, 280), viewportWidth - 16)
    const left = Math.min(Math.max(8, rect.left), Math.max(8, viewportWidth - width - 8))
    const spaceBelow = viewportHeight - rect.bottom
    const spaceAbove = rect.top
    const openUp = spaceBelow < 240 && spaceAbove > spaceBelow
    const available = openUp ? spaceAbove - 12 : spaceBelow - 12
    const next = {
      width,
      left,
      maxHeight: Math.max(140, Math.min(340, available))
    }
    if (openUp) next.bottom = Math.max(8, viewportHeight - rect.top + 6)
    else next.top = rect.bottom + 6
    setPanelStyle(next)
  }, [])

  useLayoutEffect(() => {
    if (open) positionPanel()
  }, [open, results, loading, error, positionPanel])

  useEffect(() => {
    if (!open) return undefined
    const handler = () => positionPanel()
    window.addEventListener('resize', handler)
    window.addEventListener('scroll', handler, true)
    return () => {
      window.removeEventListener('resize', handler)
      window.removeEventListener('scroll', handler, true)
    }
  }, [open, positionPanel])

  // Dismiss on outside click.
  useEffect(() => {
    if (!open) return undefined
    const handler = (event) => {
      if (wrapperRef.current?.contains(event.target)) return
      if (panelRef.current?.contains(event.target)) return
      revertEditing()
    }
    document.addEventListener('mousedown', handler, true)
    return () => document.removeEventListener('mousedown', handler, true)
  }, [open, revertEditing])

  const selectOption = (option) => {
    if (!option) return
    setQuery('')
    setResults([])
    setOpen(false)
    setEditing(false)
    onSelect?.(option)
  }

  const handleClear = () => {
    setQuery('')
    setResults([])
    setOpen(false)
    setEditing(true)
    onClear?.()
    setTimeout(() => inputElRef.current?.focus(), 0)
  }

  const handleChange = () => {
    setQuery('')
    setResults([])
    setError('')
    setEditing(true)
  }

  const handleKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      if (!open) return
      event.preventDefault()
      setActiveIndex((index) => (results.length ? (index + 1) % results.length : 0))
      return
    }
    if (event.key === 'ArrowUp') {
      if (!open) return
      event.preventDefault()
      setActiveIndex((index) => (results.length ? (index - 1 + results.length) % results.length : 0))
      return
    }
    if (event.key === 'Enter') {
      if (open && results.length) {
        event.preventDefault()
        selectOption(results[activeIndex])
      } else if (open || loading) {
        // Never submit the surrounding form while a search is in flight.
        event.preventDefault()
      }
      return
    }
    if (event.key === 'Escape') {
      if (open) {
        event.preventDefault()
        event.stopPropagation()
        revertEditing()
      }
      return
    }
    if (event.key === 'Tab') {
      closePanel()
    }
  }

  const renderDefaultOption = (option, term) => (
    <div className="d-flex justify-content-between align-items-center gap-2 w-100 min-w-0">
      <span className="async-search-title text-truncate">{highlightMatch(getOptionLabel(option), term)}</span>
      {option?._id && <i className="bi bi-arrow-return-left text-muted small" />}
    </div>
  )

  const activeOptionId = open && results.length
    ? `${listId}-option-${activeIndex}`
    : undefined

  return (
    <div ref={wrapperRef} className={`async-search ${className}`.trim()}>
      {value && !editing ? (
        <div className="async-search-selected">
          <div className="async-search-selected-body min-w-0 flex-grow-1">
            {renderSelected ? renderSelected(value) : (
              <div className="min-w-0">
                <div className="async-search-title text-truncate">{getOptionLabel(value)}</div>
              </div>
            )}
          </div>
          <div className="d-flex align-items-center gap-1 flex-shrink-0">
            <button type="button" className="async-search-chip-action" onClick={handleChange} title={changeLabel}>
              <i className="bi bi-pencil-square me-1" />{changeLabel}
            </button>
            <button type="button" className="async-search-chip-clear" onClick={handleClear} title={clearLabel} aria-label={clearLabel}>
              <i className="bi bi-x-lg" />
            </button>
          </div>
        </div>
      ) : (
        <InputGroup size={size} className="async-search-input">
          <InputGroup.Text className="async-search-icon"><i className={`bi ${icon}`} /></InputGroup.Text>
          <Form.Control
            ref={assignInputRef}
            value={query}
            disabled={disabled}
            placeholder={placeholder}
            autoFocus={autoFocus}
            autoComplete="off"
            role="combobox"
            aria-label={ariaLabel || placeholder}
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={listId}
            aria-activedescendant={activeOptionId}
            onChange={(event) => setQuery(event.target.value)}
            onFocus={() => {
              if (query.trim().length >= minChars && !open) setOpen(true)
            }}
            onKeyDown={handleKeyDown}
          />
          {loading ? (
            <InputGroup.Text className="async-search-status" aria-label="Searching">
              <span className="spinner-border spinner-border-sm" />
            </InputGroup.Text>
          ) : query ? (
            <button
              type="button"
              className="async-search-clear-input"
              onClick={() => {
                setQuery('')
                setResults([])
                setOpen(false)
                inputElRef.current?.focus()
              }}
              title="Clear search"
              aria-label="Clear search"
            >
              <i className="bi bi-x-lg" />
            </button>
          ) : (
            <InputGroup.Text className="async-search-status async-search-hint" aria-hidden="true">
              <i className="bi bi-command" />
            </InputGroup.Text>
          )}
        </InputGroup>
      )}

      {open && createPortal(
        <div
          ref={panelRef}
          id={listId}
          role="listbox"
          aria-label={ariaLabel || placeholder}
          className="async-search-panel"
          style={panelStyle}
        >
          {loading ? (
            <div className="async-search-empty">
              <span className="spinner-border spinner-border-sm me-2" />Searching...
            </div>
          ) : error ? (
            <div className="async-search-empty async-search-error">
              <i className="bi bi-exclamation-triangle me-1" />{error}
            </div>
          ) : results.length === 0 ? (
            <div className="async-search-empty">
              <i className="bi bi-search me-1" />{noResultsText}
              <div className="async-search-empty-hint">Check the spelling or try a different term.</div>
            </div>
          ) : (
            results.map((option, index) => (
              <div
                key={String(getOptionId(option) ?? index)}
                id={`${listId}-option-${index}`}
                role="option"
                aria-selected={index === activeIndex}
                className={`async-search-option ${index === activeIndex ? 'is-active' : ''}`}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => selectOption(option)}
              >
                {renderOption ? renderOption(option, query.trim(), index === activeIndex) : renderDefaultOption(option, query.trim())}
              </div>
            ))
          )}
        </div>,
        document.body
      )}

      {!value && !query && initialHint && open && (
        <div className="async-search-inline-hint">{initialHint}</div>
      )}
    </div>
  )
}
