import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import api from '../api/client'

/**
 * Lightweight multi-user synchronization.
 *
 * Instead of adding a WebSocket server (and extra deployment/infrastructure),
 * authenticated users periodically check a cheap data-version endpoint. When
 * the version changes, a refresh event is broadcast to the current browser tab
 * so open lists/reports reload their API data. Requests are skipped while the
 * tab is hidden to avoid unnecessary database load.
 */
const DataSyncContext = createContext(null)

const VERSION_ENDPOINT = '/dashboard/data-version'
const POLL_MS = Math.max(10, Number(import.meta.env.VITE_DATA_SYNC_SECONDS) || 20) * 1000

export function DataSyncProvider({ children }) {
  const [version, setVersion] = useState(null)
  const [lastSyncedAt, setLastSyncedAt] = useState(null)
  const listeners = useRef(new Set())

  const subscribe = useCallback((listener) => {
    listeners.current.add(listener)
    return () => listeners.current.delete(listener)
  }, [])

  const notify = useCallback(() => {
    listeners.current.forEach((listener) => {
      try { listener() } catch { /* keep other listeners working */ }
    })
  }, [])

  const refreshNow = useCallback(async () => {
    try {
      const { data } = await api.get(VERSION_ENDPOINT)
      const next = data?.data?.version ?? null
      if (next !== null && version !== null && next !== version) notify()
      if (next !== null) setVersion(next)
      setLastSyncedAt(new Date())
    } catch {
      // Offline/temporary failure: keep the last known version.
    }
  }, [version, notify])

  useEffect(() => {
    const token = localStorage.getItem('bcml_token')
    if (!token) return undefined
    refreshNow()
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') refreshNow()
    }, POLL_MS)
    const onVisible = () => { if (document.visibilityState === 'visible') refreshNow() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refreshNow])

  const value = useMemo(
    () => ({ version, lastSyncedAt, subscribe, refreshNow }),
    [version, lastSyncedAt, subscribe, refreshNow]
  )

  return <DataSyncContext.Provider value={value}>{children}</DataSyncContext.Provider>
}

export function useDataSync(listener, deps = []) {
  const ctx = useContext(DataSyncContext)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => ctx?.subscribe(listener), [ctx?.subscribe, ...deps])
  return ctx
}

export default DataSyncContext
