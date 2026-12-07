import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { applyColorTheme, readColorTheme, type ColorTheme } from '../../appearance/color-theme/color-theme-preference'
import { readTimeDisplayPreference, saveTimeDisplayPreference, timeDisplayLabel, type TimeDisplayPreference } from '../../appearance/time-display/time-display-preference'
import { useInspector } from '../../inspector'
import { cycleEventIconMode, readEventIconMode, saveEventIconMode } from '../../appearance/event-icons-visibility'
import { readDrawingToolbarVisible, saveDrawingToolbarVisible } from '../../market-data/chart-drawings/drawing-toolbar-visibility'
import type { ChartDrawingPoint } from '../../market-data/chart-drawings/chart-drawing-record'
import type { DrawingTimeline } from '../../market-data/chart-drawings/drawing-coordinates'
import { isPriceAlertTool, type DrawingToolId } from '../../market-data/chart-drawings/drawing-tool'
import { useChartDrawings } from '../../market-data/chart-drawings/use-chart-drawings'
import { readChartAppearance, saveChartAppearance, type ChartAppearance } from '../../market-data/chart-settings/chart-appearance-preference'
import type { ChartTimeframe } from '../../market-data/contracts/ChartTimeframe'
import { changeChartGroups, readChartGroups, saveChartGroups, type ChartSlot } from '../../market-data/candlestick-chart/chart-tabs'
import { useMt5MarketData } from '../../market-data/mt5-feed/use-mt5-market-data'
import { useBridgeConnection } from '../../system-connectivity/bridge-status/bridge-status-context'
import { useActivityActions } from '../../system-observability/activity-log/use-activity-log'
import { useTerminalChartOverlay } from '../chart-overlays/useTerminalChartOverlay'
import type { BottomDockWindow } from '../../workspace-docking/bottom-dock/bottom-dock-window'
import type { LeftDockTab } from '../../workspace-docking/left-dock/LeftDockPanel'
import { useBottomDockSize } from '../../workspace-docking/bottom-dock/useBottomDockSize'
import { useMarketWatchDock } from '../../workspace-docking/left-dock/useMarketWatchDock'
import { getPipMultiplier, type PlannedTradeState, type RegisteredTradeArrow, type TradePriceField } from '../../entry-trade/contracts/entry-trade-types'
import { tradeMetrics } from '../../entry-trade/dock/plan-math'
import { useRegisteredArrows } from '../../entry-trade/storage/use-registered-arrows'
import { usePriceAlerts } from '../../price-alerts/usePriceAlerts'
import { createTrendAlertScale, extendTrendAlertScale, type TrendAlertScale } from '../../price-alerts/trend-alert-scale'
import { trendAlertPoints, type TrendAlertOptions } from '../../price-alerts/trend-alert'
import { readTrendCandles } from '../../price-alerts/useTrendAlertCandles'
import { priceAlertDrawings } from '../../price-alerts/price-alert-drawings'
import { alertDateForRelease, type AlertFocus } from '../../alert/model/alert-focus'
import { useVolumePreferences } from '../../market-data/indicators/volume/useVolumePreferences'
import { useRsiPreferences } from '../../market-data/indicators/rsi/useRsiPreferences'
import { useAtrPreferences } from '../../market-data/indicators/atr/useAtrPreferences'
import { useMarketStructurePreferences } from '../../market-data/indicators/market-structure/useMarketStructurePreferences'
import { useMacroIndicator } from '../../market-data/indicators/macro/useMacroIndicator'
import type { DetailReading } from '../../currency-details/detail-model'
import type { MacroReading } from '../../market-data/indicators/macro/macro-data'

const emptyTradePlan: PlannedTradeState = { direction: 'waiting', entryPrice: null, tpPrice: null, slPrice: null, showOnChart: false }

