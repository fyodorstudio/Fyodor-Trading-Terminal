import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { UTCTimestamp } from 'lightweight-charts'
import { brokerClockProfile, chartClockToUtc, utcToChartClock, type ChartClockScope } from '../../appearance/time-display/chart-clock'
import { BridgeRequestError, bridgeRequest } from '../../system-connectivity/bridge-status/bridge-client'
import { useActivityActions } from '../../system-observability/activity-log/use-activity-log'
import { mergeOlderBars, replaceRecentBars } from './market-snapshots'
import type { ChartSlot, ChartTab, ChartTabsState } from '../candlestick-chart/chart-tabs'
import { defaultCandleHistory, type CandleHistoryPreference } from '../chart-settings/candle-history-preference'
import type { ChartTimeframe } from '../contracts/ChartTimeframe'
import type { OhlcBar } from '../contracts/OhlcBar'
import type { SymbolQuote } from '../contracts/SymbolQuote'
import { useDailyMarketQuotes } from './use-daily-market-quotes'
import { maxTrendQuoteGapMs } from '../../price-alerts/trend-alert'

type MarketWatchResponse = {
  symbols: Array<{
    symbol: string
    description: string
    folder?: string
    synthetic?: boolean
    index_level?: number
    oldest_tick?: number
    newest_tick?: number
    tick_time_ms?: number | null
    bid: number
    ask: number
    point?: number | null
    daily_range_price?: number | null
    daily_change: number | null
    precision: number
  }>
  observed_at: number
  duration_ms: number
  source_generation?: number
}

type OhlcResponse = {
  symbol: string
  timeframe: ChartTimeframe
  bars: Array<{
    time: number
    open: number
    high: number
    low: number
    close: number
    tick_volume?: number
    close_only?: boolean
  }>
  start_pos: number
  next_start_pos: number
  has_older: boolean
  next_before?: number | null
  observed_at: number
  duration_ms: number
  source_generation: number
}

function liveIndexQuote(symbol: MarketWatchResponse['symbols'][number], brokerId: string | null, now: number) {
  if (!symbol.synthetic || !brokerId || symbol.oldest_tick == null || symbol.newest_tick == null) return undefined
  const clock = { brokerId, brokerOffsetSeconds: 0 }
  const oldest = chartClockToUtc(symbol.oldest_tick * 1000, clock)
  const newest = chartClockToUtc(symbol.newest_tick * 1000, clock)
  return oldest != null && newest != null && newest >= oldest && oldest >= now - 60_000 && newest <= now + 5_000
    ? { indexLevel: symbol.index_level, indexExpiresAt: oldest + 60_000,
      ...(oldest >= now - maxTrendQuoteGapMs ? { tickChartTime: symbol.newest_tick, tickAt: newest } : {}) } : undefined
}

type ChartHistoryState = {
  key: string | null
  loading: boolean
  complete: boolean
  stalled?: boolean
}
const noSymbols: SymbolQuote[] = []
const noBars: OhlcBar[] = []

export type FeedStatus = 'waiting' | 'loading' | 'live' | 'stale' | 'unavailable'

type ChartFeed = {
  activeSymbol: string
  bars: OhlcBar[]
  chartStatus: FeedStatus
  chartError: string | null
  chartHistoryLoading: boolean
  chartHistoryComplete: boolean
  chartHistoryStalled: boolean
  requestOlderBars: () => void
}

type MarketWatchFeed = {
  symbols: SymbolQuote[]
  brokerSymbols: SymbolQuote[]
  marketWatchStatus: FeedStatus
  marketWatchError: string | null
}

export type Mt5MarketData = MarketWatchFeed & ChartFeed & { chartFeeds: Record<ChartSlot, ChartFeed> }

function toBars(response: OhlcResponse, clock: ChartClockScope): OhlcBar[] {
  const now = Date.now() + 120_000
  // Bound unknown broker wall time without assigning a historical UTC offset.
  const latest = (utcToChartClock(now, clock) ?? now + 14 * 3600_000) / 1000
  let previous = 0
  return response.bars.map(({ time, open, high, low, close, tick_volume, close_only }) => {
    if (!Number.isSafeInteger(time) || time <= previous || time > latest)
      throw new Error('MT5 returned invalid, unordered, or future candle timestamps')
    if (![open, high, low, close].every(Number.isFinite) || low > Math.min(open, close) || high < Math.max(open, close))
      throw new Error('MT5 returned invalid candle prices')
    previous = time
    return {
      time: time as UTCTimestamp, open, high, low, close,
      tickVolume: tick_volume != null && Number.isFinite(tick_volume) && tick_volume >= 0 ? tick_volume : undefined,
      closeOnly: close_only,
    }
  })
}

