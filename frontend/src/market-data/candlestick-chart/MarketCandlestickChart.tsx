import { memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode, type Ref } from 'react'
import { useDisplayClock } from '../../appearance/time-display/useDisplayClock'
import { useBridgeConnection } from '../../system-connectivity/bridge-status/bridge-status-context'
import {
  CandlestickSeries,
  LineSeries,
  LineStyle,
  TickMarkType,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type MouseEventParams,
  type Time,
} from 'lightweight-charts'
import type { ColorTheme } from '../../appearance/color-theme/color-theme-preference'
import { chartPriceLineColor } from '../chart-settings/chart-appearance-preference'
import { chartClockToUtc } from '../../appearance/time-display/chart-clock'
import { createSessionBreaks } from '../market-watch/session-breaks'
import { formatChartTick, type TimeDisplayPreference } from '../../appearance/time-display/time-display-preference'
import { ChartDrawingOverlay } from '../chart-drawings/ChartDrawingOverlay'
import { drawingLogicalToTime, drawingTimeToLogical, setChartDrawingTimeline } from '../chart-drawings/drawing-coordinates'
import type { ChartDrawingPoint, ChartDrawingRecord } from '../chart-drawings/chart-drawing-record'
import type { DrawingToolId } from '../chart-drawings/drawing-tool'
import type { DrawingToolbarPreferences } from '../chart-drawings/drawing-toolbar-preferences'
import type { ChartAppearance } from '../chart-settings/chart-appearance-preference'
import type { ChartTimeframe } from '../contracts/ChartTimeframe'
import type { OhlcBar } from '../contracts/OhlcBar'
import { changedRecentBarStart } from '../mt5-feed/market-snapshots'
import type { ChartFollowMode } from './chart-tabs'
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
import { createMaOverlay } from '../indicators/ma/ma-overlay'
import type { MaPreferences } from '../indicators/ma/ma-preferences'
import { useFixedMaHistory } from '../indicators/ma/use-fixed-ma-history'
import { createAtrPane } from '../indicators/atr/atr-pane'
import type { AtrPreferences } from '../indicators/atr/atr-preferences'
import { createEfficiencyRatioPane } from '../indicators/efficiency-ratio/efficiency-ratio-pane'
import type { LineIndicatorPreferences } from '../indicators/line-indicator-preferences'
import { createMarketStructureOverlay } from '../indicators/market-structure/market-structure-overlay'
import type { MarketStructurePreferences } from '../indicators/market-structure/market-structure-preferences'
import { createMsv2Overlay, type Msv2Lines } from '../indicators/msv2/msv2-overlay'
import { Msv2Toolbar } from '../indicators/msv2/Msv2Toolbar'
import { createPctlOverlay } from '../indicators/pctl/pctl-overlay'
import { createReactionBandOverlay } from '../indicators/reaction-band/reaction-band-overlay'
import type { ReactionBandPreferences } from '../indicators/reaction-band/reaction-band-preferences'
import { useReactionQuotes } from '../indicators/reaction-band/use-reaction-quotes'
import { reactionHistoryStep, useReactionHistory } from '../indicators/reaction-band/use-reaction-history'
import type { RsiPreferences } from '../indicators/rsi/rsi-preferences'
import { createMacroPane } from '../indicators/macro/macro-pane'
import { supportsMacro, type MacroIndicator, type MacroReading } from '../indicators/macro/macro-data'
import { closedCandleInWindow, createPriceViewportMemory, projectMatchedPriceZoom, projectRelativePriceRange, readPriceViewport, translatePriceRange, type MatchedPriceZoom, type PriceViewport, type RelativePriceView } from './chart-price-viewport'
import { candlesOnSharedTimeline, type SharedChartTimeline } from './multi-pane-refocus'
import type { MacroMetric } from '../indicators/macro/macro-preferences'
import { PricePaneOverlays } from './PricePaneOverlays'
import { ChartReplayAnchor, type ReplayAnchorSelection } from './ChartReplayAnchor'
import { chartDataTrace } from './chart-data-trace'
import { PriceAlertLines } from '../../price-alerts/PriceAlertLines'
import type { TrendAlertOptions } from '../../price-alerts/trend-alert'
import './market-candlestick-chart.css'

export type ChartViewportMemory = { saved?: {
  broker: string | null; key: string; dates: ChartDateWindow | null; following: boolean; last: number;
  prices: { from: number; to: number } | null
} }

export type ChartView = {
  dates: ChartDateWindow
  price?: RelativePriceView & { closedAt: number }
  priceViewport?: PriceViewport
  closedThrough?: number
}
type MatchedPrice = { price: NonNullable<ChartView['price']>; from: number; key: string; previousKey: string; broker: string | null }
export type ChartViewport = {
  readView: () => ChartView | null
  focusEntry: (time: number, price: number, options?: { defaultZoom?: boolean; revealPrice?: boolean }) => boolean
  matchView: (view: ChartView, targetTimeframe: ChartTimeframe) => void
  readRightGutter: () => number
  applyMultiPaneView: (dates: ChartDateWindow, gutter: number, zoom?: MatchedPriceZoom, reference?: number) => void
}

