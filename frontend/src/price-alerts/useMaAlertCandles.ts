import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChartTimeframe } from '../market-data/contracts/ChartTimeframe'
import type { OhlcBar } from '../market-data/contracts/OhlcBar'
import type { SymbolQuote } from '../market-data/contracts/SymbolQuote'
import { mergeOlderBars, replaceRecentBars } from '../market-data/mt5-feed/market-snapshots'
import { bridgeRequest } from '../system-connectivity/bridge-status/bridge-client'
import { maAlertCandleCount, maAlertCandleCovers, maAlertTarget, type MaAlertTarget } from './ma-alert'
import { priceAlertQuote, type PriceAlert } from './price-alert-store'
import { maxTrendQuoteGapMs, trendAlertSample, type TrendSample } from './trend-alert'

type CandlePage = { symbol: string; timeframe: ChartTimeframe; bars: OhlcBar[]; source_generation: number; has_older: boolean }
type CandleWatch = { symbol: string; timeframe: ChartTimeframe; count: number; length: number }
type CandleWindow = { bars: OhlcBar[]; count: number }
const emptyCandles = new Map<string, CandleWindow>()
const candleKey = (symbol: string, timeframe: ChartTimeframe) => `${symbol}:${timeframe}`
const candlePageSize = 5000

async function readMaCandles(watch: CandleWatch, previous: CandleWindow | undefined, generation: number,
  terminalId: string | null | undefined, signal: AbortSignal) {
  const query = `/technical/candles?symbol=${encodeURIComponent(watch.symbol)}&timeframe=${watch.timeframe}`
  async function request(count: number, before?: number) {
    const page = await bridgeRequest<CandlePage>(`${query}&count=${count}${before === undefined ? '' : `&before=${before}`}`,
      signal, 'GET', { terminalId })
    signal.throwIfAborted()
    if (page.symbol !== watch.symbol || page.timeframe !== watch.timeframe || page.source_generation !== generation || !page.bars.length) {
      throw new Error('MA alert candles are unavailable')
    }
    return page
  }
  if (previous && previous.count >= watch.count && previous.bars.length >= watch.length) {
    const tail = await request(3)
    const last = previous.bars.at(-1)!
    if (tail.bars.some(bar => bar.time === last.time)) {
      const bars = replaceRecentBars(previous.bars, tail.bars)
      return bars.length > watch.count + 200 ? bars.slice(-watch.count) : bars
    }
  }
  let page = await request(Math.min(candlePageSize, watch.count)), bars = page.bars
  // EMA needs enough history before the period to warm up even when it spans multiple pages.
  while (page.has_older && bars.length < watch.count) {
    page = await request(Math.min(candlePageSize, Math.max(2, watch.count - bars.length)), bars[0].time)
    const merged = mergeOlderBars(bars, page.bars)
    if (merged[0].time >= bars[0].time) break
    bars = merged
  }
  return bars
}

export function useMaAlertCandles(alerts: PriceAlert[], quotes: SymbolQuote[], brokerId: string | null, live: boolean,
  generation: number, terminalId?: string | null) {
  const scope = useMemo(() => ({ brokerId, live, generation, terminalId }), [brokerId, live, generation, terminalId])
  const watches = useMemo(() => {
    const needed = new Map<string, CandleWatch>()
    if (!live || !brokerId) return needed
    for (const { ma, status, symbol, brokerId: alertBroker } of alerts) {
      if (!ma || status !== 'armed' || alertBroker !== brokerId) continue
      const key = candleKey(symbol, ma.timeframe), existing = needed.get(key)
      needed.set(key, { symbol, timeframe: ma.timeframe, count: Math.max(existing?.count ?? 0, maAlertCandleCount(ma)),
        length: Math.max(existing?.length ?? 0, ma.length) })
    }
    return needed
  }, [alerts, brokerId, live])
  const [quoteClock, setQuoteClock] = useState(0)
  const { samples, expiresAt } = useMemo(() => {
    const next = new Map<string, TrendSample>()
    let expiresAt = Infinity
    if (watches.size) {
      const symbols = new Set([...watches.values()].map(watch => watch.symbol))
      for (const quote of quotes) {
        if (!symbols.has(quote.symbol)) continue
        // Market Watch has already validated the incoming tick timestamp.
        const now = Math.max(quoteClock, quote.tickAt ?? 0)
        const sample = trendAlertSample(quote, priceAlertQuote(quote, now), now)
        if (!sample) continue
        next.set(quote.symbol, sample)
        expiresAt = Math.min(expiresAt, sample.at + maxTrendQuoteGapMs, quote.indexExpiresAt ?? Infinity)
      }
    }
    return { samples: next, expiresAt }
  }, [watches, quotes, quoteClock])
  useEffect(() => {
    if (!Number.isFinite(expiresAt)) return
    const timer = window.setTimeout(() => setQuoteClock(Date.now()), Math.max(1, expiresAt + 1 - Date.now()))
    return () => window.clearTimeout(timer)
  }, [expiresAt])

  const inputs = useRef({ watches, samples })
  useLayoutEffect(() => { inputs.current = { watches, samples } }, [watches, samples])
  const [result, setResult] = useState<{ scope: typeof scope; candles: Map<string, CandleWindow> }>()
  const hasWatches = watches.size > 0
  useEffect(() => {
    if (!hasWatches) return
    const controller = new AbortController(), { signal } = controller
    const candles = new Map<string, CandleWindow>()
    const retryAfter = new Map<string, number>()
    let timer: number | undefined
    async function poll() {
      const next = inputs.current
      for (const key of candles.keys()) {
        if (!next.watches.has(key)) { candles.delete(key); retryAfter.delete(key) }
      }
      for (const [key, watch] of next.watches) {
        if (signal.aborted) return
        if (!inputs.current.watches.has(key)) continue
        const sample = inputs.current.samples.get(watch.symbol), now = Date.now()
        if (!sample || sample.at < now - maxTrendQuoteGapMs || now < (retryAfter.get(key) ?? 0)) continue
        const previous = candles.get(key), last = previous?.bars.at(-1)
        if (last && previous && previous.count >= watch.count && previous.bars.length >= watch.length
          && (sample.chartTime < last.time || maAlertCandleCovers(sample.chartTime, watch.timeframe, last))) continue

        try {
          const bars = await readMaCandles(watch, previous, scope.generation, scope.terminalId, signal)
          if (signal.aborted) return
          if (bars !== previous?.bars && (!last || bars.at(-1)!.time >= last.time)) {
            candles.set(key, { bars, count: watch.count })
            setResult({ scope, candles: new Map(candles) })
          }
          retryAfter.set(key, Date.now() + (bars.length < watch.length ? 5_000 : 1_000))
        } catch {
          retryAfter.set(key, Date.now() + 1_000)
        }
      }
      if (!signal.aborted) timer = window.setTimeout(() => void poll(), 1_000)
    }
    void poll()
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [scope, hasWatches])

  const candles = result?.scope === scope ? result.candles : emptyCandles
  const targets = useMemo(() => {
    const next = new Map<string, MaAlertTarget>()
    for (const { id, ma, symbol, status, brokerId: alertBroker } of alerts) {
      if (!ma || !live || alertBroker !== brokerId || status !== 'armed') continue
      const window = candles.get(candleKey(symbol, ma.timeframe))
      const target = window && maAlertTarget(window.bars, ma)
      if (target) next.set(id, target)
    }
    return next
  }, [alerts, brokerId, candles, live])
  return { samples, targets }
}