function useMarketWatchFeed(connected: boolean, sourceGeneration: number, selectedSymbol: string, brokerId: string | null,
  brokerOffsetSeconds: number, enrichCatalog: boolean, terminalId?: string | null): MarketWatchFeed {
  const { appendActivity } = useActivityActions()
  const { symbols, updateQuotes } = useDailyMarketQuotes(connected, sourceGeneration, brokerId, selectedSymbol, enrichCatalog)
  const [marketWatchStatus, setMarketWatchStatus] = useState<FeedStatus>('waiting')
  const [marketWatchError, setMarketWatchError] = useState<string | null>(null)
  const [marketGeneration, setMarketGeneration] = useState<number | null>(null)
  const [marketAttemptGeneration, setMarketAttemptGeneration] = useState<number | null>(null)
  const marketWasLive = useRef(false)
  const marketGenerationRef = useRef<number | null>(null)

  useEffect(() => {
    if (!connected) return
    marketWasLive.current = false
    let disposed = false
    let timer: number | undefined
    let controller: AbortController | null = null

    const poll = async () => {
      controller = new AbortController()
      setMarketAttemptGeneration(sourceGeneration)
      setMarketWatchStatus((current) => current === 'live' ? current : 'loading')
      try {
        const response = await bridgeRequest<MarketWatchResponse>('/market-watch', controller.signal, 'GET', { terminalId })
        if (disposed || (terminalId && response.source_generation !== sourceGeneration)) return
        const now = Date.now()
        const clock = { brokerId: brokerClockProfile(brokerId) ? brokerId : null, brokerOffsetSeconds }
        const nextSymbols = response.symbols.map((symbol) => {
          const tickAt = !symbol.synthetic && symbol.tick_time_ms ? chartClockToUtc(symbol.tick_time_ms, clock) : null
          return {
            symbol: symbol.symbol,
            description: symbol.description,
            mt5Folder: symbol.folder,
            synthetic: symbol.synthetic,
            ...liveIndexQuote(symbol, brokerId, now),
            ...(tickAt !== null && symbol.tick_time_ms && tickAt >= now - maxTrendQuoteGapMs && tickAt <= now + 5_000
              ? { tickAt, tickChartTime: symbol.tick_time_ms / 1000 } : {}),
            bid: symbol.bid,
            ask: symbol.ask,
            point: symbol.point ?? undefined,
            dailyRangePrice: symbol.daily_range_price,
            dailyChange: null,
            precision: symbol.precision,
          }
        })
        updateQuotes(nextSymbols)
        setMarketGeneration(sourceGeneration)
        marketGenerationRef.current = sourceGeneration
        setMarketWatchStatus('live')
        setMarketWatchError(null)
        if (!marketWasLive.current) {
          appendActivity('Market Watch', 'Broker symbols loaded', `${nextSymbols.filter(symbol => !symbol.synthetic).length} visible symbols`, { severity: 'success' })
        }
        marketWasLive.current = true
      } catch (error) {
        if (disposed || (error instanceof DOMException && error.name === 'AbortError')) return
        const message = error instanceof Error ? error.message : 'Market Watch request failed'
        setMarketWatchStatus(marketGenerationRef.current === sourceGeneration ? 'stale' : 'unavailable')
        setMarketWatchError(message)
        if (marketWasLive.current) {
          appendActivity('Market Watch', 'Broker symbols stale', message, { severity: 'warning' })
        }
        marketWasLive.current = false
      } finally {
        if (!disposed) timer = window.setTimeout(poll, 2_500)
      }
    }

    void poll()
    return () => {
      disposed = true
      controller?.abort()
      if (timer) window.clearTimeout(timer)
    }
  }, [appendActivity, brokerId, brokerOffsetSeconds, connected, sourceGeneration, terminalId, updateQuotes])

  const symbolsAreCurrent = connected && marketGeneration === sourceGeneration
  const currentSymbols = symbolsAreCurrent ? symbols : noSymbols
  const brokerSymbols = useMemo(() => currentSymbols.filter(symbol => !symbol.synthetic), [currentSymbols])
  const marketFailureIsCurrent = marketAttemptGeneration === sourceGeneration && marketWatchStatus === 'unavailable'
  return {
    symbols: currentSymbols,
    brokerSymbols,
    marketWatchStatus: !connected ? 'waiting' : symbolsAreCurrent ? marketWatchStatus : marketFailureIsCurrent ? 'unavailable' : 'loading',
    marketWatchError: connected ? marketWatchError : null,
  }
}