type MarketCandlestickChartProps = {
  symbol?: string
  bars: OhlcBar[]
  liveBid?: number
  liveAsk?: number
  replayEnd?: number | null
  replaySeekRevision?: number | null
  replayFocusRevision?: number | null
  replayAdvanceRevision?: number | null
  onReplayStep?: (direction: -1 | 1) => void
  onReplayTogglePlay?: () => void
  liveCandleJump?: number
  chartFollowMode?: ChartFollowMode
  replayAnchor?: ReplayAnchorSelection
  fitContentKey: string
  precision: number
  theme: ColorTheme
  appearance: ChartAppearance
  zoneStyle?: DrawingToolbarPreferences['zoneAlert']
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
  sharedTimeline?: SharedChartTimeline
  onChangeVolumeAxis?: (target: VolumePreferences['axisTarget']) => void
  onToggleVolumeLayer?: (layer: VolumeLayer) => void
  rsi?: RsiPreferences
  ma?: MaPreferences
  marketStructure?: MarketStructurePreferences
  replayClosedBars?: OhlcBar[]
  reactionBand?: ReactionBandPreferences
  reactionQuoteGeneration?: number
  reactionHistoryGeneration?: number
  msv2Enabled?: boolean
  msv2AlertsAvailable?: boolean
  pctlSwingStrength?: number
  atr?: AtrPreferences
  efficiencyRatio?: LineIndicatorPreferences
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
  onCreateDrawing: (tool: DrawingToolId, points: ChartDrawingPoint[], options?: TrendAlertOptions) => string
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
  liveBid,
  liveAsk,
  replayEnd,
  replaySeekRevision = null,
  replayFocusRevision = replaySeekRevision,
  replayAdvanceRevision = null,
  onReplayStep,
  onReplayTogglePlay,
  liveCandleJump,
  chartFollowMode = 'off',
  replayAnchor,
  fitContentKey,
  precision,
  theme,
  appearance,
  zoneStyle,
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
  sharedTimeline,
  onChangeVolumeAxis,
  onToggleVolumeLayer,
  rsi,
  ma,
  marketStructure,
  replayClosedBars,
  reactionBand,
  reactionQuoteGeneration,
  reactionHistoryGeneration,
  msv2Enabled,
  msv2AlertsAvailable = false,
  pctlSwingStrength,
  atr,
  efficiencyRatio,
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
  const { terminalId } = useBridgeConnection()
  const viewportSource = terminalId ? `${terminalId}:${clock.brokerId}` : clock.brokerId
  const macroEnabled = Boolean(macro?.enabled && supportsMacro(symbol ?? ''))
  const initialClock = useRef(clock)
  const initialAppearanceRef = useRef(appearance)
  const initialThemeRef = useRef(theme)
  const initialTimeDisplayRef = useRef(timeDisplay)
  const chartRef = useRef<IChartApi | null>(null)
  const seriesRef = useRef<ISeriesApi<'Candlestick', Time> | null>(null)
  const spreadLinesRef = useRef<[bid: IPriceLine, ask: IPriceLine] | null>(null)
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
    if (tickDeltaLabels) tickLabelsRef.current?.update(rows, bars, tickDeltaLabels, timeframeToSeconds(timeframe))
  }, [tickKey, tickDeltaLabels, bars, timeframe])
  const rsiPaneRef = useRef<ReturnType<typeof createRsiPane> | null>(null)
  const maOverlayRef = useRef<ReturnType<typeof createMaOverlay> | null>(null)
  const atrPaneRef = useRef<ReturnType<typeof createAtrPane> | null>(null)
  const efficiencyRatioPaneRef = useRef<ReturnType<typeof createEfficiencyRatioPane> | null>(null)
  const marketStructureRef = useRef<ReturnType<typeof createMarketStructureOverlay> | null>(null)
  const reactionBandRef = useRef<ReturnType<typeof createReactionBandOverlay> | null>(null)
  const msv2Ref = useRef<ReturnType<typeof createMsv2Overlay> | null>(null)
  const [msv2Lines, setMsv2Lines] = useState<Msv2Lines>()
  const msv2RescanFrame = useRef(0)
  const pctlRef = useRef<ReturnType<typeof createPctlOverlay> | null>(null)
  const macroPaneRef = useRef<ReturnType<typeof createMacroPane> | null>(null)
  const paneResizeRef = useRef<ReturnType<typeof createChartPaneResize> | null>(null)
  const futureTimelineRef = useRef<ReturnType<typeof createFutureTimeline> | null>(null)
  const priceSpaceRef = useRef<ReturnType<typeof createChartPriceSpace> | null>(null)
  const lastRefocusRequest = useRef(refocusRequest)
  const [chartApi, setChartApi] = useState<IChartApi | null>(null)
  const { rows: fixedMaRows, cutoff: fixedMaCutoff, from: fixedMaFrom, through: fixedMaThrough, chartStep: fixedMaStep,
    status: fixedMaStatus } = useFixedMaHistory(chartApi, symbol, timeframe, bars, ma, replayEnd)
  const [seriesApi, setSeriesApi] = useState<ISeriesApi<'Candlestick', Time> | null>(null)
  const fittedKeyRef = useRef<string | null>(null)
  const prevBarsRef = useRef<OhlcBar[]>([])
  const prevTimelineRef = useRef<SharedChartTimeline>([])
  const matchedGutterRef = useRef(0)
  const priceViewsRef = useRef<ReturnType<typeof createPriceViewportMemory> | null>(null)
  priceViewsRef.current ??= createPriceViewportMemory()
  const followAutoscaleRange = useRef<{ from: number; to: number } | null>(null)
  const historyPagingArmedRef = useRef(false)
  const restoreViewport = useRef(viewportMemory?.saved)
  const liveFollowingRef = useRef(true)
  const historyStateRef = useRef({ hasOlderData, isLoadingOlderData })
  const requestOlderDataRef = useRef(onRequestOlderData)
  const dateWindowRef = useRef<ChartDateWindow | null>(null)
  const matchedPriceRef = useRef<MatchedPrice | null>(null)
  const previousStepRef = useRef(timeframeToSeconds(timeframe))
  const viewportBrokerRef = useRef(viewportSource)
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
  const updateRightGutter = useCallback(() => {
    const chart = chartRef.current
    const minimumWidth = Math.max(matchedGutterRef.current, volumePaneRef.current ? 80 : 0)
    if (chart && minimumWidth !== (chart.options().rightPriceScale.minimumWidth ?? 0))
      chart.applyOptions({ rightPriceScale: { minimumWidth } })
  }, [])
  const updateAxisYear = useCallback((range: { from: number; to: number } | null) => {
    const label = axisYearRef.current
    if (!label) return
    const candles = prevTimelineRef.current
    const latest = prevBarsRef.current.at(-1)
    const lastPriceSlot = latest ? drawingTimeToLogical(latest.time, candles, previousStepRef.current) : null
    // Blank future slots only determine the year when the view is wholly in the future.
    const rightEdge = range && lastPriceSlot !== null && range.from <= lastPriceSlot
      ? Math.min(range.to, lastPriceSlot) : range?.to ?? candles.length - 1
    const right = Math.max(0, Math.floor(rightEdge))
    const time = drawingLogicalToTime(right, candles, previousStepRef.current)
    const horizon = futureTimelineRef.current?.endTime() ?? candles.at(-1)?.time
    const { clock, timeDisplay } = axisClockRef.current
    const year = time !== null && horizon !== undefined
      ? formatChartTick(Math.min(time, horizon) as OhlcBar['time'], TickMarkType.Year, timeDisplay, clock) : ''
    if (label.textContent !== year) label.textContent = year
  }, [])
  const setLogicalRange = useCallback((range: { from: number; to: number }) => {
    const scale = chartRef.current?.timeScale()
    if (!scale) return
    requestedLogicalRangeRef.current = range
    futureTimelineRef.current?.ensureAhead(range.to - (prevTimelineRef.current.length - 1))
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
  const refocusChart = useCallback((resetZoom = false) => {
    const chart = chartRef.current, candles = prevBarsRef.current
    const last = candles.at(-1)
    if (!chart || !last) return false
    const range = readLogicalRange()
    const width = chart.timeScale().width?.() || containerRef.current?.clientWidth || 0
    const span = resetZoom && width > 0
      ? Math.max(1, width / prevBarSpacingRef.current - 1)
      : range ? range.to - range.from : candles.length + 7
    const to = (drawingTimeToLogical(last.time, prevTimelineRef.current, previousStepRef.current) ?? candles.length - 1) + 8
    applyingDataRef.current = true
    try {
      matchedPriceRef.current = null
      pendingWindowRef.current = false; dateWindowRef.current = null
      historyPagingArmedRef.current = false
      liveFollowingRef.current = true
      setMissingViewportHistory(false)
      if (!resetZoom) chart.priceScale('right').applyOptions({ autoScale: true })
      setLogicalRange({ from: to - span, to })
    } finally { applyingDataRef.current = false }
    return true
  }, [readLogicalRange, setLogicalRange])
  const rememberUserRange = useCallback((range: { from: number; to: number }) => {
    matchedPriceRef.current = null
    dateWindowRef.current = captureDateWindow(range, prevTimelineRef.current, previousStepRef.current)
    const viewport = dateWindowRef.current, indicator = msv2Ref.current
    if (viewport && indicator?.isVisible()) {
      const key = fittedKeyRef.current, broker = viewportBrokerRef.current
      if (msv2RescanFrame.current) window.cancelAnimationFrame(msv2RescanFrame.current)
      msv2RescanFrame.current = window.requestAnimationFrame(() => {
        msv2RescanFrame.current = 0
        if (fittedKeyRef.current === key && viewportBrokerRef.current === broker && indicator.isVisible()) indicator.rescan(viewport)
      })
    } else if (viewport) indicator?.rescan(viewport)
    pendingWindowRef.current = false
    setMissingViewportHistory(false)
    const history = historyStateRef.current
    const first = prevBarsRef.current[0]
    const firstSlot = first && drawingTimeToLogical(first.time, prevTimelineRef.current, previousStepRef.current)
    if (firstSlot != null && range.from < firstSlot + 100 && history.hasOlderData && !history.isLoadingOlderData) requestOlderDataRef.current()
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
    prevTimelineRef.current = []
    matchedGutterRef.current = 0
    requestedLogicalRangeRef.current = null
    const series = chart.addSeries(CandlestickSeries, {
      upColor: initialAppearance.upCandleColor,
      downColor: initialAppearance.downCandleColor,
      borderUpColor: initialAppearance.upCandleColor,
      borderDownColor: initialAppearance.downCandleColor,
      wickUpColor: initialAppearance.upCandleColor,
      wickDownColor: initialAppearance.downCandleColor,
      priceLineColor: chartPriceLineColor(initialAppearance, initialThemeRef.current, 'close'),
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
    maOverlayRef.current = createMaOverlay(chart)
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

    const onTimeAxis = ({ clientX, clientY }: { clientX: number; clientY: number }) => {
      const scale = chart.timeScale()
      const height = scale.height?.() ?? 0
      const leftGutter = chart.priceScale('left').width?.() ?? 0
      const bounds = container.getBoundingClientRect()
      const x = clientX - bounds.left - leftGutter
      return height > 0 && clientY >= bounds.bottom - height && clientY < bounds.bottom
        && x >= 0 && x < (scale.width?.() ?? 0)
    }
    let touchStart: Touch | undefined
    let lastTap: { point: Touch; at: number } | undefined
    let lastTouchReset = -Infinity
    const tapDistance = (a: Touch, b: Touch) => Math.abs(a.clientX - b.clientX) + Math.abs(a.clientY - b.clientY)
    const handleTouchStart = (event: TouchEvent) => {
      const point = event.touches[0]
      touchStart = event.touches.length === 1 && onTimeAxis(point) ? point : undefined
      if (!touchStart) lastTap = undefined
    }
    const handleTouchEnd = (event: TouchEvent) => {
      const start = touchStart
      touchStart = undefined
      const point = event.changedTouches[0]
      if (!start || !point || event.touches.length || tapDistance(start, point) > 10 || !onTimeAxis(point)) {
        lastTap = undefined
        return
      }
      const at = performance.now()
      if (lastTap && at - lastTap.at < 500 && tapDistance(lastTap.point, point) < 30) {
        lastTap = undefined
        if (refocusChart(true)) lastTouchReset = at
      } else lastTap = { point, at }
    }
    const handleTouchCancel = () => { touchStart = undefined; lastTap = undefined }
    const handleDoubleClick = (event: MouseEvent) => {
      if (event.button !== 0 || !onTimeAxis(event) || performance.now() - lastTouchReset < 500) return
      refocusChart(true)
    }
    container.addEventListener('dblclick', handleDoubleClick)
    container.addEventListener('touchstart', handleTouchStart, { passive: true, capture: true })
    container.addEventListener('touchend', handleTouchEnd, { passive: true, capture: true })
    container.addEventListener('touchcancel', handleTouchCancel, true)

    let futureFrame = 0
    const futureSlots = (range: { from: number; to: number }) => range.to - (prevTimelineRef.current.length - 1) + Math.max(64, (range.to - range.from) / 2)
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
      if (msv2RescanFrame.current) window.cancelAnimationFrame(msv2RescanFrame.current)
      msv2RescanFrame.current = 0
      const last = prevBarsRef.current.at(-1)?.time
      followAutoscaleRange.current = null
      const key = fittedKeyRef.current
      if (viewportMemory && key && last !== undefined && lastReplaySeek.current === null) {
        const prices = chart.priceScale('right')
        viewportMemory.saved = { broker: viewportBrokerRef.current, key, last, following: liveFollowingRef.current,
          dates: dateWindowRef.current ?? captureDateWindow(readLogicalRange(), prevTimelineRef.current, previousStepRef.current),
          prices: prices.options().autoScale ? null : prices.getVisibleRange() }
      }
      container.removeEventListener('wheel', handleWheel, true)
      container.removeEventListener('dblclick', handleDoubleClick)
      container.removeEventListener('touchstart', handleTouchStart, true)
      container.removeEventListener('touchend', handleTouchEnd, true)
      container.removeEventListener('touchcancel', handleTouchCancel, true)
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
      efficiencyRatioPaneRef.current?.destroy()
      efficiencyRatioPaneRef.current = null
      marketStructureRef.current?.destroy()
      marketStructureRef.current = null
      reactionBandRef.current?.destroy()
      reactionBandRef.current = null
      msv2Ref.current?.destroy()
      msv2Ref.current = null
      pctlRef.current?.destroy()
      pctlRef.current = null
      sessionBreaksRef.current?.destroy()
      sessionBreaksRef.current = null
      tickLabelsRef.current?.destroy()
      tickLabelsRef.current = null
      spreadLinesRef.current?.forEach(line => priceSpace.overlaySeries.removePriceLine(line))
      spreadLinesRef.current = null
      priceSpaceRef.current?.destroy()
      priceSpaceRef.current = null
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(handleLogicalRangeChange)
      seriesRef.current = null
      dailyCloseSeriesRef.current = null
      futureTimelineRef.current = null
      chartRef.current = null
      maOverlayRef.current = null
      requestedLogicalRangeRef.current = null
      setChartApi(null)
      setSeriesApi(null)
      setChartDrawingTimeline(chart)
      chart.remove()
    }
  }, [rememberUserRange, updateAxisYear, readLogicalRange, refocusChart, setLogicalRange, viewportMemory])

  useEffect(() => {
    const chart = chartApi
    if (!chart || !seriesApi || !onSessionCursor) return
    const scale = chart.timeScale()
    let last: number | null = null
    const hover = (event: MouseEventParams<Time>) => {
      const { point, paneIndex } = event
      const isPricePane = point && (paneIndex == null || paneIndex === 0) && point.x >= 0 && point.x < scale.width() &&
        point.y >= 0 && point.y < chart.paneSize(0).height
      const time = isPricePane ? event.time ?? scale.coordinateToTime(point.x) : null
      const now = typeof time === 'number' ? chartClockToUtc(time * 1000, clock) : null
      if (now !== last) { last = now; onSessionCursor?.(now) }
    }
    chartApi.subscribeCrosshairMove(hover)
    return () => { chartApi.unsubscribeCrosshairMove(hover); onSessionCursor(null) }
  }, [chartApi, seriesApi, clock, fitContentKey, onSessionCursor])

  useLayoutEffect(() => {
    if (!chartApi || !seriesApi) return
    if (appearance.showSessionBreaks && timeframe !== 'D1') {
      sessionBreaksRef.current ??= createSessionBreaks(chartApi, seriesApi, () => futureTimelineRef.current?.endTime())
      sessionBreaksRef.current.update(bars, timeframe, clock, appearance.sessionBreakSessions, appearance.sessionBreakColors)
    } else {
      sessionBreaksRef.current?.destroy()
      sessionBreaksRef.current = null
    }
  }, [chartApi, seriesApi, bars, timeframe, clock, appearance.showSessionBreaks, appearance.sessionBreakSessions, appearance.sessionBreakColors])

  useLayoutEffect(() => {
    if (!chartApi || !seriesApi) return
    if (tickDeltaActive && tickDeltaLabels && tickLabelDisplay) {
      tickLabelsRef.current ??= createTickDeltaLabels(chartApi, seriesApi)
      const snapshot = tickRowsRef.current
      tickLabelsRef.current.update(snapshot?.key === tickKey ? snapshot.rows : new Map(), bars, tickDeltaLabels, timeframeToSeconds(timeframe))
    } else {
      tickLabelsRef.current?.destroy()
      tickLabelsRef.current = null
    }
  }, [chartApi, seriesApi, bars, timeframe, tickKey, tickLabelDisplay, tickDeltaLabels, tickDeltaActive])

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
        dateWindowRef.current = captureDateWindow(range, prevTimelineRef.current, previousStepRef.current)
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
      priceLineColor: chartPriceLineColor(appearance, theme, 'close'),
    })

    if (!barSpacingChanged && currentLogicalRange) {
      try {
        setLogicalRange(currentLogicalRange)
      } catch {
        // Ignored if range cannot be set in current state
      }
    }
  }, [appearance, theme, timeDisplay, clock, readLogicalRange, setLogicalRange, updateAxisYear])

  const bidLineColor = chartPriceLineColor(appearance, theme, 'bid')
  const askLineColor = chartPriceLineColor(appearance, theme, 'ask')
  const showSpread = bars.length > 0 && liveBid !== undefined && liveAsk !== undefined &&
    Number.isFinite(liveBid) && Number.isFinite(liveAsk) && liveBid > 0 && liveAsk >= liveBid
  useLayoutEffect(() => {
    if (!seriesApi || seriesApi !== seriesRef.current) return
    const lines = spreadLinesRef.current
    if (!showSpread) {
      if (lines) {
        lines.forEach(line => seriesApi.removePriceLine(line))
        spreadLinesRef.current = null
        seriesApi.applyOptions({ priceLineVisible: true, lastValueVisible: true })
      }
      return
    }
    const bid = { price: liveBid, color: bidLineColor }
    const ask = { price: liveAsk, color: askLineColor }
    if (lines) {
      lines[0].applyOptions(bid)
      lines[1].applyOptions(ask)
    } else {
      seriesApi.applyOptions({ priceLineVisible: false, lastValueVisible: false })
      spreadLinesRef.current = [
        seriesApi.createPriceLine({ ...bid, title: 'Bid', lineWidth: 1, lineStyle: LineStyle.Solid }),
        seriesApi.createPriceLine({ ...ask, title: 'Ask', lineWidth: 1, lineStyle: LineStyle.Dotted }),
      ]
    }
  }, [seriesApi, showSpread, liveBid, liveAsk, bidLineColor, askLineColor])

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
    const priceScale = chart.priceScale('right')
    if (followAutoscaleRange.current) {
      const lastFollowRange = followAutoscaleRange.current
      const current = priceScale.getVisibleRange()
      // A separate price pan, zoom, or reset takes ownership of the range.
      if (priceScale.options().autoScale || current?.from !== lastFollowRange.from || current.to !== lastFollowRange.to)
        followAutoscaleRange.current = null
      else if (chartFollowMode !== 'both') {
        followAutoscaleRange.current = null
        priceScale.applyOptions({ autoScale: true })
      }
    }
    const queuedMatch = matchedPriceRef.current
    if (queuedMatch) {
      if (queuedMatch.broker !== viewportSource || (fitContentKey !== queuedMatch.key && fitContentKey !== queuedMatch.previousKey))
        matchedPriceRef.current = null
      else if (fitContentKey === queuedMatch.key) queuedMatch.previousKey = fitContentKey
    }
    const instrument = symbol ?? fitContentKey.slice(0, fitContentKey.lastIndexOf(':'))
    priceViewsRef.current?.switchScope(`${viewportSource}:${fitContentKey}`, `${viewportSource}:${instrument}`, viewportSource,
      priceScale.getVisibleRange())
    const step = timeframeToSeconds(timeframe)
    const brokerChanged = viewportBrokerRef.current !== viewportSource
    if (brokerChanged) {
      liveFollowingRef.current = true
      viewportBrokerRef.current = viewportSource
      dateWindowRef.current = null
      pendingWindowRef.current = false
      lastHistoryAttemptRef.current = null
      fittedKeyRef.current = null
      setMissingViewportHistory(false)
    } else if (!dateWindowRef.current && prevTimelineRef.current.length) {
      // Capture the initial view once. Only user navigation or live following
      // can replace it; a higher timeframe's minimum zoom is not a new choice.
      dateWindowRef.current = captureDateWindow(previousRange, prevTimelineRef.current, previousStepRef.current) ?? dateWindowRef.current
    }
    const prevBars = prevBarsRef.current
    const previousTimeline = prevTimelineRef.current
    const timeline = sharedTimeline ?? bars
    const timelineChanged = timeline !== previousTimeline && (timeline !== bars || previousTimeline !== prevBars)
    setChartDrawingTimeline(chart, sharedTimeline)
    if (!sharedTimeline && matchedGutterRef.current) {
      matchedGutterRef.current = 0
      updateRightGutter()
    }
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
    if (isNewKey || replayRefocused) followAutoscaleRange.current = null
    const previousLast = prevBars.at(-1)
    const last = bars.at(-1)
    const canFollow = !replayRefocused && !isNewKey && !pendingWindowRef.current
    const newCandle = canFollow && (replayEnd == null ? !replaySeeked : replayAdvanced) && previousLast && last && last.time > previousLast.time
    const scrollForward = newCandle && chartFollowMode !== 'off'
    const followPrice = chartFollowMode === 'both' && canFollow && previousLast && last &&
      (newCandle || (!replaySeeked && last.time === previousLast.time))
    const priceDelta = followPrice ? last.close - previousLast.close : 0
    const suspendAutoscale = followPrice && priceScale.options().autoScale
    // Read before applying candle data so native autoscale cannot move the anchor first.
    const visiblePrices = followPrice && (priceDelta !== 0 || suspendAutoscale) ? priceScale.getVisibleRange() : null
    const followedPrices = visiblePrices && translatePriceRange(visiblePrices, priceDelta)
    const priceDataChanged = isNewKey || timelineChanged || bars !== prevBars || Boolean(dailyCloseSeriesRef.current) !== hasDailyCloseHistory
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
      if (!bars.length && !sharedTimeline?.length) {
        priceSpaceRef.current?.sync(bars, true, precision)
        volumePaneRef.current?.clearData()
        tickPaneRef.current?.clearData()
        rsiPaneRef.current?.clearData()
        maOverlayRef.current?.clearData()
        atrPaneRef.current?.clearData()
        efficiencyRatioPaneRef.current?.clearData()
        macroPaneRef.current?.clearData()
        series.setData([])
        futureTimelineRef.current?.clear()
        prevBarsRef.current = []
        prevTimelineRef.current = []
        fittedKeyRef.current = null
        return
      }
      let replaced = false
      const changedBarStart = priceDataChanged && !isNewKey ? changedRecentBarStart(bars, prevBars) : null
      const priceData = () => sharedTimeline ? candlesOnSharedTimeline(sharedTimeline, bars, hasDailyCloseHistory) :
        hasDailyCloseHistory ? bars.map(bar => bar.closeOnly ? { time: bar.time } : bar) : bars
      if (isNewKey) {
        macroPaneRef.current?.clearData()
        volumePaneRef.current?.clearData()
        tickPaneRef.current?.clearData()
        rsiPaneRef.current?.clearData()
        maOverlayRef.current?.clearData()
        atrPaneRef.current?.clearData()
        efficiencyRatioPaneRef.current?.clearData()
        replaced = true
        lastHistoryAttemptRef.current = null
        series.setData(priceData())
        chart.priceScale('right').applyOptions({ autoScale: true })
        onDataApplied(bars.length)
      } else if (priceDataChanged && !timelineChanged && prevBars.length && bars[0]?.time === prevBars[0]?.time &&
        (!sharedTimeline || bars.at(-1)?.time === sharedTimeline.at(-1)?.time) &&
        bars[prevBars.length - 1]?.time === prevBars.at(-1)?.time &&
        changedBarStart !== null && changedBarStart >= prevBars.length - 1) {
        for (let i = changedBarStart; i < bars.length; i++) {
          const bar = bars[i]
          series.update(hasDailyCloseHistory && bar.closeOnly ? { time: bar.time } : bar)
        }
      } else if (priceDataChanged) {
        if (bars.length < prevBars.length || replaySeeked) maOverlayRef.current?.clearData()
        replaced = true
        series.setData(priceData())
      }
      priceSpaceRef.current?.sync(bars, isNewKey, precision, timeline, step)
      const timelineModeChanged = Boolean(sharedTimeline) !== (previousTimeline !== prevBars && previousTimeline.length > 0)
      const futureReplaced = futureTimelineRef.current?.sync(timeline, step, isNewKey || timelineModeChanged, replaced)
      fittedKeyRef.current = fitContentKey
      prevBarsRef.current = bars
      prevTimelineRef.current = timeline
      previousStepRef.current = step
      if (isNewKey && bars.length) {
        const last = bars.at(-1)!
        const saved = restoreViewport.current
        restoreViewport.current = undefined
        const restored = saved?.key === fitContentKey && saved.broker === viewportSource && !replayRefocused ? saved : undefined
        if (restored && !pendingWindowRef.current) {
          const advance = restored.following ? Math.max(0, last.time - restored.last) : 0
          dateWindowRef.current = restored.dates && { from: restored.dates.from + advance, to: restored.dates.to + advance }
          liveFollowingRef.current = restored.following
        }
        const savedPriceRange = restored ? restored.prices : priceViewsRef.current?.restore(last.close, precision)
        if (savedPriceRange) chart.priceScale('right').setVisibleRange(savedPriceRange)
      }
      if (bars.length) priceViewsRef.current?.updateReference(bars.at(-1)!.close)
      // Start at recent candles using the configured pixel spacing. Fitting all
      // loaded history shrinks candles after a browser refresh; the hidden future
      // horizon must never determine the startup viewport either.
      if (isNewKey && !dateWindowRef.current) {
        const width = chart.timeScale().width?.() || containerRef.current?.clientWidth || 0
        const span = width > 0 ? width / prevBarSpacingRef.current : Math.min(120, bars.length + 7)
        const to = timeline.length - 1 + 8
        setLogicalRange({ from: Math.max(0, to - span), to })
      }
      if (replayRefocused) {
        const span = previousRange ? previousRange.to - previousRange.from : Math.min(120, bars.length + 7)
        const last = bars.at(-1)?.time
        const to = (last !== undefined ? drawingTimeToLogical(last, timeline, step) ?? timeline.length - 1 : timeline.length - 1) + 8
        chart.priceScale('right').applyOptions({ autoScale: true })
        setLogicalRange({ from: to - span, to })
      }
      const window = dateWindowRef.current
      const previousLastSlot = previousLast ? drawingTimeToLogical(previousLast.time, previousTimeline, step) : null
      const followingView = newCandle && (sharedTimeline || (replayAdvanced && bars.length > prevBars.length + 1)) &&
        liveFollowingRef.current && previousRange &&
        previousLastSlot !== null && previousRange.from <= previousLastSlot && previousRange.to >= previousLastSlot
      if ((scrollForward || followingView) && previousRange) {
        // A response can include backfill or multiple new candles. Translate by
        // the latest candle's change in logical index so it keeps its screen position.
        const oldIndex = previousLastSlot ?? prevBars.length - 1
        const newIndex = drawingTimeToLogical(last.time, timeline, step) ?? bars.length - 1
        const shift = newIndex - oldIndex
        const range = { from: previousRange.from + shift, to: previousRange.to + shift }
        if (scrollForward) liveFollowingRef.current = false
        dateWindowRef.current = window ? advanceDateWindow(window, previousTimeline, timeline, step, shift) : captureDateWindow(range, timeline, step)
        setLogicalRange(range)
      } else if (replaySeeked && !replayRefocused && previousRange && !timelineChanged) setLogicalRange(previousRange)
      else if (window && (replaced || futureReplaced || pendingWindowRef.current || timelineChanged)) {
        const range = projectDateWindow(window, timeline, step)
        if (range) setLogicalRange(range)
        pendingWindowRef.current = Boolean(bars.length && (dateWindowRef.current ?? window).from < bars[0].time - step / 2)
        setMissingViewportHistory(pendingWindowRef.current)
      }
      // The hidden horizon is the library's last point. Follow new live or
      // replay candles while the latest candle is in view and the user has not panned.
      if (!sharedTimeline && !scrollForward && !replaySeeked && liveFollowingRef.current && !isNewKey && !replaced && bars.length === prevBars.length + 1 && previousRange &&
        previousRange.from <= prevBars.length - 1 && previousRange.to >= prevBars.length - 1) {
        const followingRange = { from: previousRange.from + 1, to: previousRange.to + 1 }
        dateWindowRef.current = window ? advanceDateWindow(window, prevBars, bars, step) : captureDateWindow(followingRange, bars, step)
        setLogicalRange(followingRange)
      }
      if (followedPrices) {
        priceScale.setVisibleRange(followedPrices)
        if (suspendAutoscale || followAutoscaleRange.current) followAutoscaleRange.current = followedPrices
      }
      applyMatchedPrice()
    } finally {
      applyingDataRef.current = false
      updateAxisYear(readLogicalRange())
    }
  }, [bars, sharedTimeline, hasDailyCloseHistory, fitContentKey, symbol, onDataApplied, precision, timeframe, viewportSource, readLogicalRange, setLogicalRange, updateRightGutter,
    replaySeekRevision, replayFocusRevision, replayAdvanceRevision, replayEnd, chartFollowMode, applyMatchedPrice, updateAxisYear])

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
    marketStructureRef.current.sync(replayClosedBars ?? candles, marketStructure,
      replayClosedBars !== undefined || replayEnd != null)
  }, [candles, marketStructure, replayClosedBars, replayEnd])

  const indicatorReplaying = replayEnd != null
  const reactionHistory = useReactionHistory(symbol ?? '', reactionBand?.enabled ? reactionHistoryGeneration : undefined,
    clock.brokerOffsetSeconds, replayEnd ?? null, reactionBand?.historyDays ?? 730, terminalId)
  const reactionQuotes = useReactionQuotes(Boolean(reactionBand?.enabled && reactionQuoteGeneration !== undefined),
    symbol ?? '', reactionQuoteGeneration ?? 0, clock.brokerOffsetSeconds, replayEnd ?? null, candles.at(-1)?.time, terminalId)
  useLayoutEffect(() => {
    const chart = chartRef.current
    const series = seriesRef.current
    if (!chart || !series) return
    if (!reactionBand?.enabled) {
      reactionBandRef.current?.destroy()
      reactionBandRef.current = null
      return
    }
    const step = timeframeToSeconds(timeframe)
    const cutoff = replayEnd ?? Date.now() / 1000 + clock.brokerOffsetSeconds
    const last = candles.at(-1)
    const inclusive = replayEnd == null || (last !== undefined && last.time + step > replayEnd)
    reactionBandRef.current ??= createReactionBandOverlay(chart, series)
    reactionBandRef.current.sync({ bars: reactionHistory ?? [], historyStep: reactionHistoryStep,
      timeline: prevTimelineRef.current, step, cutoff, inclusive, tape: reactionHistory ? reactionQuotes : undefined,
      scope: `${clock.brokerId}:${symbol}:${reactionHistoryGeneration}:${indicatorReplaying}` }, reactionBand, 10 ** -precision)
  }, [bars, sharedTimeline, candles, reactionBand, replayEnd, indicatorReplaying, reactionHistory, reactionHistoryGeneration,
    reactionQuotes, precision, timeframe, clock.brokerOffsetSeconds, clock.brokerId, symbol])

  useLayoutEffect(() => {
    const chart = chartRef.current
    const series = seriesRef.current
    if (!chart || !series || (!msv2Enabled && !msv2Ref.current)) return
    msv2Ref.current ??= createMsv2Overlay(chart, series, setMsv2Lines)
    msv2Ref.current.sync(bars, `${clock.brokerId}:${fitContentKey}`, precision, indicatorReplaying, theme,
      () => captureDateWindow(readLogicalRange(), prevTimelineRef.current, timeframeToSeconds(timeframe)), Boolean(msv2Enabled))
  }, [bars, msv2Enabled, clock.brokerId, fitContentKey, precision, indicatorReplaying, theme, readLogicalRange, timeframe])

  useLayoutEffect(() => {
    const chart = chartRef.current
    const series = seriesRef.current
    if (!chart || !series) return
    if (pctlSwingStrength === undefined) {
      pctlRef.current?.destroy()
      pctlRef.current = null
      return
    }
    pctlRef.current ??= createPctlOverlay(chart, series)
    pctlRef.current.sync(bars, pctlSwingStrength, precision, indicatorReplaying, theme)
  }, [bars, pctlSwingStrength, precision, indicatorReplaying, theme])

  // Apply indicator data after price data/viewport restoration. Scope changes
  // clear the old indicator above before replacing candles to avoid mixing two
  // symbol/timeframe timelines during restoration.
  useLayoutEffect(() => {
    if (!chartApi || chartApi !== chartRef.current) return
    maOverlayRef.current?.sync(bars, ma, `${clock.brokerId}:${fitContentKey}`,
      { rows: fixedMaRows, cutoff: fixedMaCutoff, from: fixedMaFrom, through: fixedMaThrough, chartStep: fixedMaStep })
  }, [chartApi, bars, ma, clock.brokerId, fitContentKey, fixedMaRows, fixedMaCutoff, fixedMaFrom, fixedMaThrough, fixedMaStep])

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
    if (!chart || (!efficiencyRatio?.enabled && !efficiencyRatioPaneRef.current)) return
    const changingPane = Boolean(efficiencyRatio?.enabled) !== Boolean(efficiencyRatioPaneRef.current)
    const range = changingPane || requestedLogicalRangeRef.current ? readLogicalRange() : null
    applyingDataRef.current = true
    try {
      if (!efficiencyRatio?.enabled) {
        efficiencyRatioPaneRef.current?.destroy(); efficiencyRatioPaneRef.current = null
      } else {
        efficiencyRatioPaneRef.current ??= createEfficiencyRatioPane(chart)
        efficiencyRatioPaneRef.current.sync(candles, `${clock.brokerId}:${fitContentKey}`, efficiencyRatio, futureTimelineRef.current?.endTime(), 2)
      }
      if (range) setLogicalRange(range)
    } finally { applyingDataRef.current = false }
  }, [efficiencyRatio, candles, fitContentKey, clock.brokerId, readLogicalRange, setLogicalRange])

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
      }
      updateRightGutter()
      if (volume?.enabled) {
        volumePaneRef.current?.sync(bars, `${clock.brokerId}:${fitContentKey}`, volume, clock, timeframeToSeconds(timeframe), {
          changeAxis: target => onChangeVolumeAxis?.(target),
          toggleLayer: layer => onToggleVolumeLayer?.(layer),
        })
      }
      if (range) setLogicalRange(range)
    } finally { applyingDataRef.current = false }
  }, [volume, bars, fitContentKey, clock, timeframe, onChangeVolumeAxis, onToggleVolumeLayer, readLogicalRange, setLogicalRange, updateRightGutter])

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
    const timeline = prevTimelineRef.current
    const last = timeline.at(-1)
    if (!range || !last) return
    const horizon = futureTimelineRef.current?.limitTime() ?? last.time
    const lastSlot = timeline.length - 1 + (horizon - last.time) / previousStepRef.current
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
    const timeAxisHeight = chartRef.current?.timeScale().height?.() ?? 0
    if (timeAxisHeight > 0 && event.clientY >= rect.bottom - timeAxisHeight) return
    const leftWidth = chartRef.current?.options().leftPriceScale.visible ? chartRef.current.priceScale('left').width() : 0
    if (event.clientX < rect.left + leftWidth) return
    const paneHeight = (efficiencyRatio?.enabled || atr?.enabled || rsi?.enabled || volume?.enabled || tickDeltaEnabled || macroEnabled) ? chartRef.current?.paneSize(0).height : undefined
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
    if (!refocusRequest || lastRefocusRequest.current === refocusRequest) return
    stopPanRef.current?.()
    if (refocusChart()) lastRefocusRequest.current = refocusRequest
  }, [refocusRequest, bars, refocusChart])

  const entryPriceFitFrame = useRef<number | null>(null)
  const cancelEntryPriceFit = useCallback(() => {
    if (entryPriceFitFrame.current !== null) window.cancelAnimationFrame(entryPriceFitFrame.current)
    entryPriceFitFrame.current = null
  }, [])
  useLayoutEffect(() => cancelEntryPriceFit, [cancelEntryPriceFit, fitContentKey, clock.brokerId])

  useImperativeHandle(timeViewportRef, () => ({
    readView() {
      const candles = prevBarsRef.current, step = previousStepRef.current
      const dates = captureDateWindow(readLogicalRange(), prevTimelineRef.current, step)
      if (!dates) return null
      const closedThrough = replayEnd ?? Date.now() / 1000 + clock.brokerOffsetSeconds
      const through = Math.min(dates.to, closedThrough)
      const anchor = closedCandleInWindow(candles, step, dates.from, through)
      const chart = chartRef.current, series = seriesRef.current
      const range = chart?.priceScale('right').getVisibleRange()
      const priceViewport = chart && series && range
        ? readPriceViewport(range, chart.paneSize(0).height, price => series.priceToCoordinate(price)) : undefined
      return { dates, closedThrough, priceViewport, price: anchor && range ? { range, reference: anchor.close, closedAt: anchor.time + step } : undefined }
    },
    focusEntry(time, price, { defaultZoom = false, revealPrice = false } = {}) {
      const chart = chartRef.current
      const timeline = prevTimelineRef.current
      const step = previousStepRef.current
      if (!chart || !prevBarsRef.current.some(bar => bar.time === time && !bar.closeOnly)) return false
      const slot = drawingTimeToLogical(time, timeline, step)
      if (slot === null) return false
      const width = chart.timeScale().width?.() || containerRef.current?.clientWidth || 0
      const previous = defaultZoom ? null : readLogicalRange()
      const half = previous ? Math.max(1, (previous.to - previous.from) / 2)
        : defaultZoom && width > 0 ? Math.max(12, width / prevBarSpacingRef.current) / 2 : 30
      const range = { from: slot - half, to: slot + half }
      cancelEntryPriceFit()
      stopPanRef.current?.()
      matchedPriceRef.current = null
      historyPagingArmedRef.current = false
      liveFollowingRef.current = false
      pendingWindowRef.current = false
      dateWindowRef.current = captureDateWindow(range, timeline, step)
      setMissingViewportHistory(false)
      const scale = chart.priceScale('right')
      applyingDataRef.current = true
      try {
        if (defaultZoom) scale.applyOptions({ autoScale: true })
        else if (!scale.options().autoScale) {
          const prices = scale.getVisibleRange()
          if (prices) {
            const span = (prices.to - prices.from) / 2
            scale.setVisibleRange({ from: price - span, to: price + span })
          }
        }
        setLogicalRange(range)
      } finally { applyingDataRef.current = false }
      if (revealPrice) {
        // Fit against the candles in the new time range after the chart applies it.
        entryPriceFitFrame.current = window.requestAnimationFrame(() => {
          entryPriceFitFrame.current = null
          const prices = scale.getVisibleRange()
          const y = seriesRef.current?.priceToCoordinate(price)
          const height = chart.paneSize(0).height
          if (!prices || y == null || !Number.isFinite(y) || (y >= 20 && y <= height - 20)) return
          const from = Math.min(prices.from, price), to = Math.max(prices.to, price)
          const padding = (to - from) * 0.08
          if (Number.isFinite(padding) && padding > 0) scale.setVisibleRange({ from: from - padding, to: to + padding })
        })
      }
      return true
    },
    matchView({ dates, price }, targetTimeframe) {
      const instrument = fitContentKey.slice(0, fitContentKey.lastIndexOf(':')) || symbol
      const key = `${instrument}:${targetTimeframe}`
      const ready = fitContentKey === key && fittedKeyRef.current === key
      const candles = ready ? prevBarsRef.current : []
      const step = previousStepRef.current
      const range = projectDateWindow(dates, ready ? prevTimelineRef.current : [], step)
      stopPanRef.current?.()
      historyPagingArmedRef.current = false
      liveFollowingRef.current = false
      dateWindowRef.current = dates
      matchedPriceRef.current = price ? { price, from: dates.from, key, previousKey: fitContentKey, broker: viewportSource } : null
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
    readRightGutter() {
      return chartRef.current?.priceScale('right').width?.() ?? 0
    },
    applyMultiPaneView(dates, gutter, zoom, reference) {
      const chart = chartRef.current, series = seriesRef.current
      if (!chart || !series || !prevTimelineRef.current.length) return
      const scale = chart.priceScale('right')
      matchedGutterRef.current = gutter
      updateRightGutter()
      if (zoom && reference !== undefined) {
        const view = readPriceViewport(scale.getVisibleRange(), chart.paneSize(0).height, price => series.priceToCoordinate(price))
        const prices = view && projectMatchedPriceZoom(zoom, view, reference)
        if (prices) scale.setVisibleRange(prices)
      }
      const range = projectDateWindow(dates, prevTimelineRef.current, previousStepRef.current)
      dateWindowRef.current = dates
      liveFollowingRef.current = false
      if (range) setLogicalRange(range)
    },
  }), [fitContentKey, symbol, viewportSource, clock.brokerOffsetSeconds, replayEnd, readLogicalRange, applyMatchedPrice, requestViewportHistory,
    setLogicalRange, updateRightGutter, cancelEntryPriceFit])

  return (
    <div className="market-chart-host" data-replay-picking={replayAnchor?.onPick ? true : undefined} onPointerDownCapture={(event) => {
      if (chartRef.current && isChartPaneDivider(chartRef.current, event.target)) return
      const target = event.target as Element
      if (event.button === 0 && selectedDrawingId && !target.closest('.drawing-object, .drawing-text-foreign-object, .trade-level-handle, .price-alert-handle, [data-ledger-picking="true"]')) {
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
      <span ref={axisYearRef} className="chart-axis-year" title="Year of the rightmost candle or future date" />
      {msv2Enabled && <Msv2Toolbar lines={msv2Lines} drawings={drawings} timeframe={timeframe}
        precision={precision} alertsAvailable={msv2AlertsAvailable} onCreate={onCreateDrawing} />}
      {missingViewportHistory && bars.length > 0 && !isLoadingOlderData && <div className="chart-viewport-notice" role="status">
        <span>{hasOlderData ? 'Older history could not reach the selected dates.' : 'MT5 history does not cover the selected dates.'}</span>
        {hasOlderData && <button type="button" onClick={onRequestOlderData}>Retry history</button>}
      </div>}
      {fixedMaStatus && !missingViewportHistory && <div className="chart-viewport-notice" role="status">
        {fixedMaStatus === 'loading' ? 'Loading fixed-timeframe MA history…' : 'Waiting for fixed-timeframe MA history…'}
      </div>}
      {tickDelta && chartApi && <CandleActivityControls {...tickDelta} chart={chartApi} bars={bars} timeline={sharedTimeline} onPlot={plotTickDelta}
        legend={tickDeltaEnabled ? tickLegend : null} labelDisplay={tickLabelDisplay} key={tickKey} />}
      {chartApi && seriesApi && <PricePaneOverlays chartApi={chartApi} seriesApi={seriesApi} constrained={Boolean(efficiencyRatio?.enabled || atr?.enabled || rsi?.enabled || volume?.enabled || tickDeltaEnabled || macroEnabled)}>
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
          theme={theme}
          zoneStyle={zoneStyle}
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
