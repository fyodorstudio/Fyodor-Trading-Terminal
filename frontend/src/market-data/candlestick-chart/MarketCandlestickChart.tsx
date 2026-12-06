import { memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode, type Ref } from 'react'
import { useDisplayClock } from '../../appearance/time-display/useDisplayClock'
import {
  CandlestickSeries,
  LineSeries,
  TickMarkType,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type MouseEventParams,
  type Time,
} from 'lightweight-charts'
import type { ColorTheme } from '../../appearance/color-theme/color-theme-preference'
import { chartClockToUtc } from '../../appearance/time-display/chart-clock'
import { createSessionBreaks } from '../market-watch/session-breaks'
import { formatChartTick, type TimeDisplayPreference } from '../../appearance/time-display/time-display-preference'
import { ChartDrawingOverlay } from '../chart-drawings/ChartDrawingOverlay'
import { drawingTimeToLogical } from '../chart-drawings/drawing-coordinates'
import type { ChartDrawingPoint, ChartDrawingRecord } from '../chart-drawings/chart-drawing-record'
import type { DrawingToolId } from '../chart-drawings/drawing-tool'
import type { ChartAppearance } from '../chart-settings/chart-appearance-preference'
import type { ChartTimeframe } from '../contracts/ChartTimeframe'
import type { OhlcBar } from '../contracts/OhlcBar'
import { changedRecentBarStart } from '../mt5-feed/market-snapshots'
import { lightweightChartOptions } from './lightweight-chart-options'
import { advanceDateWindow, captureDateWindow, projectDateWindow, type ChartDateWindow } from './chart-viewport'
import { createFutureTimeline } from './future-timeline'
import { createChartPriceSpace } from './chart-price-space'
import { createChartPaneResize, isChartPaneDivider } from './chart-pane-resize'
import { timeframeToSeconds } from '../chart-drawings/position-drawing-geometry'
import { createVolumePane } from '../indicators/volume/volume-pane'
import { createTickDeltaPane, type TickDeltaPlotOptions, type TickDeltaPoint } from '../indicators/volume/tick-delta-pane'
import { createTickDeltaLabels } from '../indicators/volume/tick-delta-labels'
import { CandleActivityControls, type CandleActivityProps } from '../indicators/volume/CandleActivityControls'
import { VolumeProfileOverlay, type VolumeProfileOptions } from '../indicators/volume-profile/VolumeProfileOverlay'
import type { TickDeltaLabels, VolumeLayer, VolumePreferences } from '../indicators/volume/volume-preferences'
import { createRsiPane } from '../indicators/rsi/rsi-pane'
import { createAtrPane } from '../indicators/atr/atr-pane'
import type { AtrPreferences } from '../indicators/atr/atr-preferences'
import { createMarketStructureOverlay } from '../indicators/market-structure/market-structure-overlay'
import type { MarketStructurePreferences } from '../indicators/market-structure/market-structure-preferences'
import { createAutoTrendlineOverlay } from '../indicators/auto-trendlines/auto-trendline-overlay'
import type { AutoTrendlinePreferences } from '../indicators/auto-trendlines/auto-trendline-preferences'
import type { RsiPreferences } from '../indicators/rsi/rsi-preferences'
import { createMacroPane } from '../indicators/macro/macro-pane'
import { supportsMacro, type MacroIndicator, type MacroReading } from '../indicators/macro/macro-data'
import { closedCandleInWindow, createPriceViewportMemory, projectRelativePriceRange, type RelativePriceView } from './chart-price-viewport'
import type { MacroMetric } from '../indicators/macro/macro-preferences'
import { PricePaneOverlays } from './PricePaneOverlays'
import { ChartReplayAnchor, type ReplayAnchorSelection } from './ChartReplayAnchor'
import { chartDataTrace } from './chart-data-trace'
import { PriceAlertLines } from '../../price-alerts/PriceAlertLines'
import './market-candlestick-chart.css'

export type ChartViewportMemory = { saved?: {
  broker: string | null; key: string; dates: ChartDateWindow | null; following: boolean; last: number;
  prices: { from: number; to: number } | null
} }

type ChartView = { dates: ChartDateWindow; price?: RelativePriceView & { closedAt: number } }
type MatchedPrice = { price: NonNullable<ChartView['price']>; from: number; key: string; previousKey: string; broker: string | null }
export type ChartViewport = {
  readView: () => ChartView | null
  matchView: (view: ChartView, targetTimeframe: ChartTimeframe) => void
}

type MarketCandlestickChartProps = {
  symbol?: string
  bars: OhlcBar[]
  replayEnd?: number | null
  replaySeekRevision?: number | null
  replayFocusRevision?: number | null
  replayAdvanceRevision?: number | null
  onReplayStep?: (direction: -1 | 1) => void
  onReplayTogglePlay?: () => void
  liveCandleJump?: number
  scrollOnNewCandle?: boolean
  replayAnchor?: ReplayAnchorSelection
  fitContentKey: string
  precision: number
  theme: ColorTheme
  appearance: ChartAppearance
  timeDisplay: TimeDisplayPreference
  onSessionCursor?: (utcMilliseconds: number | null) => void
  timeframe?: ChartTimeframe
  hasDailyCloseHistory?: boolean
  volume?: VolumePreferences
  tickDelta?: Omit<CandleActivityProps, 'bars'> & { showPane?: boolean }
  tickDeltaLabels?: TickDeltaLabels
  volumeProfile?: VolumeProfileOptions
  volumeProfileToolbar?: HTMLDivElement | null
  viewportMemory?: ChartViewportMemory
  timeViewportRef?: Ref<ChartViewport>
  onChangeVolumeAxis?: (target: VolumePreferences['axisTarget']) => void
  onToggleVolumeLayer?: (layer: VolumeLayer) => void
  rsi?: RsiPreferences
  marketStructure?: MarketStructurePreferences
  autoTrendlines?: AutoTrendlinePreferences
  atr?: AtrPreferences
  macro?: MacroIndicator
  onToggleMacroMetric?: (metric: MacroMetric) => void
  onToggleMacroForecast?: (metric: MacroMetric) => void
  onToggleMacroNumbers?: (metric: MacroMetric) => void
  onChangeMacroPreferences?: (value: MacroIndicator['preferences']) => void
  onSelectMacroMetric?: (metric: MacroMetric) => void
  onInspectMacroRelease?: (reading: MacroReading) => void
  refocusRequest?: number
  activeDrawingTool: DrawingToolId | null
  drawings: ChartDrawingRecord[]
  readOnlyDrawings?: boolean
  priceAlertLines?: Omit<ComponentProps<typeof PriceAlertLines>, 'chartApi' | 'seriesApi' | 'symbol'>
  selectedDrawingId: string | null
  onSelectDrawing: (drawingId: string | null) => void
  onDrawingDragChange?: (drawingId: string | null) => void
  onCreateDrawing: (tool: DrawingToolId, points: ChartDrawingPoint[]) => string
  onUpdateDrawingPoint: (drawingId: string, pointIndex: number, point: ChartDrawingPoint, persist: boolean) => void
  onUpdateDrawingPoints?: (drawingId: string, points: ChartDrawingPoint[], persist: boolean) => void
  onUpdatePositionWidth: (drawingId: string, time: ChartDrawingPoint['time'], persist: boolean) => void
  onUpdateDrawingText?: (drawingId: string, text: string) => void
  onDeleteSelectedDrawing?: () => void
  onDeleteDrawing?: (drawingId: string) => void
  onExitDrawingMode: () => void
  onDataApplied: (barCount: number) => void
  onChartTrace?: (trace: string) => void
  hasOlderData: boolean
  isLoadingOlderData: boolean
  onRequestOlderData: () => void
  renderChartOverlay?: (
    chartApi: IChartApi,
    seriesApi: ISeriesApi<'Candlestick', Time>,
  ) => ReactNode
}