function useTabCandleFeed(connected: boolean, sourceGeneration: number, symbols: SymbolQuote[], tab: ChartTab | undefined,
  visible: boolean, focused: boolean, clock: ChartClockScope, candleHistory: RefObject<CandleHistoryPreference>,
  terminalId?: string | null, fallback = false): ChartFeed {
  const { appendActivity } = useActivityActions()
  const [bars, setBars] = useState<OhlcBar[]>([])
  const [chartStatus, setChartStatus] = useState<FeedStatus>('waiting')
  const [chartError, setChartError] = useState<string | null>(null)
  const [chartDataKey, setChartDataKey] = useState<string | null>(null)
  const [chartAttemptKey, setChartAttemptKey] = useState<string | null>(null)
  const [historyState, setHistoryState] = useState<ChartHistoryState>({ key: null, loading: false, complete: false })
  const chartWasLive = useRef(false)
  const chartDataKeyRef = useRef<string | null>(null)
  const barsRef = useRef<OhlcBar[]>([])
  const lastFullFetchAtRef = useRef(0)
  const paging = useRef({ key: '', hasOlder: false, nextHistoryStart: 0, nextBefore: null as number | null })
  const historyRequestRef = useRef<() => void>(() => undefined)
  const requestOlderBars = useCallback(() => historyRequestRef.current(), [])
  const focusedRef = useRef(focused)
  const clockRef = useRef(clock)
  useEffect(() => { focusedRef.current = focused }, [focused])
  useEffect(() => { clockRef.current = clock }, [clock])

  const activeQuote = symbols.find(quote => quote.symbol === tab?.symbol) ?? (fallback ? symbols[0] : undefined)
  const activeSymbol = activeQuote?.symbol ?? tab?.symbol ?? ''
  const timeframe = tab?.timeframe ?? 'H1'
  const pane = tab?.id ?? 1
  const synthetic = activeQuote?.synthetic === true
  const requestedChartKey = `${sourceGeneration}:${activeSymbol}:${timeframe}${synthetic ? ':synthetic' : ''}`
  const endpoint = pane === 1 ? '/ohlc' : '/chart/candles'
  const paneParam = pane === 1 ? '' : `&pane=${pane}`

  useEffect(() => {
    if (!connected || !visible || !activeSymbol) return
    let disposed = false
    let timer: number | undefined
    let controller: AbortController | null = null
    let olderController: AbortController | null = null
    let olderLoading = false
    if (paging.current.key !== requestedChartKey) {
      paging.current = { key: requestedChartKey, hasOlder: false, nextHistoryStart: 0, nextBefore: null }
      chartWasLive.current = false
      lastFullFetchAtRef.current = 0
    }
    const page = paging.current
    const priority = () => focusedRef.current === (pane === 1) ? '' : `&focused=${focusedRef.current}`

    const loadOlder = async () => {
      if (disposed || olderLoading || !page.hasOlder || chartDataKeyRef.current !== requestedChartKey) return
      olderLoading = true
      setHistoryState({ key: requestedChartKey, loading: true, complete: false })
      olderController = new AbortController()
      const requestedStart = page.nextHistoryStart
      const pagination = synthetic ? `before=${page.nextBefore}&count=800`
        : `start_pos=${requestedStart}&count=${candleHistory.current.olderCandlesPerLoad}`
      try {
        const response = await bridgeRequest<OhlcResponse>(
          `${endpoint}?symbol=${encodeURIComponent(activeSymbol)}&timeframe=${timeframe}${paneParam}&${pagination}${priority()}`,
          olderController.signal, 'GET', { terminalId },
        )
        if (disposed || chartDataKeyRef.current !== requestedChartKey) return
        if (
          response.symbol !== activeSymbol
          || response.timeframe !== timeframe
          || response.start_pos !== requestedStart
          || ((terminalId || synthetic) && response.source_generation !== sourceGeneration)
        ) {
          setHistoryState({ key: requestedChartKey, loading: false, complete: false, stalled: true })
          return
        }
        const previousFirst = barsRef.current[0]?.time
        const receivedBars = toBars(response, clockRef.current)
        if ((receivedBars.at(-1)?.time ?? 0) > (barsRef.current.at(-1)?.time ?? 0))
          throw new Error('MT5 history page extended beyond the latest candle')
        const nextBars = mergeOlderBars(barsRef.current, receivedBars)
        if (nextBars !== barsRef.current) {
          barsRef.current = nextBars
          setBars(nextBars)
        }
        page.nextHistoryStart = response.next_start_pos
        page.nextBefore = response.next_before ?? null
        page.hasOlder = response.has_older && (!synthetic || page.nextBefore != null)
        setHistoryState({ key: requestedChartKey, loading: false, complete: !page.hasOlder,
          stalled: page.hasOlder && nextBars[0]?.time === previousFirst })
        appendActivity(
          'Chart',
          page.hasOlder ? 'Older chart history loaded' : 'Beginning of available chart history reached',
          `${activeSymbol} ${timeframe} · ${nextBars.length} bars`,
          { severity: 'success' },
        )
      } catch (error) {
        if (disposed || (error instanceof DOMException && error.name === 'AbortError')) return
        setHistoryState({ key: requestedChartKey, loading: false, complete: false, stalled: true })
        if (error instanceof BridgeRequestError && error.code === 'superseded') return
        appendActivity(
          'Chart',
          'Older chart history unavailable',
          error instanceof Error ? error.message : 'History request failed',
          { severity: 'warning' },
        )
      } finally {
        olderLoading = false
        olderController = null
      }
    }
    historyRequestRef.current = () => void loadOlder()

    const poll = async () => {
      controller = new AbortController()
      setChartAttemptKey(requestedChartKey)
      const firstLoad = chartDataKeyRef.current !== requestedChartKey
      const reconciliation = !firstLoad && Date.now() - lastFullFetchAtRef.current >= (synthetic ? 300_000 : 60_000)
      const initialCount = synthetic ? 800 : candleHistory.current.initialCandles
      const requestedBarCount = firstLoad ? initialCount : reconciliation ? 800 : 3
      try {
        const response = await bridgeRequest<OhlcResponse>(
          `${endpoint}?symbol=${encodeURIComponent(activeSymbol)}&timeframe=${timeframe}${paneParam}&start_pos=0&count=${requestedBarCount}${priority()}`,
          controller.signal, 'GET', { terminalId },
        )
        if (disposed || response.symbol !== activeSymbol || response.timeframe !== timeframe || response.start_pos !== 0
          || ((terminalId || synthetic) && response.source_generation !== sourceGeneration)) return
        const receivedBars = toBars(response, clockRef.current)
        if (!firstLoad && (receivedBars.at(-1)?.time ?? 0) < (barsRef.current.at(-1)?.time ?? 0))
          throw new Error('MT5 returned a candle window older than the chart')
        const firstLoadedTime = barsRef.current[0]?.time
        // A live refresh can repair the loaded window. History paging owns its older edge.
        const recentBars = !firstLoad && !synthetic && firstLoadedTime !== undefined && receivedBars[0]?.time < firstLoadedTime
          ? receivedBars.filter(bar => bar.time >= firstLoadedTime)
          : receivedBars
        const nextBars = firstLoad ? receivedBars : replaceRecentBars(barsRef.current, recentBars)
        if (nextBars !== barsRef.current) {
          barsRef.current = nextBars
          setBars(nextBars)
        }
        if (firstLoad) {
          page.nextHistoryStart = response.next_start_pos
          page.nextBefore = response.next_before ?? null
          page.hasOlder = response.has_older && (!synthetic || page.nextBefore != null)
          setHistoryState({ key: requestedChartKey, loading: false, complete: !page.hasOlder })
        }
        if (firstLoad || reconciliation) lastFullFetchAtRef.current = Date.now()
        setChartDataKey(requestedChartKey)
        chartDataKeyRef.current = requestedChartKey
        setChartStatus('live')
        setChartError(null)
        if (!chartWasLive.current) {
          appendActivity('Chart', synthetic ? 'Synthetic index history loaded' : 'MT5 candle history loaded', `${activeSymbol} ${timeframe} · ${nextBars.length} bars`, { severity: 'success' })
        }
        chartWasLive.current = true
      } catch (error) {
        if (disposed || (error instanceof DOMException && error.name === 'AbortError')) return
        if (error instanceof BridgeRequestError && error.code === 'superseded') return
        const message = error instanceof Error ? error.message : 'OHLC request failed'
        setChartStatus(chartDataKeyRef.current === requestedChartKey ? 'stale' : 'unavailable')
        setChartError(message)
        if (chartWasLive.current) {
          appendActivity('Chart', 'MT5 candle history stale', message, { severity: 'warning' })
        }
        chartWasLive.current = false
      } finally {
        if (!disposed) timer = window.setTimeout(poll, focusedRef.current ? (synthetic ? 10_000 : 2_000) : (synthetic ? 15_000 : 5_000))
      }
    }

    void poll()
    return () => {
      disposed = true
      historyRequestRef.current = () => undefined
      controller?.abort()
      olderController?.abort()
      if (olderLoading) setHistoryState(current => current.key === requestedChartKey && current.loading ? { ...current, loading: false } : current)
      if (timer) window.clearTimeout(timer)
    }
  }, [activeSymbol, appendActivity, connected, visible, requestedChartKey, sourceGeneration, synthetic, timeframe, endpoint, paneParam, pane,
    terminalId, candleHistory])

  const chartIsCurrent = connected && chartDataKey === requestedChartKey
  const chartFailureIsCurrent = chartAttemptKey === requestedChartKey && chartStatus === 'unavailable'
  const historyIsCurrent = historyState.key === requestedChartKey
  return {
    activeSymbol,
    bars: chartIsCurrent ? bars : noBars,
    chartStatus: !connected ? 'waiting' : chartIsCurrent ? chartStatus : chartFailureIsCurrent ? 'unavailable' : 'loading',
    chartError: chartIsCurrent || chartFailureIsCurrent ? chartError : null,
    chartHistoryLoading: chartIsCurrent && historyIsCurrent && historyState.loading,
    chartHistoryComplete: chartIsCurrent && historyIsCurrent && historyState.complete,
    chartHistoryStalled: chartIsCurrent && historyIsCurrent && historyState.stalled === true,
    requestOlderBars,
  }
}

