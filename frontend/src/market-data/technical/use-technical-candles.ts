import { useEffect, useState } from 'react'
import { brokerClockProfile, utcToChartClock } from '../../appearance/time-display/chart-clock'
import { bridgeRequest } from '../../system-connectivity/bridge-status/bridge-client'
import { useBridgeConnection } from '../../system-connectivity/bridge-status/bridge-status-context'
import { timeframeToSeconds } from '../chart-drawings/position-drawing-geometry'
import type { ChartTimeframe } from '../contracts/ChartTimeframe'
import type { OhlcBar } from '../contracts/OhlcBar'
import { mergeOlderBars, replaceRecentBars } from '../mt5-feed/market-snapshots'

type CandlePage = {
  symbol: string; timeframe: ChartTimeframe; bars: OhlcBar[]; has_older: boolean
  observed_at: number; source_generation: number
}
type CandleRows = Record<string, { bars: OhlcBar[]; closedCount: number } | null>

const noRows: CandleRows = {}
const pageSize = 5000

export function useTechnicalCandles(symbols: string, timeframes: readonly ChartTimeframe[], historyCount: number) {
  const { connected, generation, brokerId, brokerOffsetSeconds } = useBridgeConnection()
  const scope = JSON.stringify([connected, generation, brokerId, brokerOffsetSeconds, symbols, timeframes, historyCount])
  const [result, setResult] = useState({ scope: '', rows: noRows })

  useEffect(() => {
    if (!connected || !symbols || !timeframes.length || !historyCount) return
    const controller = new AbortController()
    const { signal } = controller
    const clock = { brokerId: brokerClockProfile(brokerId) ? brokerId : null, brokerOffsetSeconds }
    const targets = symbols.split(' ').flatMap(symbol => timeframes.map(timeframe => ({ symbol, timeframe })))
    const cache = new Map<string, OhlcBar[]>()
    let timer: number | undefined

    async function poll() {
      // One background read at a time leaves room for the chart, orders and alerts.
      for (const { symbol, timeframe } of targets) {
        if (signal.aborted) return
        const key = `${symbol}:${timeframe}`
        const query = `/technical/candles?symbol=${encodeURIComponent(symbol)}&timeframe=${timeframe}`
        async function request(count: number, before?: number) {
          const page = await bridgeRequest<CandlePage>(
            `${query}&count=${count}${before === undefined ? '' : `&before=${before}`}`, signal)
          signal.throwIfAborted()
          if (page.symbol !== symbol || page.timeframe !== timeframe || page.source_generation !== generation || !page.bars.length) {
            throw new Error('Technical candle history is unavailable')
          }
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
              const merged = mergeOlderBars(bars, older.bars)
              if (merged[0].time >= bars[0].time) break
              bars = merged
              hasOlder = older.has_older
            }
          }
          if (bars.length > historyCount + 200) bars = bars.slice(-historyCount)
          cache.set(key, bars)
          const chartNow = utcToChartClock(latest.observed_at, clock)
          const lastBarEnd = bars[bars.length - 1].time + timeframeToSeconds(timeframe)
          const closedCount = chartNow !== null && chartNow / 1000 >= lastBarEnd ? bars.length : bars.length - 1
          const row = { bars, closedCount }
          setResult(current => {
            const rows = current.scope === scope ? current.rows : noRows
            const old = rows[key]
            return old?.bars === bars && old.closedCount === closedCount ? current :
              { scope, rows: { ...rows, [key]: row } }
          })
        } catch {
          if (signal.aborted) return
          setResult(current => {
            const rows = current.scope === scope ? current.rows : noRows
            return rows[key] === null ? current : { scope, rows: { ...rows, [key]: null } }
          })
        }
      }
      timer = window.setTimeout(poll, 4_000)
    }

    void poll()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [brokerId, brokerOffsetSeconds, connected, generation, historyCount, scope, symbols, timeframes])

  return { connected, rows: result.scope === scope ? result.rows : noRows }
}
