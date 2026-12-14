import { useEffect, useState } from 'react'

/**
 * Return a value that only updates after the input has been stable for `delay`
 * milliseconds. Useful for list filters that hit the backend on every change.
 */
export default function useDebouncedValue(value, delay = 300) {
  const [debounced, setDebounced] = useState(value)

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay)
    return () => clearTimeout(timer)
  }, [value, delay])

  return debounced
}