export function useMt5MarketData(
  connected: boolean,
  sourceGeneration: number,
  selectedSymbol: string,
  timeframe: ChartTimeframe,
  brokerId: string | null = null,
  brokerOffsetSeconds = 0,
  chartTabs?: ChartTabsState,
  enrichCatalog = true,
  terminalId?: string | null,
  candleHistory = defaultCandleHistory,
): Mt5MarketData {
  const clock = useMemo(() => ({ brokerId, brokerOffsetSeconds }), [brokerId, brokerOffsetSeconds])
  const candleHistoryRef = useRef(candleHistory)
  // Read the new counts at request time so editing settings keeps each pane's loaded history.
  useLayoutEffect(() => { candleHistoryRef.current = candleHistory }, [candleHistory])
  const marketWatch = useMarketWatchFeed(connected, sourceGeneration, selectedSymbol, brokerId, brokerOffsetSeconds, enrichCatalog, terminalId)
  const visible = chartTabs?.panes.slice(0, chartTabs.layout) ?? [1]
  const focused = chartTabs?.focused ?? 1
  const first = chartTabs ? chartTabs.tabs.find(tab => tab.id === 1) : { id: 1 as const, symbol: selectedSymbol, timeframe }
  const fallback = !chartTabs || (chartTabs.tabs.length === 1 && first?.symbol === 'EURUSD')
  const firstFeed = useTabCandleFeed(connected, sourceGeneration, marketWatch.symbols, first, visible.includes(1), focused === 1, clock, candleHistoryRef, terminalId, fallback)
  const secondFeed = useTabCandleFeed(connected, sourceGeneration, marketWatch.symbols, chartTabs?.tabs.find(tab => tab.id === 2), visible.includes(2), focused === 2, clock, candleHistoryRef, terminalId)
  const thirdFeed = useTabCandleFeed(connected, sourceGeneration, marketWatch.symbols, chartTabs?.tabs.find(tab => tab.id === 3), visible.includes(3), focused === 3, clock, candleHistoryRef, terminalId)
  const fourthFeed = useTabCandleFeed(connected, sourceGeneration, marketWatch.symbols, chartTabs?.tabs.find(tab => tab.id === 4), visible.includes(4), focused === 4, clock, candleHistoryRef, terminalId)
  const fifthFeed = useTabCandleFeed(connected, sourceGeneration, marketWatch.symbols, chartTabs?.tabs.find(tab => tab.id === 5), visible.includes(5), focused === 5, clock, candleHistoryRef, terminalId)
  const sixthFeed = useTabCandleFeed(connected, sourceGeneration, marketWatch.symbols, chartTabs?.tabs.find(tab => tab.id === 6), visible.includes(6), focused === 6, clock, candleHistoryRef, terminalId)
  const chartFeeds = { 1: firstFeed, 2: secondFeed, 3: thirdFeed, 4: fourthFeed, 5: fifthFeed, 6: sixthFeed }
  return { ...marketWatch, ...chartFeeds[focused], chartFeeds }
}
