import { useEffect, useState } from 'react'
import type { OhlcBar } from '../../contracts/OhlcBar'
import { replaceRecentBars } from '../../mt5-feed/market-snapshots'
import { bridgeRequest } from '../../../system-connectivity/bridge-status/bridge-client'

export const reactionHistoryStep = 3600
const day = 86_400
const week = 7 * day
type History = { bars: { time: number; open: number; high: number; low: number; close: number; close_only?: boolean }[]; has_older: boolean }

export function useReactionHistory(symbol: string, generation: number | undefined, offset: number,
  cutoff: number | null, days: number, terminalId?: string | null) {
  const [observed, setObserved] = useState(Date.now)
  const live = cutoff === null
  const period = Math.floor((cutoff ?? observed / 1000 + offset) / week) * week
  const scope = JSON.stringify([terminalId, symbol, generation, period, days, offset])
  const [loaded, setLoaded] = useState<{ scope: string; bars: OhlcBar[] }>()

  useEffect(() => {
    if (generation === undefined || !symbol) return
    const request = new AbortController()
    let bars: OhlcBar[] | undefined
    let through = 0
    let timer: number | undefined

    async function page(before: number, count: number) {
      const query = new URLSearchParams({ symbol, generation: String(generation), before: String(before), count: String(count) })
      const result = await bridgeRequest<History>(`/reaction-history?${query}`, request.signal, 'GET', { terminalId })
      return { hasOlder: result.has_older, bars: result.bars.filter(row => row.time < before)
        .map(row => ({ ...row, time: row.time as OhlcBar['time'], closeOnly: row.close_only })) }
    }
    async function read() {
      try {
        const now = Date.now()
        const brokerTime = now / 1000 + offset
        if (live && Math.floor(brokerTime / week) * week !== period) {
          setObserved(now)
          return
        }
        const end = Math.min(period + week, Math.floor(brokerTime / reactionHistoryStep) * reactionHistoryStep)
        if (end === through) return
        if (bars) {
          const tail = await page(end, Math.min(5000, Math.max(2, Math.ceil((end - through) / reactionHistoryStep) + 1)))
          bars = replaceRecentBars(bars, tail.bars)
        } else {
          const start = period - days * day
          const pages: OhlcBar[][] = []
          let before = end
          while (before > start && !request.signal.aborted) {
            const result = await page(before, 5000)
            if (!result.bars.length) break
            pages.push(result.bars.filter(bar => bar.time >= start))
            before = result.bars[0].time
            if (!result.hasOlder) break
          }
          bars = pages.reverse().flat()
        }
        if (request.signal.aborted) return
        through = end
        setLoaded({ scope, bars })
      } catch {
        // A later poll can recover the same history window after a bridge outage.
      } finally {
        if (!request.signal.aborted && (live || through < period + week)) timer = window.setTimeout(read, 15_000)
      }
    }
    void read()
    return () => { request.abort(); window.clearTimeout(timer) }
  }, [symbol, generation, offset, period, days, scope, live, terminalId])

  return generation !== undefined && loaded?.scope === scope ? loaded.bars : undefined
}
