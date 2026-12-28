import { useEffect, useMemo, useState } from 'react'
import { brokerClockProfile, utcToChartClock } from '../../appearance/time-display/chart-clock'
import { BridgeRequestError, bridgeRequest } from '../../system-connectivity/bridge-status/bridge-client'
import { useBridgeConnection } from '../../system-connectivity/bridge-status/bridge-status-context'
import { timeframeToSeconds } from '../chart-drawings/position-drawing-geometry'
import type { ChartTimeframe } from '../contracts/ChartTimeframe'
import type { OhlcBar } from '../contracts/OhlcBar'
import { mergeOlderBars, replaceRecentBars } from '../mt5-feed/market-snapshots'

type CandlePage = {
  symbol: string; timeframe: ChartTimeframe; bars: OhlcBar[]; has_older: boolean
  observed_at: number; source_generation: number
}
type TechnicalCandles = { bars: OhlcBar[]; closedCount: number }
type CandleRows = Record<string, TechnicalCandles | null>

const noRows: CandleRows = {}
const pageSize = 5000
const missingHistoryRetryMs = 60_000
class NoTechnicalHistory extends Error {}

export function useTechnicalCandles(symbols: string, timeframes: readonly ChartTimeframe[], historyCount: number) {
  const { connected, generation, brokerId, brokerOffsetSeconds, terminalId } = useBridgeConnection()
  const clock = useMemo(() => ({ brokerId: brokerClockProfile(brokerId) ? brokerId : null, brokerOffsetSeconds }), [brokerId, brokerOffsetSeconds])
  const scope = useMemo(() => ({ connected, terminalId, generation, clock, symbols, timeframes, historyCount }),
    [connected, terminalId, generation, clock, symbols, timeframes, historyCount])
  const [result, setResult] = useState({ scope, rows: noRows })

  useEffect(() => {
    if (!connected || !symbols || !timeframes.length || !historyCount) return
    const controller = new AbortController()
    const { signal } = controller
    const targets = symbols.split(' ').flatMap(symbol => timeframes.map(timeframe => ({ symbol, timeframe })))
    const cache = new Map<string, OhlcBar[]>()
    const retryAfter = new Map<string, number>()
    let published = noRows
    let timer: number | undefined

    async function poll() {
      const next: CandleRows = {}
      // One background read at a time leaves room for the chart, orders and alerts.
      for (const { symbol, timeframe } of targets) {
        if (signal.aborted) return
        const key = `${symbol}:${timeframe}`
        if (Date.now() < (retryAfter.get(key) ?? 0)) {
          next[key] = null
          continue
        }
        const query = `/technical/candles?symbol=${encodeURIComponent(symbol)}&timeframe=${timeframe}`
        async function request(count: number, before?: number) {
          const page = await bridgeRequest<CandlePage>(
            `${query}&count=${count}${before === undefined ? '' : `&before=${before}`}`, signal, 'GET', { terminalId })
          signal.throwIfAborted()
          if (page.symbol !== symbol || page.timeframe !== timeframe || page.source_generation !== generation) {
            throw new Error('Technical candle history is unavailable')
          }
          if (before === undefined && !page.bars.length) throw new NoTechnicalHistory()
          return page
        }

        try {
          const previous = cache.get(key)
          const initialCount = Math.min(historyCount, pageSize)
          let latest = await request(previous ? 3 : initialCount)
          let bars: OhlcBar[]
          if (previous && latest.bars[0].time <= previous[previous.length - 1].time) {
            bars = replaceRecentBars(previous, latest.bars)
          } else {
            // Reload the recent window if polling missed more than the tail.
            if (previous) latest = await request(initialCount)
            bars = latest.bars
            let hasOlder = latest.has_older
            while (hasOlder && bars.length < historyCount) {
              const older = await request(Math.min(pageSize, Math.max(2, historyCount - bars.length)), bars[0].time)
              if (!older.bars.length) break
              const merged = mergeOlderBars(bars, older.bars)
              if (merged[0].time >= bars[0].time) break
              bars = merged
              hasOlder = older.has_older
            }
          }
          if (bars.length > historyCount + 200) bars = bars.slice(-historyCount)
          cache.set(key, bars)
          retryAfter.delete(key)
          const chartNow = utcToChartClock(latest.observed_at, clock)
          const lastBarEnd = bars[bars.length - 1].time + timeframeToSeconds(timeframe)
          const closedCount = chartNow !== null && chartNow / 1000 >= lastBarEnd ? bars.length : bars.length - 1
          const old = published[key]
          next[key] = old?.bars === bars && old.closedCount === closedCount ? old : { bars, closedCount }
        } catch (error) {
          if (signal.aborted) return
          if (error instanceof NoTechnicalHistory || (error instanceof BridgeRequestError && error.status === 404)) {
            retryAfter.set(key, Date.now() + missingHistoryRetryMs)
          }
          next[key] = null
        }
      }
      if (signal.aborted) return
      if (Object.keys(next).some(key => next[key] !== published[key])) {
        published = next
        setResult({ scope, rows: next })
      }
      timer = window.setTimeout(poll, 4_000)
    }

    void poll()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [clock, connected, generation, historyCount, scope, symbols, terminalId, timeframes])

  return { connected, scope, clock, rows: result.scope === scope ? result.rows : noRows }
}