function MarketCandlestickChartComponent({
  symbol,
  bars,
  replayEnd,
  replaySeekRevision = null,
  replayFocusRevision = replaySeekRevision,
  replayAdvanceRevision = null,
  onReplayStep,
  onReplayTogglePlay,
  liveCandleJump,
  scrollOnNewCandle = false,
  replayAnchor,
  fitContentKey,
  precision,
  theme,
  appearance,
  timeDisplay,
  onSessionCursor,
  timeframe,
  hasDailyCloseHistory = false,
  volume,
  tickDelta,
  tickDeltaLabels,
  volumeProfile,
  volumeProfileToolbar,
  viewportMemory,
  timeViewportRef,
  onChangeVolumeAxis,
  onToggleVolumeLayer,
  rsi,
  marketStructure,
  autoTrendlines,
  atr,
  macro,
  onToggleMacroMetric,
  onToggleMacroForecast,
  onToggleMacroNumbers,
  onChangeMacroPreferences,
  onSelectMacroMetric,
  onInspectMacroRelease,
  refocusRequest = 0,
  activeDrawingTool,
  drawings,
  readOnlyDrawings,
  priceAlertLines,
  selectedDrawingId,
  onSelectDrawing,
  onDrawingDragChange,
  onCreateDrawing,
  onUpdateDrawingPoint,
  onUpdateDrawingPoints,
  onUpdatePositionWidth,
  onUpdateDrawingText,
  onDeleteSelectedDrawing,
  onDeleteDrawing,
  onExitDrawingMode,
  onDataApplied,
  onChartTrace,
  hasOlderData,
  isLoadingOlderData,
  onRequestOlderData,
  renderChartOverlay,
}: MarketCandlestickChartProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const { scope: clock, utc: formatUtc } = useDisplayClock()
  const macroEnabled = Boolean(macro?.enabled && supportsMacro(symbol ?? ''))
  const initialClock = useRef(clock)
  const initialAppearanceRef = useRef(appearance)
  const initialTimeDisplayRef = useRef(timeDisplay)
  const chartRef = useRef<IChartApi | null>(null)
  const seriesRef = useRef<ISeriesApi<'Candlestick', Time> | null>(null)
  const dailyCloseSeriesRef = useRef<ISeriesApi<'Line', Time> | null>(null)
  const lastReplaySeek = useRef<number | null>(null)
  const lastReplayFocus = useRef<number | null>(null)
  const lastReplayAdvance = useRef<number | null>(null)
  const axisYearRef = useRef<HTMLSpanElement>(null)
  const axisClockRef = useRef({ clock, timeDisplay })
  const sessionBreaksRef = useRef<ReturnType<typeof createSessionBreaks> | null>(null)
  const candles = useMemo(() => hasDailyCloseHistory ? bars.filter(bar => !bar.closeOnly) : bars, [bars, hasDailyCloseHistory])
  const volumePaneRef = useRef<ReturnType<typeof createVolumePane> | null>(null)
  const tickPaneRef = useRef<ReturnType<typeof createTickDeltaPane> | null>(null)
  const tickLabelsRef = useRef<ReturnType<typeof createTickDeltaLabels> | null>(null)
  const tickRowsRef = useRef<{ key: string; rows: ReadonlyMap<number, TickDeltaPoint> } | null>(null)
  const [tickLegend, setTickLegend] = useState<HTMLDivElement | null>(null)
  const tickDeltaActive = Boolean(tickDelta)
  const tickDeltaEnabled = Boolean(tickDelta && tickDelta.showPane !== false)
  const tickLabelDisplay = tickDeltaLabels?.position === 'off' ? undefined : tickDeltaLabels?.display
  const tickKey = `${clock.brokerId}:${tickDelta?.generation}:${fitContentKey}`
  const plotTickDelta = useCallback((rows: ReadonlyMap<number, TickDeltaPoint>, options: TickDeltaPlotOptions, candles: readonly OhlcBar[]) => {
    tickPaneRef.current?.sync(rows, options, candles)
    tickRowsRef.current = { key: tickKey, rows }
    if (tickDeltaLabels) tickLabelsRef.current?.update(rows, bars, tickDeltaLabels)
  }, [tickKey, tickDeltaLabels, bars])
  const rsiPaneRef = useRef<ReturnType<typeof createRsiPane> | null>(null)
  const atrPaneRef = useRef<ReturnType<typeof createAtrPane> | null>(null)
  const marketStructureRef = useRef<ReturnType<typeof createMarketStructureOverlay> | null>(null)
  const autoTrendlineRef = useRef<ReturnType<typeof createAutoTrendlineOverlay> | null>(null)
  const macroPaneRef = useRef<ReturnType<typeof createMacroPane> | null>(null)
  const paneResizeRef = useRef<ReturnType<typeof createChartPaneResize> | null>(null)
  const futureTimelineRef = useRef<ReturnType<typeof createFutureTimeline> | null>(null)
  const priceSpaceRef = useRef<ReturnType<typeof createChartPriceSpace> | null>(null)
  const lastRefocusRequest = useRef(refocusRequest)
  const [chartApi, setChartApi] = useState<IChartApi | null>(null)
  const [seriesApi, setSeriesApi] = useState<ISeriesApi<'Candlestick', Time> | null>(null)
  const fittedKeyRef = useRef<string | null>(null)
  const prevBarsRef = useRef<OhlcBar[]>([])
  const priceViewsRef = useRef<ReturnType<typeof createPriceViewportMemory> | null>(null)
  priceViewsRef.current ??= createPriceViewportMemory()
  const historyPagingArmedRef = useRef(false)
  const restoreViewport = useRef(viewportMemory?.saved)
  const liveFollowingRef = useRef(true)
  const historyStateRef = useRef({ hasOlderData, isLoadingOlderData })
  const requestOlderDataRef = useRef(onRequestOlderData)
  const dateWindowRef = useRef<ChartDateWindow | null>(null)
  const matchedPriceRef = useRef<MatchedPrice | null>(null)
  const previousStepRef = useRef(timeframeToSeconds(timeframe))
  const viewportBrokerRef = useRef(clock.brokerId)
  const applyingDataRef = useRef(false)
  const pendingWindowRef = useRef(false)
  const lastHistoryAttemptRef = useRef<string | null>(null)
  const [missingViewportHistory, setMissingViewportHistory] = useState(false)
  const prevBarSpacingRef = useRef(appearance.barSpacing)
  const tracedScopeRef = useRef<string | null>(null)
  const requestedLogicalRangeRef = useRef<{ from: number; to: number } | null>(null)
  // Native range setters are deferred until paint. Keep the requested viewport
  // authoritative across intervening quote, clock, appearance and pane effects.
  const readLogicalRange = useCallback(() => requestedLogicalRangeRef.current ?? chartRef.current?.timeScale().getVisibleLogicalRange() ?? null, [])
  const updateAxisYear = useCallback((range: { to: number } | null) => {
    const label = axisYearRef.current
    if (!label) return
    const candles = prevBarsRef.current
    const right = Math.floor(range?.to ?? candles.length - 1)
    const candle = candles[Math.max(0, Math.min(right, candles.length - 1))]
    const { clock, timeDisplay } = axisClockRef.current
    const year = candle ? formatChartTick(candle.time, TickMarkType.Year, timeDisplay, clock) : ''
    if (label.textContent !== year) label.textContent = year
  }, [])
  const setLogicalRange = useCallback((range: { from: number; to: number }) => {
    const scale = chartRef.current?.timeScale()
    if (!scale) return
    requestedLogicalRangeRef.current = range
    futureTimelineRef.current?.ensureAhead(range.to - (prevBarsRef.current.length - 1))
    const width = scale.width?.() || containerRef.current?.clientWidth || 0
    if (width > 0) {
      // Dense intraday views must not hit the native minimum pixel spacing.
      // Keep the normal zoom-in limit, which also stays safe across resizes.
      const spacing = width / (range.to - range.from + 1)
      const minBarSpacing = spacing < 0.5 ? spacing / 2 : 0.5
      const options = scale.options?.()
      if (options?.minBarSpacing !== minBarSpacing)
        chartRef.current?.applyOptions({ timeScale: { minBarSpacing } })
    }
    scale.setVisibleLogicalRange(range)
  }, [])
  const rememberUserRange = useCallback((range: { from: number; to: number }) => {
    matchedPriceRef.current = null
    dateWindowRef.current = captureDateWindow(range, prevBarsRef.current, previousStepRef.current)
    pendingWindowRef.current = false
    setMissingViewportHistory(false)
    const history = historyStateRef.current
    if (range.from < 100 && history.hasOlderData && !history.isLoadingOlderData) requestOlderDataRef.current()
  }, [])
  const requestViewportHistory = useCallback(() => {
    const first = prevBarsRef.current[0]
    const history = historyStateRef.current
    if (!pendingWindowRef.current || !first || !history.hasOlderData || history.isLoadingOlderData) return
    const attempt = `${fittedKeyRef.current}:${first.time}`
    // No-progress/failed replies must not create an automatic retry loop.
    if (lastHistoryAttemptRef.current === attempt) return
    lastHistoryAttemptRef.current = attempt
    requestOlderDataRef.current()
  }, [])
  const applyMatchedPrice = useCallback(() => {
    const match = matchedPriceRef.current, chart = chartRef.current, candles = prevBarsRef.current
    if (!match || !chart || fittedKeyRef.current !== match.key || !candles.length) return
    const step = previousStepRef.current
    if (candles[0].time + step > match.price.closedAt) return
    matchedPriceRef.current = null
    const anchor = closedCandleInWindow(candles, step, match.from, match.price.closedAt)
    const prices = anchor && projectRelativePriceRange(match.price, anchor.close, precision)
    if (prices) chart.priceScale('right').setVisibleRange(prices)
  }, [precision])

  useEffect(() => {
    historyStateRef.current = { hasOlderData, isLoadingOlderData }
    requestOlderDataRef.current = onRequestOlderData
  }, [hasOlderData, isLoadingOlderData, onRequestOlderData])

  useEffect(() => {
    historyPagingArmedRef.current = false
  }, [fitContentKey])

  useLayoutEffect(() => {
    const container = containerRef.current
    if (!container) return

    const initialAppearance = initialAppearanceRef.current
    const chart = createChart(container, lightweightChartOptions(initialAppearance, initialTimeDisplayRef.current, true, initialClock.current))
    fittedKeyRef.current = null
    prevBarsRef.current = []
    requestedLogicalRangeRef.current = null
    const series = chart.addSeries(CandlestickSeries, {
      upColor: initialAppearance.upCandleColor,
      downColor: initialAppearance.downCandleColor,
      borderUpColor: initialAppearance.upCandleColor,
      borderDownColor: initialAppearance.downCandleColor,
      wickUpColor: initialAppearance.upCandleColor,
      wickDownColor: initialAppearance.downCandleColor,
      priceLineColor: initialAppearance.priceLineColor,
    })
    const timeSeries = chart.addSeries(LineSeries, {
      priceScaleId: 'right', lineVisible: false, priceLineVisible: false,
      lastValueVisible: false, crosshairMarkerVisible: false,
    })
    const priceSpace = createChartPriceSpace(chart, series, timeSeries)
    const paneResize = createChartPaneResize(chart, series)
    paneResizeRef.current = paneResize
    priceSpaceRef.current = priceSpace
    futureTimelineRef.current = createFutureTimeline(timeSeries, 2048)

    chartRef.current = chart
    seriesRef.current = priceSpace.overlaySeries
    setChartApi(chart)
    setSeriesApi(priceSpace.overlaySeries)

    const handleWheel = (event: WheelEvent) => {
      matchedPriceRef.current = null
      const priceOnly = event.shiftKey && !event.ctrlKey
      if (priceOnly) event.stopPropagation()
      else {
        requestedLogicalRangeRef.current = null
        historyPagingArmedRef.current = true
        liveFollowingRef.current = false
      }
      if (!priceOnly && !event.ctrlKey) return
      event.preventDefault()
      const delta = priceOnly ? event.deltaY || event.deltaX : event.deltaY
      const scale = chart.priceScale('right')
      const range = scale.getVisibleRange()
      if (!delta || !range || !(range.to > range.from)) return
      const pane = chart.panes()[0]?.getHTMLElement() ?? container
      const y = event.clientY - pane.getBoundingClientRect().top
      const cursor = y >= 0 && y < chart.paneSize(0).height ? priceSpace.overlaySeries.coordinateToPrice(y) : null
      const anchor = cursor ?? (range.from + range.to) / 2
      const units = event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? 120 : 1
      const factor = Math.exp(Math.max(-1, Math.min(1, delta * units / 100)) * 0.18)
      const from = anchor + (range.from - anchor) * factor
      const to = anchor + (range.to - anchor) * factor
      if (Number.isFinite(from) && Number.isFinite(to) && to > from) scale.setVisibleRange({ from, to })
    }
    // Capture Shift before the library's time-axis wheel listener.
    container.addEventListener('wheel', handleWheel, { capture: true, passive: false })

    let futureFrame = 0
    const futureSlots = (range: { from: number; to: number }) => range.to - (prevBarsRef.current.length - 1) + Math.max(64, (range.to - range.from) / 2)
    const handleLogicalRangeChange = (range: { from: number; to: number } | null) => {
      const requested = requestedLogicalRangeRef.current
      if (requested) {
        // Both edges must settle. Matching only the right edge used to accept
        // native zoom clamping and save its widened left edge as the new target.
        if (!range || Math.abs(range.from - requested.from) > 1e-6 || Math.abs(range.to - requested.to) > 1e-6) return
        requestedLogicalRangeRef.current = null
        updateAxisYear(range)
        return
      }
      updateAxisYear(range)
      if (range && !applyingDataRef.current && historyPagingArmedRef.current) {
        rememberUserRange(range)
        if (!futureFrame && futureTimelineRef.current?.needsMore(futureSlots(range))) {
          futureFrame = window.requestAnimationFrame(() => {
            futureFrame = 0
            const current = readLogicalRange()
            if (!current || !futureTimelineRef.current?.needsMore(futureSlots(current))) return
            applyingDataRef.current = true
            try {
              futureTimelineRef.current.ensureAhead(futureSlots(current))
              setLogicalRange(current)
            } finally { applyingDataRef.current = false }
          })
        }
      }
    }
    chart.timeScale().subscribeVisibleLogicalRangeChange(handleLogicalRangeChange)

    return () => {
      if (futureFrame) window.cancelAnimationFrame(futureFrame)
      const last = prevBarsRef.current.at(-1)?.time
      const key = fittedKeyRef.current
      if (viewportMemory && key && last !== undefined && lastReplaySeek.current === null) {
        const prices = chart.priceScale('right')
        viewportMemory.saved = { broker: viewportBrokerRef.current, key, last, following: liveFollowingRef.current,
          dates: dateWindowRef.current ?? captureDateWindow(readLogicalRange(), prevBarsRef.current, previousStepRef.current),
          prices: prices.options().autoScale ? null : prices.getVisibleRange() }
      }
      container.removeEventListener('wheel', handleWheel, true)
      paneResize.destroy()
      paneResizeRef.current = null
      macroPaneRef.current?.destroy()
      macroPaneRef.current = null
      volumePaneRef.current?.destroy()
      volumePaneRef.current = null
      tickPaneRef.current?.destroy()
      tickPaneRef.current = null
      setTickLegend(null)
      rsiPaneRef.current?.destroy()
      rsiPaneRef.current = null
      atrPaneRef.current?.destroy()
      atrPaneRef.current = null
      marketStructureRef.current?.destroy()
      marketStructureRef.current = null
      autoTrendlineRef.current?.destroy()
      autoTrendlineRef.current = null
      sessionBreaksRef.current?.destroy()
      sessionBreaksRef.current = null
      tickLabelsRef.current?.destroy()
      tickLabelsRef.current = null
      priceSpaceRef.current?.destroy()
      priceSpaceRef.current = null
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleLogicalRangeChange)
      seriesRef.current = null
      dailyCloseSeriesRef.current = null
      futureTimelineRef.current = null
      chartRef.current = null
      requestedLogicalRangeRef.current = null
      setChartApi(null)
      setSeriesApi(null)
      chart.remove()
    }
  }, [rememberUserRange, updateAxisYear, readLogicalRange, setLogicalRange, viewportMemory])

  useEffect(() => {
    if (!chartApi || !seriesApi || !onSessionCursor) return
    let last: number | null = null
    function hover(event: MouseEventParams<Time>) {
      const isPricePane = event.point && event.point.y >= 0 && event.point.y < (chartApi?.paneSize(0).height ?? 0)
      const time = event.time
      const visibleBars = prevBarsRef.current
      const index = isPricePane && typeof time === 'number' ? drawingTimeToLogical(time, visibleBars, previousStepRef.current) : null
      const now = index !== null && typeof time === 'number' && visibleBars[Math.floor(index)]?.time === time
        ? chartClockToUtc(time * 1000, clock) : null
      if (now !== last) { last = now; onSessionCursor?.(now) }
    }
    chartApi.subscribeCrosshairMove(hover)
    return () => { chartApi.unsubscribeCrosshairMove(hover); onSessionCursor(null) }
  }, [chartApi, seriesApi, clock, fitContentKey, onSessionCursor])

  useLayoutEffect(() => {
    if (!chartApi || !seriesApi) return
    if (appearance.showSessionBreaks && timeframe !== 'D1') {
      sessionBreaksRef.current ??= createSessionBreaks(chartApi, seriesApi, () => futureTimelineRef.current?.endTime())
      sessionBreaksRef.current.update(bars, timeframe, clock, replayEnd ?? null)
    } else {
      sessionBreaksRef.current?.destroy()
      sessionBreaksRef.current = null
    }
  }, [chartApi, seriesApi, bars, timeframe, clock, appearance.showSessionBreaks, replayEnd])

  useLayoutEffect(() => {
    if (!chartApi || !seriesApi) return
    if (tickDeltaActive && tickDeltaLabels && tickLabelDisplay) {
      tickLabelsRef.current ??= createTickDeltaLabels(chartApi, seriesApi)
      const snapshot = tickRowsRef.current
      tickLabelsRef.current.update(snapshot?.key === tickKey ? snapshot.rows : new Map(), bars, tickDeltaLabels)
    } else {
      tickLabelsRef.current?.destroy()
      tickLabelsRef.current = null
    }
  }, [chartApi, seriesApi, bars, tickKey, tickLabelDisplay, tickDeltaLabels, tickDeltaActive])

  useLayoutEffect(() => {
    const chart = chartRef.current
    if (!chart) return

    const currentLogicalRange = readLogicalRange()
    axisClockRef.current = { clock, timeDisplay }
    updateAxisYear(currentLogicalRange)
    const barSpacingChanged = prevBarSpacingRef.current !== appearance.barSpacing
    prevBarSpacingRef.current = appearance.barSpacing

    chart.applyOptions(lightweightChartOptions(appearance, timeDisplay, false, clock))
    tickPaneRef.current?.restoreScaleMargins()
    if (barSpacingChanged) {
      chart.applyOptions({ timeScale: { barSpacing: appearance.barSpacing } })
      const width = chart.timeScale().width?.() || containerRef.current?.clientWidth || 0
      if (currentLogicalRange && width > 0) {
        // An explicit spacing setting is a new zoom choice. Queue and save it
        // now so a timeframe click before native paint cannot revive old dates.
        const range = { from: currentLogicalRange.to - width / appearance.barSpacing + 1, to: currentLogicalRange.to }
        dateWindowRef.current = captureDateWindow(range, prevBarsRef.current, previousStepRef.current)
        pendingWindowRef.current = Boolean(dateWindowRef.current && prevBarsRef.current.length && dateWindowRef.current.from < prevBarsRef.current[0].time - previousStepRef.current / 2)
        setMissingViewportHistory(pendingWindowRef.current)
        setLogicalRange(range)
      }
    }
    seriesRef.current?.applyOptions({
      upColor: appearance.upCandleColor,
      downColor: appearance.downCandleColor,
      borderUpColor: appearance.upCandleColor,
      borderDownColor: appearance.downCandleColor,
      wickUpColor: appearance.upCandleColor,
      wickDownColor: appearance.downCandleColor,
      priceLineColor: appearance.priceLineColor,
    })

    if (!barSpacingChanged && currentLogicalRange) {
      try {
        setLogicalRange(currentLogicalRange)
      } catch {
        // Ignored if range cannot be set in current state
      }
    }
  }, [appearance, theme, timeDisplay, clock, readLogicalRange, setLogicalRange, updateAxisYear])

  useLayoutEffect(() => {
    const series = seriesRef.current
    const chart = chartRef.current
    if (!series || !chart) return

    series.applyOptions({
      priceFormat: {
        type: 'price',
        precision,
        minMove: 10 ** -precision,
      },
    })

    const previousRange = readLogicalRange()
    const queuedMatch = matchedPriceRef.current
    if (queuedMatch) {
      if (queuedMatch.broker !== clock.brokerId || (fitContentKey !== queuedMatch.key && fitContentKey !== queuedMatch.previousKey))
        matchedPriceRef.current = null
      else if (fitContentKey === queuedMatch.key) queuedMatch.previousKey = fitContentKey
    }
    const instrument = symbol ?? fitContentKey.slice(0, fitContentKey.lastIndexOf(':'))
    priceViewsRef.current?.switchScope(`${clock.brokerId}:${fitContentKey}`, `${clock.brokerId}:${instrument}`, clock.brokerId,
      chart.priceScale('right').getVisibleRange())
    const step = timeframeToSeconds(timeframe)
    const brokerChanged = viewportBrokerRef.current !== clock.brokerId
    if (brokerChanged) {
      liveFollowingRef.current = true
      viewportBrokerRef.current = clock.brokerId
      dateWindowRef.current = null
      pendingWindowRef.current = false
      lastHistoryAttemptRef.current = null
      fittedKeyRef.current = null
      setMissingViewportHistory(false)
    } else if (!dateWindowRef.current && prevBarsRef.current.length) {
      // Capture the initial view once. Only user navigation or live following
      // can replace it; a higher timeframe's minimum zoom is not a new choice.
      dateWindowRef.current = captureDateWindow(previousRange, prevBarsRef.current, previousStepRef.current) ?? dateWindowRef.current
    }
    const prevBars = prevBarsRef.current
    const replaySeeked = lastReplaySeek.current !== replaySeekRevision
    lastReplaySeek.current = replaySeekRevision
    const replayRefocused = lastReplayFocus.current !== replayFocusRevision
    lastReplayFocus.current = replayFocusRevision
    const replayAdvanced = replayAdvanceRevision !== null && lastReplayAdvance.current !== replayAdvanceRevision
    lastReplayAdvance.current = replayAdvanceRevision
    const preserveReplayView = replaySeeked && !replayRefocused && replaySeekRevision !== null
    if (replayRefocused) {
      liveFollowingRef.current = true
      dateWindowRef.current = null
      pendingWindowRef.current = false
      setMissingViewportHistory(false)
    } else if (preserveReplayView) {
      liveFollowingRef.current = false
      const scale = chart.priceScale('right')
      const prices = scale.options().autoScale ? scale.getVisibleRange() : null
      if (prices) scale.setVisibleRange(prices)
    }
    const isNewKey = fittedKeyRef.current !== fitContentKey
    const priceDataChanged = isNewKey || bars !== prevBars || Boolean(dailyCloseSeriesRef.current) !== hasDailyCloseHistory
    if (isNewKey) paneResizeRef.current?.cancel()
    // Ignore programmatic range notifications during replacement/restoration.
    applyingDataRef.current = true
    try {
      if (hasDailyCloseHistory) {
        dailyCloseSeriesRef.current ??= chart.addSeries(LineSeries, {
          color: '#788aa5', lineWidth: 2, lastValueVisible: false, priceLineVisible: false,
        })
        dailyCloseSeriesRef.current.applyOptions({ priceFormat: { type: 'price', precision, minMove: 10 ** -precision } })
        if (priceDataChanged) dailyCloseSeriesRef.current.setData(bars.map((bar, index) => bar.closeOnly || bars[index - 1]?.closeOnly
          ? { time: bar.time, value: bar.close } : { time: bar.time }))
      } else if (dailyCloseSeriesRef.current) {
        chart.removeSeries(dailyCloseSeriesRef.current)
        dailyCloseSeriesRef.current = null
      }
      if (!bars.length) {
        priceSpaceRef.current?.sync(bars, true, precision)
        volumePaneRef.current?.clearData()
        tickPaneRef.current?.clearData()
        rsiPaneRef.current?.clearData()
        atrPaneRef.current?.clearData()
        macroPaneRef.current?.clearData()
        series.setData([])
        futureTimelineRef.current?.clear()
        prevBarsRef.current = []
        fittedKeyRef.current = null
        return
      }
      let replaced = false
      const priceData = priceDataChanged && hasDailyCloseHistory ? bars.map(bar => bar.closeOnly ? { time: bar.time } : bar) : bars
      if (isNewKey) {
        macroPaneRef.current?.clearData()
        volumePaneRef.current?.clearData()
        tickPaneRef.current?.clearData()
        rsiPaneRef.current?.clearData()
        atrPaneRef.current?.clearData()
        replaced = true
        lastHistoryAttemptRef.current = null
        series.setData(priceData)
        chart.priceScale('right').applyOptions({ autoScale: true })
        onDataApplied(bars.length)
      } else if (priceDataChanged && prevBars.length && bars[0]?.time === prevBars[0]?.time &&
        (bars.length === prevBars.length || bars.length === prevBars.length + 1) &&
        (changedRecentBarStart(bars, prevBars) ?? -1) >= bars.length - 1) {
        series.update(priceData[priceData.length - 1])
      } else if (priceDataChanged) {
        replaced = true
        series.setData(priceData)
      }
      priceSpaceRef.current?.sync(bars, isNewKey, precision)
      const futureReplaced = futureTimelineRef.current?.sync(bars, step, isNewKey, replaced)
      fittedKeyRef.current = fitContentKey
      prevBarsRef.current = bars
      previousStepRef.current = step
      if (isNewKey) {
        const last = bars.at(-1)!
        const saved = restoreViewport.current
        restoreViewport.current = undefined
        const restored = saved?.key === fitContentKey && saved.broker === clock.brokerId && !replayRefocused ? saved : undefined
        if (restored && !pendingWindowRef.current) {
          const advance = restored.following ? Math.max(0, last.time - restored.last) : 0
          dateWindowRef.current = restored.dates && { from: restored.dates.from + advance, to: restored.dates.to + advance }
          liveFollowingRef.current = restored.following
        }
        const savedPriceRange = restored ? restored.prices : priceViewsRef.current?.restore(last.close, precision)
        if (savedPriceRange) chart.priceScale('right').setVisibleRange(savedPriceRange)
      }
      priceViewsRef.current?.updateReference(bars.at(-1)!.close)
      // Start at recent candles using the configured pixel spacing. Fitting all
      // loaded history shrinks candles after a browser refresh; the hidden future
      // horizon must never determine the startup viewport either.
      if (isNewKey && !dateWindowRef.current) {
        const width = chart.timeScale().width?.() || containerRef.current?.clientWidth || 0
        const span = width > 0 ? width / prevBarSpacingRef.current : Math.min(120, bars.length + 7)
        const to = bars.length - 1 + 8
        setLogicalRange({ from: Math.max(0, to - span), to })
      }
      if (replayRefocused) {
        const span = previousRange ? previousRange.to - previousRange.from : Math.min(120, bars.length + 7)
        const to = bars.length - 1 + 8
        chart.priceScale('right').applyOptions({ autoScale: true })
        setLogicalRange({ from: to - span, to })
      }
      const window = dateWindowRef.current
      const previousLast = prevBars.at(-1)
      const scrollForward = scrollOnNewCandle && (replayEnd == null ? !replaySeeked : replayAdvanced) && !replayRefocused && !isNewKey &&
        !pendingWindowRef.current && previousLast && bars[bars.length - 1].time > previousLast.time
      if (scrollForward && previousRange) {
        // A response can include backfill or multiple new candles. Translate by
        // the latest candle's change in logical index so it keeps its screen position.
        const shift = bars.length - prevBars.length
        const range = { from: previousRange.from + shift, to: previousRange.to + shift }
        liveFollowingRef.current = false
        dateWindowRef.current = window ? advanceDateWindow(window, prevBars, bars, step, shift) : captureDateWindow(range, bars, step)
        setLogicalRange(range)
      } else if (replaySeeked && !replayRefocused && previousRange) setLogicalRange(previousRange)
      else if (window && (replaced || futureReplaced || pendingWindowRef.current)) {
        const range = projectDateWindow(window, bars, step)
        if (range) setLogicalRange(range)
        pendingWindowRef.current = (dateWindowRef.current ?? window).from < bars[0].time - step / 2
        setMissingViewportHistory(pendingWindowRef.current)
      }
      // The hidden horizon is the library's last point. Follow new live or
      // replay candles while the latest candle is in view and the user has not panned.
      if (!scrollForward && !replaySeeked && liveFollowingRef.current && !isNewKey && !replaced && bars.length === prevBars.length + 1 && previousRange &&
        previousRange.from <= prevBars.length - 1 && previousRange.to >= prevBars.length - 1) {
        const followingRange = { from: previousRange.from + 1, to: previousRange.to + 1 }
        dateWindowRef.current = window ? advanceDateWindow(window, prevBars, bars, step) : captureDateWindow(followingRange, bars, step)
        setLogicalRange(followingRange)
      }
      applyMatchedPrice()
    } finally {
      applyingDataRef.current = false
      updateAxisYear(readLogicalRange())
    }
  }, [bars, hasDailyCloseHistory, fitContentKey, symbol, onDataApplied, precision, timeframe, clock.brokerId, readLogicalRange, setLogicalRange,
    replaySeekRevision, replayFocusRevision, replayAdvanceRevision, replayEnd, scrollOnNewCandle, applyMatchedPrice, updateAxisYear])

  useLayoutEffect(() => {
    const chart = chartRef.current
    const series = seriesRef.current
    if (!chart || !series) return
    if (!marketStructure?.enabled) {
      marketStructureRef.current?.destroy()
      marketStructureRef.current = null
      return
    }
    marketStructureRef.current ??= createMarketStructureOverlay(chart, series)
    marketStructureRef.current.sync(candles, marketStructure)
  }, [candles, marketStructure])

  const replaying = replayEnd != null
  useLayoutEffect(() => {
    const chart = chartRef.current
    const series = seriesRef.current
    if (!chart || !series) return
    if (!autoTrendlines?.enabled) {
      autoTrendlineRef.current?.destroy()
      autoTrendlineRef.current = null
      return
    }
    autoTrendlineRef.current ??= createAutoTrendlineOverlay(chart, series)
    autoTrendlineRef.current.sync(candles, autoTrendlines, replaying)
  }, [candles, autoTrendlines, replaying])

  // Apply indicator data after price data/viewport restoration. Scope changes
  // clear the old indicator above before replacing candles to avoid mixing two
  // symbol/timeframe timelines during restoration.
  useLayoutEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    if (!rsi?.enabled && !rsiPaneRef.current) return
    const changingPane = Boolean(rsi?.enabled) !== Boolean(rsiPaneRef.current)
    const range = changingPane || requestedLogicalRangeRef.current ? readLogicalRange() : null
    applyingDataRef.current = true
    try {
      if (!rsi?.enabled) {
        rsiPaneRef.current?.destroy()
        rsiPaneRef.current = null
      } else {
        rsiPaneRef.current ??= createRsiPane(chart)
        rsiPaneRef.current.sync(bars, `${clock.brokerId}:${fitContentKey}`, rsi, futureTimelineRef.current?.endTime())
      }
      if (range) setLogicalRange(range)
    } finally { applyingDataRef.current = false }
  }, [rsi, bars, fitContentKey, clock.brokerId, readLogicalRange, setLogicalRange])

  useLayoutEffect(() => {
    const chart = chartRef.current
    if (!chart || (!atr?.enabled && !atrPaneRef.current)) return
    const changingPane = Boolean(atr?.enabled) !== Boolean(atrPaneRef.current)
    const range = changingPane || requestedLogicalRangeRef.current ? readLogicalRange() : null
    applyingDataRef.current = true
    try {
      if (!atr?.enabled) {
        atrPaneRef.current?.destroy(); atrPaneRef.current = null
      } else {
        atrPaneRef.current ??= createAtrPane(chart)
        atrPaneRef.current.sync(candles, `${clock.brokerId}:${fitContentKey}`, atr, futureTimelineRef.current?.endTime(), precision)
      }
      if (range) setLogicalRange(range)
    } finally { applyingDataRef.current = false }
  }, [atr, candles, fitContentKey, clock.brokerId, precision, readLogicalRange, setLogicalRange])

  useLayoutEffect(() => {
    const chart = chartRef.current
    if (!chart || (!volume?.enabled && !volumePaneRef.current)) return
    const range = readLogicalRange()
    applyingDataRef.current = true
    try {
      if (!volume?.enabled) {
        volumePaneRef.current?.destroy(); volumePaneRef.current = null
      } else {
        volumePaneRef.current ??= createVolumePane(chart)
        volumePaneRef.current.sync(bars, `${clock.brokerId}:${fitContentKey}`, volume, clock, timeframeToSeconds(timeframe), {
          changeAxis: target => onChangeVolumeAxis?.(target),
          toggleLayer: layer => onToggleVolumeLayer?.(layer),
        })
      }
      if (range) setLogicalRange(range)
    } finally { applyingDataRef.current = false }
  }, [volume, bars, fitContentKey, clock, timeframe, onChangeVolumeAxis, onToggleVolumeLayer, readLogicalRange, setLogicalRange])

  useLayoutEffect(() => {
    const chart = chartRef.current
    if (!chart || (!tickDeltaEnabled && !tickPaneRef.current)) return
    const range = readLogicalRange()
    applyingDataRef.current = true
    try {
      if (tickDeltaEnabled) tickPaneRef.current ??= createTickDeltaPane(chart)
      else {
        tickPaneRef.current?.destroy()
        tickPaneRef.current = null
      }
      setTickLegend(tickPaneRef.current?.legend ?? null)
      if (range) setLogicalRange(range)
    } finally { applyingDataRef.current = false }
  }, [tickDeltaEnabled, readLogicalRange, setLogicalRange])

  useLayoutEffect(() => {
    const chart = chartRef.current
    if (!chart || (!macroEnabled && !macroPaneRef.current)) return
    const range = readLogicalRange()
    applyingDataRef.current = true
    try {
      if (!macroEnabled || !macro) {
        macroPaneRef.current?.destroy(); macroPaneRef.current = null
      } else {
        macroPaneRef.current ??= createMacroPane(chart, () => paneResizeRef.current?.active ?? false)
        const changed = macroPaneRef.current.sync(bars, macro, timeframeToSeconds(timeframe), formatUtc, {
          toggleMetric: metric => onToggleMacroMetric?.(metric),
          toggleForecast: metric => onToggleMacroForecast?.(metric),
          toggleNumbers: metric => onToggleMacroNumbers?.(metric),
          changePreferences: onChangeMacroPreferences,
          selectMetric: metric => onSelectMacroMetric?.(metric),
          inspectRelease: onInspectMacroRelease,
        }, replayEnd)
        if (changed === false) return
      }
      if (range) setLogicalRange(range)
    } finally { applyingDataRef.current = false }
  }, [macroEnabled, macro, bars, fitContentKey, timeframe, formatUtc, replayEnd, onToggleMacroMetric, onToggleMacroForecast, onToggleMacroNumbers, onChangeMacroPreferences, onSelectMacroMetric, onInspectMacroRelease, readLogicalRange, setLogicalRange])

  useEffect(() => {
    requestViewportHistory()
  }, [bars, fitContentKey, hasOlderData, isLoadingOlderData, onRequestOlderData, requestViewportHistory])

  useEffect(() => {
    if (!bars.length) { tracedScopeRef.current = null; return }
    const scope = `${clock.brokerId}:${fitContentKey}`
    if (!onChartTrace || tracedScopeRef.current === scope) return
    let frame = window.requestAnimationFrame(() => {
      frame = window.requestAnimationFrame(() => {
        const chart = chartRef.current, series = seriesRef.current
        if (!chart || !series) return
        tracedScopeRef.current = scope
        onChartTrace(chartDataTrace(chart, series, bars, scope))
      })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [bars, fitContentKey, clock.brokerId, onChartTrace])

  const isPanningRef = useRef(false)
  const lastClientYRef = useRef<number | null>(null)
  const stopPanRef = useRef<(() => void) | null>(null)
  useEffect(() => () => { stopPanRef.current?.() }, [])

  function panByCandles(amount: number) {
    const range = readLogicalRange()
    const last = bars.at(-1)
    if (!range || !last) return
    const horizon = futureTimelineRef.current?.limitTime() ?? last.time
    const lastSlot = bars.length - 1 + (horizon - last.time) / previousStepRef.current
    // Match the native scroll bounds, which keep two timeline slots in view.
    const minRight = Math.min(range.to, 1)
    const maxRight = Math.max(range.to, lastSlot + range.to - range.from - 1)
    const to = Math.max(minRight, Math.min(maxRight, range.to + amount))
    if (to === range.to) return
    const next = { from: range.from + (to - range.to), to }
    liveFollowingRef.current = false
    historyPagingArmedRef.current = true
    setLogicalRange(next)
    rememberUserRange(next)
  }

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (chartRef.current && isChartPaneDivider(chartRef.current, event.target)) return
    if (event.button === 0 && (onReplayStep || liveCandleJump) && (event.target as Element).matches('canvas, .market-chart-canvas'))
      event.currentTarget.focus({ preventScroll: true })
    if (event.button === 0) { liveFollowingRef.current = false; matchedPriceRef.current = null }
    requestedLogicalRangeRef.current = null
    historyPagingArmedRef.current = true
    if (event.button !== 0 || activeDrawingTool) return

    const container = containerRef.current
    if (!container) return
    const rect = container.getBoundingClientRect()
    const leftWidth = chartRef.current?.options().leftPriceScale.visible ? chartRef.current.priceScale('left').width() : 0
    if (event.clientX < rect.left + leftWidth) return
    const paneHeight = (atr?.enabled || rsi?.enabled || volume?.enabled || tickDeltaEnabled || macroEnabled) ? chartRef.current?.paneSize(0).height : undefined
    if (paneHeight !== undefined && event.clientY - rect.top >= paneHeight) return
    // Do not intercept if clicking on the right price scale area
    if (event.clientX > rect.right - 55) return

    stopPanRef.current?.()
    isPanningRef.current = true
    lastClientYRef.current = event.clientY

    const onPointerMove = (moveEvent: PointerEvent) => {
      if (!isPanningRef.current || lastClientYRef.current === null) return
      const deltaY = moveEvent.clientY - lastClientYRef.current
      if (Math.abs(deltaY) < 1) return

      const chart = chartRef.current
      const series = seriesRef.current
      if (!chart || !series) return

      const paneTop = container.getBoundingClientRect().top
      const p1 = series.coordinateToPrice(lastClientYRef.current - paneTop)
      const p2 = series.coordinateToPrice(moveEvent.clientY - paneTop)
      if (p1 !== null && p2 !== null) {
        const deltaPrice = p1 - p2
        const currentRange = chart.priceScale('right').getVisibleRange()
        if (currentRange) {
          chart.priceScale('right').applyOptions({ autoScale: false })
          chart.priceScale('right').setVisibleRange({
            from: currentRange.from + deltaPrice,
            to: currentRange.to + deltaPrice,
          })
        }
      }
      lastClientYRef.current = moveEvent.clientY
    }

    const onPointerUp = () => {
      isPanningRef.current = false
      lastClientYRef.current = null
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
      stopPanRef.current = null
    }

    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)
    stopPanRef.current = onPointerUp
  }

  useLayoutEffect(() => {
    if (lastRefocusRequest.current === refocusRequest) return
    lastRefocusRequest.current = refocusRequest
    const chart = chartRef.current
    if (!chart || !bars.length) return
    stopPanRef.current?.()
    const range = readLogicalRange()
    const span = range ? range.to - range.from : bars.length + 7
    const to = bars.length - 1 + 8
    applyingDataRef.current = true
    try {
      matchedPriceRef.current = null
      pendingWindowRef.current = false; dateWindowRef.current = null
      historyPagingArmedRef.current = false
      liveFollowingRef.current = true
      setMissingViewportHistory(false)
      chart.priceScale('right').applyOptions({ autoScale: true })
      setLogicalRange({ from: to - span, to })
    } finally { applyingDataRef.current = false }
  }, [refocusRequest, bars.length, readLogicalRange, setLogicalRange])

  useImperativeHandle(timeViewportRef, () => ({
    readView() {
      const candles = prevBarsRef.current, step = previousStepRef.current
      const dates = captureDateWindow(readLogicalRange(), candles, step)
      if (!dates) return null
      const through = Math.min(dates.to, replayEnd ?? Date.now() / 1000 + clock.brokerOffsetSeconds)
      const anchor = closedCandleInWindow(candles, step, dates.from, through)
      const range = chartRef.current?.priceScale('right').getVisibleRange()
      return { dates, price: anchor && range ? { range, reference: anchor.close, closedAt: anchor.time + step } : undefined }
    },
    matchView({ dates, price }, targetTimeframe) {
      const instrument = symbol ?? fitContentKey.slice(0, fitContentKey.lastIndexOf(':'))
      const key = `${instrument}:${targetTimeframe}`
      const ready = fitContentKey === key && fittedKeyRef.current === key
      const candles = ready ? prevBarsRef.current : []
      const step = previousStepRef.current
      const range = projectDateWindow(dates, candles, step)
      stopPanRef.current?.()
      historyPagingArmedRef.current = false
      liveFollowingRef.current = false
      dateWindowRef.current = dates
      matchedPriceRef.current = price ? { price, from: dates.from, key, previousKey: fitContentKey, broker: clock.brokerId } : null
      const missing = Boolean(candles.length && dates.from < candles[0].time - step / 2)
      pendingWindowRef.current = !range || missing
      lastHistoryAttemptRef.current = null
      setMissingViewportHistory(missing)
      if (range) setLogicalRange(range)
      if (ready) {
        applyMatchedPrice()
        requestViewportHistory()
      }
    },
  }), [fitContentKey, symbol, clock.brokerId, clock.brokerOffsetSeconds, replayEnd, readLogicalRange, applyMatchedPrice, requestViewportHistory, setLogicalRange])

  return (
    <div className="market-chart-host" data-replay-picking={replayAnchor?.onPick ? true : undefined} onPointerDownCapture={(event) => {
      if (chartRef.current && isChartPaneDivider(chartRef.current, event.target)) return
      const target = event.target as Element
      if (event.button === 0 && selectedDrawingId && !target.closest('.drawing-object, .drawing-text-foreign-object, .trade-level-handle, .trade-arrow-handle, .price-alert-handle, [data-ledger-picking="true"]')) {
        onSelectDrawing(null)
      }
    }}>
      <div
        ref={containerRef}
        className="market-chart-canvas"
        aria-label="Candlestick chart"
        tabIndex={onReplayStep || liveCandleJump ? 0 : undefined}
        onKeyDown={event => {
          if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
            || (event.target as HTMLElement).closest('input, select, textarea, button, [contenteditable="true"]')) return
          if (event.key === ' ' && onReplayTogglePlay) {
            event.preventDefault()
            if (!event.repeat) onReplayTogglePlay()
            return
          }
          if ((!onReplayStep && !liveCandleJump) || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
          event.preventDefault()
          const direction = event.key === 'ArrowLeft' ? -1 : 1
          if (onReplayStep) onReplayStep(direction)
          else if (liveCandleJump) panByCandles(direction * liveCandleJump)
        }}
        onPointerDown={handlePointerDown}
      />
      <span ref={axisYearRef} className="chart-axis-year" title="Year at right of chart" />
      {missingViewportHistory && bars.length > 0 && !isLoadingOlderData && <div className="chart-viewport-notice" role="status">
        <span>{hasOlderData ? 'Older history could not reach the selected dates.' : 'MT5 history does not cover the selected dates.'}</span>
        {hasOlderData && <button type="button" onClick={onRequestOlderData}>Retry history</button>}
      </div>}
      {tickDelta && chartApi && <CandleActivityControls {...tickDelta} chart={chartApi} bars={bars} onPlot={plotTickDelta}
        legend={tickDeltaEnabled ? tickLegend : null} labelDisplay={tickLabelDisplay} key={tickKey} />}
      {chartApi && seriesApi && <PricePaneOverlays chartApi={chartApi} seriesApi={seriesApi} constrained={Boolean(atr?.enabled || rsi?.enabled || volume?.enabled || tickDeltaEnabled || macroEnabled)}>
      {replayAnchor && <ChartReplayAnchor {...replayAnchor} chart={chartApi} series={seriesApi} bars={bars} />}
      {priceAlertLines && symbol && <PriceAlertLines key={`${clock.brokerId}:${fitContentKey}`} {...priceAlertLines}
        chartApi={chartApi} seriesApi={seriesApi} symbol={symbol} />}
      {renderChartOverlay?.(chartApi, seriesApi)}
      {volumeProfile && volumeProfileToolbar && <VolumeProfileOverlay {...volumeProfile} chart={chartApi} series={seriesApi} toolbar={volumeProfileToolbar}
        bars={volumeProfile.preferences.mode === 'visible' ? bars : candles} step={timeframeToSeconds(timeframe)} />}
      {chartApi && seriesApi && (activeDrawingTool || drawings.length > 0) && (
        <ChartDrawingOverlay
          key={fitContentKey}
          chartApi={chartApi}
          seriesApi={seriesApi}
          activeTool={activeDrawingTool}
          drawings={drawings}
          readOnly={readOnlyDrawings}
          bars={bars}
          selectedDrawingId={selectedDrawingId}
          timeframe={timeframe}
          symbol={symbol}
          precision={precision}
          onSelectDrawing={onSelectDrawing}
          onDrawingDragChange={onDrawingDragChange}
          onCreateDrawing={onCreateDrawing}
          onUpdateDrawingPoint={onUpdateDrawingPoint}
          onUpdateDrawingPoints={onUpdateDrawingPoints}
          onUpdatePositionWidth={onUpdatePositionWidth}
          onUpdateDrawingText={onUpdateDrawingText}
          onDeleteSelectedDrawing={onDeleteSelectedDrawing}
          onDeleteDrawing={onDeleteDrawing}
          onExitDrawingMode={onExitDrawingMode}
        />
      )}
      </PricePaneOverlays>}
    </div>
  )
}

export const MarketCandlestickChart = memo(MarketCandlestickChartComponent)
