import { useCallback, useId, useMemo, useState } from 'react'
import type { MarketWatchMetric } from '../../market-data/market-watch/market-watch-metric'

export const marketWatchCollapsedKey = 'fyodor.market-watch.collapsed.v1'
const metricKey = 'fyodor.market-watch.metric.v1'

function readCollapsed() {
  try { return localStorage.getItem(marketWatchCollapsedKey) === 'true' } catch { return false }
}

export function useMarketWatchDock() {
  const [collapsed, setCollapsed] = useState(readCollapsed)
  const [metric, setMetric] = useState<MarketWatchMetric>(() => {
    try { return localStorage.getItem(metricKey) === 'spread' ? 'spread' : 'daily' } catch { return 'daily' }
  })
  const selectMetric = useCallback((value: MarketWatchMetric) => {
    setMetric(value)
    try { localStorage.setItem(metricKey, value) } catch { /* Retain the session preference. */ }
  }, [])
  const [searchRequest, setSearchRequest] = useState<{ query: string; revision: number } | null>(null)
  const contentId = useId()
  const toggle = useCallback(() => {
    const next = !collapsed
    setCollapsed(next)
    try { localStorage.setItem(marketWatchCollapsedKey, String(next)) } catch { /* Retain the session preference. */ }
  }, [collapsed])
  const open = useCallback(() => {
    setCollapsed(false)
    try { localStorage.setItem(marketWatchCollapsedKey, 'false') } catch { /* Retain the session preference. */ }
  }, [])
  const search = useCallback((query: string) => {
    open()
    setSearchRequest(previous => ({ query, revision: (previous?.revision ?? 0) + 1 }))
  }, [open])
  return useMemo(() => ({ collapsed, contentId, toggle, open, search, searchRequest, metric, selectMetric }),
    [collapsed, contentId, toggle, open, search, searchRequest, metric, selectMetric])
}

export type MarketWatchDock = ReturnType<typeof useMarketWatchDock>