export function useTerminalWorkspace() {
  const marketStructureState = useMarketStructurePreferences()
  const atrState = useAtrPreferences()
  const rsiState = useRsiPreferences()
  const volumeState = useVolumePreferences()
  const [chartGroups, changeTabs] = useReducer(changeChartGroups, undefined, readChartGroups)
  const chartTabs = chartGroups.groups.find(group => group.id === chartGroups.activeGroupId)!.charts
  const selectedTab = chartTabs.tabs.find(tab => tab.id === chartTabs.focused)
  const selectedSymbol = selectedTab?.symbol ?? ''
  const timeframe = selectedTab?.timeframe ?? 'H1'
  useEffect(() => saveChartGroups(chartGroups), [chartGroups])
  const [theme, setTheme] = useState<ColorTheme>(readColorTheme)
  const [chartAppearance, setChartAppearance] = useState<ChartAppearance>(readChartAppearance)
  const [timeDisplay, setTimeDisplay] = useState<TimeDisplayPreference>(readTimeDisplayPreference)
  const [activeDrawingTool, setActiveDrawingTool] = useState<DrawingToolId | null>(null)
  const [recentEventsOpen, setRecentEventsOpen] = useState(false)
  const [detailOpen, setDetailOpen] = useState(false)
  const [rankingOpen, setRankingOpen] = useState(false)
  const [newsOpen, setNewsOpen] = useState(false)
  const [inspectorFromLedger, setInspectorFromLedger] = useState(false)
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null)
  const [drawingToolbarVisible, setDrawingToolbarVisible] = useState<boolean>(readDrawingToolbarVisible)
  const [eventIconMode, setEventIconMode] = useState(readEventIconMode)
  useEffect(() => saveEventIconMode(eventIconMode), [eventIconMode])
  const cycleEventIcons = useCallback((direction: 1 | -1) => setEventIconMode(mode => cycleEventIconMode(mode, direction)), [])
  const specialActive = eventIconMode === 'special'
  const inspectorIconsVisible = eventIconMode === 'inspector' || eventIconMode === 'all' || specialActive
  const [bottomDockWindow, setBottomDockWindow] = useState<BottomDockWindow | null>(() => new URLSearchParams(window.location.search).get('events') === 'alarms' ? 'alert' : null)
  const [alertFocus, setAlertFocus] = useState<AlertFocus | null>(null)
  const dockSize = useBottomDockSize(bottomDockWindow)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const marketWatch = useMarketWatchDock()
  const [leftDockTab, setLeftDockTab] = useState<LeftDockTab>('market-watch')
  const { appendActivity } = useActivityActions()

  useEffect(() => {
    applyColorTheme(theme)
  }, [theme])

  useEffect(() => {
    document.documentElement.setAttribute('data-scrollbar', chartAppearance.scrollbarStyle ?? 'adaptive')
  }, [chartAppearance.scrollbarStyle])

  const bridge = useBridgeConnection()
  const mt5Connected = bridge.connected
  const marketData = useMt5MarketData(mt5Connected, bridge.generation, selectedSymbol, timeframe, bridge.brokerId, bridge.brokerOffsetSeconds,
    chartTabs, !marketWatch.collapsed && leftDockTab === 'market-watch')
  const activeSymbol = marketData.activeSymbol
  const bars = marketData.bars
  const brokerId = bridge.brokerId
  const quote = marketData.symbols.find((item) => item.symbol === activeSymbol) ?? null
  const macroState = useMacroIndicator(activeSymbol, brokerId)
  const alertChart = useMemo(() => marketData.chartStatus === 'live' ? { symbol: activeSymbol, timeframe, bars } : undefined,
    [marketData.chartStatus, activeSymbol, timeframe, bars])
  const priceAlerts = usePriceAlerts(brokerId, marketData.symbols, mt5Connected && marketData.marketWatchStatus === 'live', bridge.generation, alertChart)
  const addPriceAlert = priceAlerts.addAlert
  const enablePriceAlertSound = priceAlerts.enableSound
  const priceAlertSoundEnabled = priceAlerts.playSound
  const openMarketWatch = marketWatch.open
  const inspector = useInspector({ symbol: activeSymbol, bars, timeframe, timeDisplay,
    clockOffsetMs: 0, brokerId, eventIconsVisible: inspectorIconsVisible, specialActive,
    brokerOffsetSeconds: bridge.brokerOffsetSeconds, focusActive: bottomDockWindow === 'inspector' })
  const latestBarTime = bars.at(-1)?.time ?? 0
  const registeredArrows = useRegisteredArrows(activeSymbol, bottomDockWindow === 'entry-trade')
  const [tradePlans, setTradePlans] = useState<Record<string, PlannedTradeState>>({})
  const plannedTrade = tradePlans[activeSymbol] ?? emptyTradePlan
  const handlePlanChange = useCallback((plan: PlannedTradeState) => {
    setTradePlans(current => ({ ...current, [activeSymbol]: plan }))
  }, [activeSymbol])
  const {
    drawings: savedDrawings,
    drawingsBySymbol,
    pairDrawingCount,
    addDrawing,
    updateDrawingPoint: updateSavedPoint,
    updateDrawingPoints: updateSavedPoints,
    updateDrawingText,
    updatePositionWidth,
    deleteDrawing,
    clearPairDrawings,
  } = useChartDrawings(activeSymbol, timeframe)

  const [trendPreview, setTrendPreview] = useState<{ id: string; points: ChartDrawingPoint[]; scale?: TrendAlertScale } | null>(null)
  const pendingTrendEdit = useRef<AbortController | null>(null)
  const trendDrawings = useMemo(() => priceAlertDrawings(priceAlerts.brokerAlerts, activeSymbol, timeframe, trendPreview),
    [activeSymbol, priceAlerts.brokerAlerts, timeframe, trendPreview])
  const drawings = useMemo(() => trendDrawings.length ? [...savedDrawings, ...trendDrawings] : savedDrawings, [savedDrawings, trendDrawings])
  const { moveTrendAlert, setDraggingAlertId, deleteAlert } = priceAlerts
  const changeTrendDrag = useCallback((id: string | null) => {
    if (id === null && pendingTrendEdit.current) return
    pendingTrendEdit.current?.abort()
    pendingTrendEdit.current = null
    setTrendPreview(null)
    setDraggingAlertId(id)
  }, [setDraggingAlertId])
  useEffect(() => () => {
    if (!pendingTrendEdit.current) return
    pendingTrendEdit.current.abort()
    pendingTrendEdit.current = null
    setTrendPreview(null)
    setDraggingAlertId(null)
  }, [activeSymbol, timeframe, brokerId, bridge.generation, setDraggingAlertId])

  const updateDrawingPoints = useCallback((id: string, points: ChartDrawingPoint[], persist: boolean) => {
    const alert = priceAlerts.brokerAlerts.find(item => item.id === id && item.symbol === activeSymbol)
    if (!alert?.trend) { updateSavedPoints(id, points, persist); return }
    const trend = trendAlertPoints(points)
    if (!trend || alert.status === 'triggered') return
    const originalScale = alert.trendScale
    const stored = originalScale && originalScale.confirmedFrom === undefined
      ? { ...originalScale, confirmedFrom: Math.min(alert.trend[0].time, originalScale.confirmedThrough) } : originalScale
    const sourceBars = alertChart?.timeframe === stored?.timeframe ? alertChart?.bars : undefined
    const scale = stored && sourceBars ? extendTrendAlertScale(stored, sourceBars) : stored
    if (!persist) { setTrendPreview({ id, points, scale }); return }
    const start = trend[0].time
    if (!scale || start >= Math.min(scale.confirmedFrom ?? alert.trend[0].time, alert.trend[0].time)) {
      moveTrendAlert(id, points, scale)
      return
    }
    const rebuild = (reference: DrawingTimeline | undefined) => reference && (reference[0]?.time ?? Infinity) <= start
      && (reference.at(-1)?.time ?? -Infinity) >= scale.confirmedThrough
      ? createTrendAlertScale(scale.timeframe, reference, start) : undefined
    const local = rebuild(sourceBars)
    if (local) { moveTrendAlert(id, points, local); return }

    // The drag uses the visible chart, but the alert needs the gap history from
    // its own timeframe before an earlier endpoint can be committed.
    const abort = new AbortController()
    pendingTrendEdit.current?.abort()
    pendingTrendEdit.current = abort
    setTrendPreview({ id, points, scale })
    void readTrendCandles({ symbol: activeSymbol, timeframe: scale.timeframe, through: start,
      time: scale.confirmedThrough, synthetic: quote?.synthetic === true }, bridge.generation, abort.signal).then(chart => {
      if (abort.signal.aborted) return
      const rebuilt = rebuild(chart?.bars)
      if (!rebuilt) throw new Error(`The broker did not return enough ${scale.timeframe} history for the new endpoint.`)
      moveTrendAlert(id, points, rebuilt)
    }).catch(error => {
      if (!abort.signal.aborted) appendActivity('Drawing', 'Trend price alert edit not saved',
        error instanceof Error ? error.message : 'Reference candles are unavailable.', { severity: 'warning' })
    }).finally(() => {
      if (pendingTrendEdit.current !== abort) return
      pendingTrendEdit.current = null
      setTrendPreview(null)
      setDraggingAlertId(null)
    })
  }, [priceAlerts.brokerAlerts, activeSymbol, alertChart, moveTrendAlert, updateSavedPoints, quote?.synthetic, bridge.generation, appendActivity, setDraggingAlertId])
  const updateDrawingPoint = useCallback((id: string, index: number, point: ChartDrawingPoint, persist: boolean) => {
    const trend = trendDrawings.find(drawing => drawing.id === id)
    if (trend) updateDrawingPoints(id, trend.points.map((value, at) => at === index ? point : value), persist)
    else updateSavedPoint(id, index, point, persist)
  }, [trendDrawings, updateDrawingPoints, updateSavedPoint])
  const handleDeleteDrawing = useCallback((drawingId: string) => {
    if (trendDrawings.some(drawing => drawing.id === drawingId)) deleteAlert(drawingId)
    else deleteDrawing(drawingId)
    if (selectedDrawingId === drawingId) setSelectedDrawingId(null)
    appendActivity('Drawing', 'Drawing deleted', `${activeSymbol} ${timeframe}`)
  }, [activeSymbol, appendActivity, deleteDrawing, deleteAlert, selectedDrawingId, timeframe, trendDrawings])

  const selectTimeframe = useCallback((nextTimeframe: ChartTimeframe) => {
    if (!selectedSymbol || nextTimeframe === timeframe) return
    changeTabs({ type: 'select', timeframe: nextTimeframe })
    setSelectedDrawingId(null)
    appendActivity('Chart', 'Timeframe selected', `${activeSymbol} ${nextTimeframe}`)
  }, [timeframe, activeSymbol, selectedSymbol, appendActivity])

  const selectSymbol = useCallback((symbol: string, alertTimeframe?: ChartTimeframe) => {
    if (!selectedSymbol || (symbol === selectedSymbol && (!alertTimeframe || alertTimeframe === timeframe))) return
    changeTabs({ type: 'select', symbol, timeframe: alertTimeframe })
    setSelectedDrawingId(null)
    if (alertTimeframe && alertTimeframe !== timeframe) appendActivity('Chart', 'Timeframe selected', `${symbol} ${alertTimeframe}`)
    if (symbol !== selectedSymbol) appendActivity('Market Watch', 'Symbol selected', symbol)
  }, [selectedSymbol, timeframe, appendActivity])

  const focusChart = useCallback((id: ChartSlot) => {
    if (id === chartTabs.focused) return
    changeTabs({ type: 'focus', id })
    setSelectedDrawingId(null)
    setActiveDrawingTool(null)
  }, [chartTabs.focused])

  const addChart = useCallback((symbol: string) => {
    changeTabs({ type: 'add', symbol })
    setSelectedDrawingId(null)
    setActiveDrawingTool(null)
  }, [])

  const closeChart = useCallback((id: ChartSlot) => {
    changeTabs({ type: 'close', id })
    if (id !== chartTabs.focused) return
    setSelectedDrawingId(null)
    setActiveDrawingTool(null)
  }, [chartTabs.focused])

  const selectChartLayout = useCallback((layout: ChartSlot) => changeTabs({ type: 'layout', layout }), [])

  const addChartGroup = useCallback(() => {
    changeTabs({ type: 'add-group' })
    setSelectedDrawingId(null)
    setActiveDrawingTool(null)
  }, [])

  const selectChartGroup = useCallback((id: number) => {
    if (id === chartGroups.activeGroupId) return
    changeTabs({ type: 'select-group', id })
    setSelectedDrawingId(null)
    setActiveDrawingTool(null)
  }, [chartGroups.activeGroupId])

  const deleteChartGroup = useCallback((id: number) => {
    changeTabs({ type: 'delete-group', id })
    if (id !== chartGroups.activeGroupId) return
    setSelectedDrawingId(null)
    setActiveDrawingTool(null)
  }, [chartGroups.activeGroupId])

  const renameChartGroup = useCallback((id: number, name: string) => changeTabs({ type: 'rename-group', id, name }), [])
  const moveChartGroup = useCallback((id: number, before: number | null) => changeTabs({ type: 'move-group', id, before }), [])
  const changeChartLabelSuffix = useCallback((suffix: string) => changeTabs({ type: 'set-label-suffix', suffix }), [])
  const matchVisibleTimeframes = useCallback(() => changeTabs({ type: 'match-visible-timeframes' }), [])
  const setScrollOnNewCandle = useCallback((enabled: boolean) => changeTabs({ type: 'set-scroll-on-new-candle', enabled }), [])
  const setSoundOnVpChange = useCallback((trigger: 'band' | 'poc', enabled: boolean) => changeTabs({ type: 'set-vp-sound', trigger, enabled }), [])

  const recordChartData = useCallback(
    (barCount: number) => appendActivity('Chart', 'Candle data applied', `${activeSymbol} ${timeframe} · ${barCount} bars`),
    [activeSymbol, appendActivity, timeframe],
  )

  const changeTheme = (nextTheme: ColorTheme) => {
    setTheme(nextTheme)
    appendActivity('Appearance', 'Theme changed', nextTheme === 'light' ? 'Light' : 'Dark')
  }

  const changeChartAppearance = (nextAppearance: ChartAppearance) => {
    setChartAppearance(nextAppearance)
    saveChartAppearance(nextAppearance)
  }

  const changeTimeDisplay = (nextPreference: TimeDisplayPreference) => {
    setTimeDisplay(nextPreference)
    saveTimeDisplayPreference(nextPreference)
    appendActivity('Appearance', 'Time display changed', timeDisplayLabel(nextPreference))
  }

  const createDrawing = useCallback(
    (tool: DrawingToolId, points: ChartDrawingPoint[], options?: TrendAlertOptions) => {
      if (isPriceAlertTool(tool)) {
        setLeftDockTab('price-alerts'); openMarketWatch()
        if (!brokerId || !points[0]) return ''
        const trend = tool === 'trend-price-alert' ? points : undefined
        const scale = trend && alertChart && createTrendAlertScale(timeframe, alertChart.bars, Math.min(...trend.map(point => point.time)))
        if (trend && !scale) {
          appendActivity('Drawing', 'Trend price alert was not created', 'Wait for live chart candles before drawing the alert.', { severity: 'warning' })
          return ''
        }
        if (options?.trendRay && priceAlertSoundEnabled) void enablePriceAlertSound()
        const id = addPriceAlert(activeSymbol, points[0].price, quote?.precision ?? 5, trend, scale, options)
        if (!id && tool === 'trend-price-alert') appendActivity('Drawing', 'Trend price alert was not created', 'Place two positive prices at different times.', { severity: 'warning' })
        if (id) appendActivity('Drawing', 'Price alert created', `${activeSymbol} · ${points[0].price.toFixed(quote?.precision ?? 5)}`)
        return id
      }
      const drawingId = addDrawing(tool, points)
      appendActivity('Drawing', 'Drawing created', `${activeSymbol} ${timeframe} · ${tool}`)
      return drawingId
    },
    [activeSymbol, addDrawing, alertChart, appendActivity, timeframe, addPriceAlert, brokerId, quote?.precision, openMarketWatch,
      priceAlertSoundEnabled, enablePriceAlertSound],
  )

  const chooseDrawingTool = (tool: DrawingToolId | null) => {
    if (isPriceAlertTool(tool)) {
      setLeftDockTab('price-alerts'); openMarketWatch()
      if (priceAlertSoundEnabled) void enablePriceAlertSound()
    }
    setActiveDrawingTool(tool)
    setSelectedDrawingId(null)
  }

  const selectCrosshair = () => {
    setActiveDrawingTool(null)
    setSelectedDrawingId(null)
  }

  const deletePairDrawings = () => {
    clearPairDrawings()
    setSelectedDrawingId(null)
    appendActivity('Drawing', 'Pair drawings deleted', `${activeSymbol} · ${pairDrawingCount} removed across all timeframes`)
  }

  const selectBottomDock = useCallback((dock: BottomDockWindow | null) => setBottomDockWindow(dock), [])
  const toggleBottomDock = (dock: BottomDockWindow) => setBottomDockWindow(current => current === dock ? null : dock)
  const exitDrawingMode = useCallback(() => setActiveDrawingTool(null), [])
  const toggleDrawingToolbar = useCallback(() => {
    setDrawingToolbarVisible((current) => {
      const next = !current
      saveDrawingToolbarVisible(next)
      appendActivity('Drawing', next ? 'Drawing toolbar shown' : 'Drawing toolbar hidden')
      return next
    })
    setActiveDrawingTool(null)
  }, [appendActivity])
  const closeRecentEvents = useCallback(() => setRecentEventsOpen(false), [])
  const toggleRecentEvents = useCallback(() => {
    setNewsOpen(false)
    setRecentEventsOpen(current => !current)
    setDetailOpen(false)
    setRankingOpen(false)
  }, [])
  const closeDetail = useCallback(() => setDetailOpen(false), [])
  const openDetail = useCallback(() => {
    setNewsOpen(false)
    setDetailOpen(true)
    setRankingOpen(false)
    setRecentEventsOpen(false)
  }, [])
  const toggleDetail = useCallback(() => {
    setNewsOpen(false)
    setDetailOpen(current => !current)
    setRankingOpen(false)
    setRecentEventsOpen(false)
  }, [])
  const closeRanking = useCallback(() => setRankingOpen(false), [])
  const toggleRanking = useCallback(() => {
    setNewsOpen(false)
    setRankingOpen(current => !current); setRecentEventsOpen(false); setDetailOpen(false)
  }, [])
  const closeNews = useCallback(() => setNewsOpen(false), [])
  const openNews = useCallback(() => {
    setNewsOpen(true); setRankingOpen(false); setRecentEventsOpen(false); setDetailOpen(false)
  }, [])
  const toggleNews = useCallback(() => {
    setNewsOpen(current => !current)
    setRankingOpen(false); setRecentEventsOpen(false); setDetailOpen(false)
  }, [])
  const setReleaseSelection = inspector.selectRelease
  const selectMarkerRelease = inspector.selectMarkerRelease
  const focusInspectorEvent = inspector.focusEvent
  const viewLedgerEvent = useCallback((reading: DetailReading, currency: string) => {
    setInspectorFromLedger(true)
    focusInspectorEvent(reading, currency); setBottomDockWindow('inspector')
  }, [focusInspectorEvent])
  const viewMacroRelease = useCallback((reading: MacroReading) => {
    setInspectorFromLedger(false)
    focusInspectorEvent({ value_id: reading.id, at: reading.releasedAt, date: new Date(reading.releasedAt).toISOString().slice(0, 10) }, reading.currency ?? 'USD')
    setBottomDockWindow('inspector')
  }, [focusInspectorEvent])
  const returnToLedger = useCallback(() => setBottomDockWindow('ledger'), [])
  const setArrowSelection = registeredArrows.setSelectedArrowId
  const selectPinnedArrow = useCallback((id: string | null) => {
    const arrow = registeredArrows.allArrows.find(item => item.id === id)
    if (arrow && arrow.symbol !== activeSymbol) selectSymbol(arrow.symbol)
    setArrowSelection(id)
  }, [registeredArrows.allArrows, activeSymbol, selectSymbol, setArrowSelection])
  const updateArrow = registeredArrows.updateArrow
  const changeTradePrice = useCallback((field: TradePriceField, price: number) => {
    if (!Number.isFinite(price) || price <= 0) return
    const arrow = registeredArrows.selectedArrow
    if (arrow) {
      const changed = { ...arrow, [field]: price }
      const metrics = tradeMetrics(changed, getPipMultiplier(arrow.symbol, arrow.precision ?? quote?.precision ?? 5))
      updateArrow(arrow.id, { [field]: price, tpPips: metrics.tpPips, slPips: metrics.slPips, rrRatio: metrics.rrRatio })
    } else handlePlanChange({ ...plannedTrade, [field]: price, targetRr: null })
  }, [registeredArrows.selectedArrow, updateArrow, quote?.precision, handlePlanChange, plannedTrade])
  const selectChartArrow = useCallback((arrow: RegisteredTradeArrow) => {
    setArrowSelection(arrow.id); selectBottomDock('entry-trade')
  }, [setArrowSelection, selectBottomDock])
  const changeTradeTime = useCallback((id: string, time: number) => {
    const arrow = registeredArrows.symbolArrows.find(item => item.id === id)
    if (!arrow || !Number.isFinite(time) || time <= 0) return
    if (time !== arrow.time) updateArrow(id, { time })
    setArrowSelection(id); selectBottomDock('entry-trade')
  }, [registeredArrows.symbolArrows, updateArrow, setArrowSelection, selectBottomDock])
  const selectChartRelease = useCallback((id: string) => {
    selectMarkerRelease(id)
    selectBottomDock('inspector')
  }, [selectMarkerRelease, selectBottomDock])
  const viewReleaseInAlert = useCallback((release: NonNullable<typeof inspector.selectedRelease>) => {
    const date = alertDateForRelease(release)
    if (!brokerId?.startsWith('Pepperstone-') || !date) return
    setAlertFocus(old => ({ request: (old?.request ?? 0) + 1, sourceId: brokerId,
      valueIds: release.events.map(event => event.value_id), date,
      families: [...new Set([release.familyId, ...(release.familyIds ?? []),
        ...(release.pmiPublications ?? release.daily?.publications ?? []).flatMap(item => item.familyIds ?? [item.familyId])])] }))
    selectBottomDock('alert')
  }, [selectBottomDock, brokerId])
  const clearChartInspection = useCallback(() => {
    setReleaseSelection(null)
    setBottomDockWindow(current => current === 'inspector' ? null : current)
  }, [setReleaseSelection])
  const renderChartOverlay = useTerminalChartOverlay({ supported: inspector.supported || specialActive, markers: inspector.markers,
    buildReplayMarkers: specialActive ? inspector.buildMarkersForBars : undefined,
    arrows: registeredArrows.symbolArrows, selectedArrowId: registeredArrows.selectedArrowId,
    draftPlan: plannedTrade, onSelectArrow: selectChartArrow,
    onPriceChange: changeTradePrice, precision: quote?.precision ?? 5, dragEnabled: !activeDrawingTool,
    onTimeChange: changeTradeTime,
    scopeKey: `${activeSymbol}:${timeframe}:${brokerId}`,
    currencyColors: inspector.markerColors, timeDisplay, onSelectRelease: selectChartRelease,
    onClearInspection: !activeDrawingTool && inspector.selectedRelease ? clearChartInspection : undefined,
    bars, timeframe,
    inspectorIconsVisible })
  const sourceState: 'error' | 'live' | 'waiting' = !bridge.reachable || marketData.marketWatchStatus === 'unavailable'
    ? 'error'
    : mt5Connected && marketData.marketWatchStatus === 'live'
      ? 'live'
      : 'waiting'
  const sourceLabel = !bridge.reachable
    ? 'Bridge unreachable'
    : mt5Connected
      ? 'MT5 broker source'
      : bridge.processRunning
        ? 'MT5 disconnected'
        : 'Waiting for MT5'
  return { ...marketStructureState, ...atrState, ...volumeState, ...rsiState, ...macroState, timeframe, chartTabs, chartGroups, selectedTab,
    matchVisibleTimeframes, setScrollOnNewCandle, setSoundOnVpChange,
    focusChart, addChart, closeChart, selectChartLayout, addChartGroup, selectChartGroup, deleteChartGroup, renameChartGroup, moveChartGroup, changeChartLabelSuffix,
    theme, chartAppearance, timeDisplay, activeDrawingTool, selectedDrawingId, setSelectedDrawingId,
    drawingToolbarVisible, eventIconMode, cycleEventIcons, bottomDockWindow, dockSize, settingsOpen, setSettingsOpen, marketWatch, appendActivity,
    bridge, marketData, activeSymbol, bars, brokerId, inspector, quote, drawings, drawingsBySymbol, pairDrawingCount, updateDrawingPoint,
    updateDrawingPoints, updateDrawingText, updatePositionWidth, handleDeleteDrawing, changeTrendDrag, selectSymbol, selectTimeframe,
    recordChartData, changeTheme, changeChartAppearance, changeTimeDisplay, createDrawing, chooseDrawingTool,
    selectCrosshair, deletePairDrawings, toggleBottomDock, exitDrawingMode, toggleDrawingToolbar,
    renderChartOverlay, sourceState, sourceLabel,
    recentEventsOpen, toggleRecentEvents, closeRecentEvents, alertFocus, viewReleaseInAlert,
    rankingOpen, toggleRanking, closeRanking, newsOpen, toggleNews, closeNews, openNews, detailOpen, toggleDetail, closeDetail, openDetail, viewLedgerEvent, viewMacroRelease, returnToLedger: inspectorFromLedger ? returnToLedger : undefined,
    plannedTrade, handlePlanChange, latestBarTime, registeredArrows, selectPinnedArrow, priceAlerts, leftDockTab, setLeftDockTab }
}
