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
import { changeChartGroups, readChartGroups, saveChartGroups, type ChartInstrument, type ChartSlot } from '../../market-data/candlestick-chart/chart-tabs'
import { emptyMarketWatch, useMt5MarketData, type MarketWatchFeed } from '../../market-data/mt5-feed/use-mt5-market-data'
import type { TerminalMarketSource } from '../../market-data/mt5-feed/TerminalMarketFeeds'
import { useBridgeConnection } from '../../system-connectivity/bridge-status/bridge-status-context'
import { isUniqueBroker, terminalConnection } from '../../system-connectivity/bridge-status/terminal-source'
import { useActivityActions } from '../../system-observability/activity-log/use-activity-log'
import { useTerminalChartOverlay } from '../chart-overlays/useTerminalChartOverlay'
import type { BottomDockWindow } from '../../workspace-docking/bottom-dock/bottom-dock-window'
import type { LeftDockTab } from '../../workspace-docking/left-dock/LeftDockPanel'
import { useBottomDockSize } from '../../workspace-docking/bottom-dock/useBottomDockSize'
import { useMarketWatchDock } from '../../workspace-docking/left-dock/useMarketWatchDock'
import { usePriceAlertStore } from '../../price-alerts/usePriceAlerts'
import { usePriceAlertSubset } from '../../price-alerts/price-alert-sources'
import { createTrendAlertScale, extendTrendAlertScale, type TrendAlertScale } from '../../price-alerts/trend-alert-scale'
import { trendAlertPoints, type TrendAlertOptions } from '../../price-alerts/trend-alert'
import { readTrendCandles } from '../../price-alerts/useTrendAlertCandles'
import { priceAlertDrawings } from '../../price-alerts/price-alert-drawings'
import { alertDateForRelease, type AlertFocus } from '../../alert/model/alert-focus'
import { useVolumePreferences } from '../../market-data/indicators/volume/useVolumePreferences'
import { useRsiPreferences } from '../../market-data/indicators/rsi/useRsiPreferences'
import { readAtrPreferences, saveAtrPreferences } from '../../market-data/indicators/atr/atr-preferences'
import { readEfficiencyRatioPreferences, saveEfficiencyRatioPreferences } from '../../market-data/indicators/efficiency-ratio/efficiency-ratio-preferences'
import { useLineIndicatorPreferences } from '../../market-data/indicators/useLineIndicatorPreferences'
import { useMarketStructurePreferences } from '../../market-data/indicators/market-structure/useMarketStructurePreferences'
import { useMacroIndicator } from '../../market-data/indicators/macro/useMacroIndicator'
import type { DetailReading } from '../../currency-details/detail-model'
import type { MacroReading } from '../../market-data/indicators/macro/macro-data'

export function useTerminalWorkspace() {
  const marketStructureState = useMarketStructurePreferences()
  const atrState = useLineIndicatorPreferences(readAtrPreferences, saveAtrPreferences)
  const efficiencyRatioState = useLineIndicatorPreferences(readEfficiencyRatioPreferences, saveEfficiencyRatioPreferences)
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
  const [rightPanel, setRightPanel] = useState<'events' | 'detail' | 'ranking' | 'news' | 'daily-range' | null>(null)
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

  const desktopBridge = useBridgeConnection()
  const [catalogs, setCatalogs] = useState<Record<string, { generation: number; feed: MarketWatchFeed }>>({})
  const publishCatalog = useCallback((id: string, generation: number, feed: MarketWatchFeed) => {
    setCatalogs(current => ({ ...current, [id]: { generation, feed } }))
  }, [])
  const connections = useMemo(() => desktopBridge.terminals.map(terminal => terminalConnection(desktopBridge, terminal.id)), [desktopBridge])
  const unassigned = useMemo(() => terminalConnection(desktopBridge, null), [desktopBridge])
  const paneConnections = useMemo(() => new Map(chartTabs.tabs.map(tab => {
    if (!tab.terminalId) return [tab.id, unassigned]
    const source = connections.find(item => item.terminalId === tab.terminalId)
    const brokerChanged = tab.brokerId && source?.brokerId && tab.brokerId !== source.brokerId
    if (source && !brokerChanged) return [tab.id, source]
    return [tab.id, { ...unassigned, terminalId: tab.terminalId, brokerId: tab.brokerId ?? null,
      terminalLabel: tab.brokerId ? `${tab.brokerId} · ${brokerChanged ? 'Server changed' : 'Offline'}` : 'MT5 terminal unavailable' }]
  })), [chartTabs.tabs, connections, unassigned])
  const catalogSources = useMemo(() => connections.map((source): TerminalMarketSource => {
    const entry = catalogs[source.terminalId!]
    return { ...source, marketWatch: source.connected && entry?.generation === source.generation ? entry.feed : emptyMarketWatch }
  }), [connections, catalogs])
  const connectedTerminals = desktopBridge.terminals.filter(terminal => terminal.connected)
  const soleTerminal = connectedTerminals.length === 1 && desktopBridge.reachable ? connectedTerminals[0] : undefined
  const hasLegacy = chartGroups.groups.some(group => group.charts.tabs.some(tab => tab.terminalId === undefined))
  useEffect(() => {
    if (hasLegacy && desktopBridge.reachable && connectedTerminals.length) changeTabs({ type: 'bind-legacy',
      terminalId: soleTerminal?.id ?? null, brokerId: soleTerminal?.account_server ?? undefined })
  }, [hasLegacy, desktopBridge.reachable, connectedTerminals.length, soleTerminal])
  const connectionForTab = (id: ChartSlot) => paneConnections.get(id) ?? unassigned
  const sourceForTab = (id: ChartSlot): TerminalMarketSource => {
    const source = connectionForTab(id)
    return (source.connected ? catalogSources.find(item => item.terminalId === source.terminalId) : null)
      ?? { ...source, marketWatch: emptyMarketWatch }
  }
  const bridge = connectionForTab(chartTabs.focused)
  const mt5Connected = bridge.connected
  const marketData = useMt5MarketData(chartTabs, sourceForTab, chartAppearance.candleHistory)
  const activeSymbol = marketData.activeSymbol
  const bars = marketData.bars
  const brokerId = bridge.brokerId
  const calendarSourceId = bridge.calendarSourceId ?? brokerId
  const quote = marketData.symbols.find((item) => item.symbol === activeSymbol) ?? null
  const macroState = useMacroIndicator(activeSymbol, brokerId, calendarSourceId)
  const alertChart = useMemo(() => marketData.chartStatus === 'live' ? { symbol: activeSymbol, timeframe, bars } : undefined,
    [marketData.chartStatus, activeSymbol, timeframe, bars])
  const allowLegacyAlerts = isUniqueBroker(bridge.terminals, brokerId)
  const priceAlerts = usePriceAlertStore(brokerId, marketData.symbols, mt5Connected && marketData.marketWatchStatus === 'live',
    bridge.terminalId, allowLegacyAlerts)
  const chartAlerts = usePriceAlertSubset(priceAlerts.brokerAlerts, brokerId, bridge.terminalId, allowLegacyAlerts, activeSymbol)
  const addPriceAlert = priceAlerts.addAlert
  const addZoneAlert = priceAlerts.addZoneAlert
  const enablePriceAlertSound = priceAlerts.enableSound
  const priceAlertSoundEnabled = priceAlerts.playSound
  const openMarketWatch = marketWatch.open
  const inspector = useInspector({ symbol: activeSymbol, bars, timeframe, timeDisplay,
    clockOffsetMs: 0, brokerId, calendarSourceId, eventIconsVisible: inspectorIconsVisible, specialActive,
    brokerOffsetSeconds: bridge.brokerOffsetSeconds, focusActive: bottomDockWindow === 'inspector' })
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
    assignLegacyDrawings,
  } = useChartDrawings(activeSymbol, timeframe, bridge.terminalId ? `${bridge.terminalId}:${brokerId}` : undefined)
  useEffect(() => {
    if (hasLegacy && soleTerminal?.connected && soleTerminal.account_server) {
      assignLegacyDrawings(`${soleTerminal.id}:${soleTerminal.account_server}`)
    }
  }, [assignLegacyDrawings, hasLegacy, soleTerminal])

  const [alertPreview, setAlertPreview] = useState<{ id: string; points: ChartDrawingPoint[]; scale?: TrendAlertScale } | null>(null)
  const pendingTrendEdit = useRef<AbortController | null>(null)
  const alertDrawings = useMemo(() => priceAlertDrawings(chartAlerts, activeSymbol, timeframe, alertPreview),
    [activeSymbol, chartAlerts, timeframe, alertPreview])
  const drawings = useMemo(() => alertDrawings.length ? [...savedDrawings, ...alertDrawings] : savedDrawings, [savedDrawings, alertDrawings])
  const { moveTrendAlert, moveZoneAlert, setDraggingAlertId, deleteAlert } = priceAlerts
  const changeAlertDrawingDrag = useCallback((id: string | null) => {
    if (id === null && pendingTrendEdit.current) return
    pendingTrendEdit.current?.abort()
    pendingTrendEdit.current = null
    setAlertPreview(null)
    setDraggingAlertId(id)
  }, [setDraggingAlertId])
  useEffect(() => () => {
    if (!pendingTrendEdit.current) return
    pendingTrendEdit.current.abort()
    pendingTrendEdit.current = null
    setAlertPreview(null)
    setDraggingAlertId(null)
  }, [activeSymbol, timeframe, brokerId, bridge.generation, setDraggingAlertId])

  const updateDrawingPoints = useCallback((id: string, points: ChartDrawingPoint[], persist: boolean) => {
    const alert = chartAlerts.find(item => item.id === id)
    if (alert?.zone) {
      if (persist) moveZoneAlert(id, points)
      else setAlertPreview({ id, points })
      return
    }
    if (!alert?.trend) { updateSavedPoints(id, points, persist); return }
    const trend = trendAlertPoints(points)
    if (!trend || alert.status === 'triggered') return
    const originalScale = alert.trendScale
    const stored = originalScale && originalScale.confirmedFrom === undefined
      ? { ...originalScale, confirmedFrom: Math.min(alert.trend[0].time, originalScale.confirmedThrough) } : originalScale
    const sourceBars = alertChart?.timeframe === stored?.timeframe ? alertChart?.bars : undefined
    const scale = stored && sourceBars ? extendTrendAlertScale(stored, sourceBars) : stored
    if (!persist) { setAlertPreview({ id, points, scale }); return }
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
    setAlertPreview({ id, points, scale })
    void readTrendCandles({ symbol: activeSymbol, timeframe: scale.timeframe, through: start,
      time: scale.confirmedThrough, synthetic: quote?.synthetic === true }, bridge.generation, abort.signal, bridge.terminalId).then(chart => {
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
      setAlertPreview(null)
      setDraggingAlertId(null)
    })
  }, [chartAlerts, activeSymbol, alertChart, moveTrendAlert, moveZoneAlert, updateSavedPoints, quote?.synthetic,
    bridge.generation, bridge.terminalId, appendActivity, setDraggingAlertId])
  const updateDrawingPoint = useCallback((id: string, index: number, point: ChartDrawingPoint, persist: boolean) => {
    const alertDrawing = alertDrawings.find(drawing => drawing.id === id)
    if (alertDrawing) updateDrawingPoints(id, alertDrawing.points.map((value, at) => at === index ? point : value), persist)
    else updateSavedPoint(id, index, point, persist)
  }, [alertDrawings, updateDrawingPoints, updateSavedPoint])
  const handleDeleteDrawing = useCallback((drawingId: string) => {
    if (alertDrawings.some(drawing => drawing.id === drawingId)) deleteAlert(drawingId)
    else deleteDrawing(drawingId)
    if (selectedDrawingId === drawingId) setSelectedDrawingId(null)
    appendActivity('Drawing', 'Drawing deleted', `${activeSymbol} ${timeframe}`)
  }, [activeSymbol, appendActivity, deleteDrawing, deleteAlert, selectedDrawingId, timeframe, alertDrawings])

  const selectTimeframe = useCallback((nextTimeframe: ChartTimeframe) => {
    if (!selectedSymbol || nextTimeframe === timeframe) return
    changeTabs({ type: 'select', timeframe: nextTimeframe })
    setSelectedDrawingId(null)
    appendActivity('Chart', 'Timeframe selected', `${activeSymbol} ${nextTimeframe}`)
  }, [timeframe, activeSymbol, selectedSymbol, appendActivity])

  const selectSymbol = useCallback((symbol: string, alertTimeframe?: ChartTimeframe, source?: Omit<ChartInstrument, 'symbol'>) => {
    const terminalId = source?.terminalId
    const targetBroker = source?.brokerId ?? (terminalId === selectedTab?.terminalId ? selectedTab?.brokerId : undefined)
    if (!selectedSymbol) {
      if (terminalId) changeTabs({ type: 'add', symbol, terminalId, brokerId: targetBroker, timeframe: alertTimeframe })
      return
    }
    const sameSource = !terminalId || (terminalId === selectedTab?.terminalId && targetBroker === selectedTab?.brokerId)
    if (sameSource && symbol === selectedSymbol && (!alertTimeframe || alertTimeframe === timeframe)) return
    changeTabs({ type: 'select', symbol, timeframe: alertTimeframe, terminalId, brokerId: targetBroker })
    if (!selectedTab?.terminalId && terminalId && symbol === selectedSymbol) {
      if (source?.brokerId) assignLegacyDrawings(`${terminalId}:${source.brokerId}`, symbol)
    }
    setSelectedDrawingId(null)
    if (alertTimeframe && alertTimeframe !== timeframe) appendActivity('Chart', 'Timeframe selected', `${symbol} ${alertTimeframe}`)
    if (symbol !== selectedSymbol || !sameSource) appendActivity('Market Watch', 'Symbol selected', symbol)
  }, [selectedSymbol, selectedTab?.terminalId, selectedTab?.brokerId, timeframe, appendActivity, assignLegacyDrawings])

  const selectInstrument = useCallback((instrument: ChartInstrument) => selectSymbol(instrument.symbol, undefined, instrument), [selectSymbol])
  const selectChartTerminal = useCallback((terminalId: string) => {
    const terminal = desktopBridge.terminals.find(terminal => terminal.id === terminalId)
    if (selectedSymbol && terminal?.connected)
      selectSymbol(selectedSymbol, undefined, { terminalId, brokerId: terminal.account_server ?? undefined })
  }, [desktopBridge.terminals, selectSymbol, selectedSymbol])

  const focusChart = useCallback((id: ChartSlot) => {
    if (id === chartTabs.focused) return
    changeTabs({ type: 'focus', id })
    setSelectedDrawingId(null)
    setActiveDrawingTool(null)
  }, [chartTabs.focused])

  const addChart = useCallback((instrument: ChartInstrument) => {
    changeTabs({ type: 'add', ...instrument })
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
  const cycleChartFollowMode = useCallback(() => changeTabs({ type: 'cycle-chart-follow-mode' }), [])
  const setSoundOnVpChange = useCallback((id: ChartSlot, trigger: 'band' | 'poc', enabled: boolean) =>
    changeTabs({ type: 'set-vp-sound', id, trigger, enabled }), [])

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
        if (tool === 'zone-price-alert') {
          const id = addZoneAlert(activeSymbol, points, timeframe)
          if (id) appendActivity('Drawing', 'Zone alert created', `${activeSymbol} · ${timeframe}`)
          else appendActivity('Drawing', 'Zone alert was not created', 'Draw a rectangle with two different prices and times while quotes are live.', { severity: 'warning' })
          return id
        }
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
    [activeSymbol, addDrawing, alertChart, appendActivity, timeframe, addPriceAlert, addZoneAlert, brokerId, quote?.precision, openMarketWatch,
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

  const selectCrosshair = useCallback(() => {
    setActiveDrawingTool(null)
    setSelectedDrawingId(null)
  }, [])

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
  const toggleRightPanel = useCallback((panel: NonNullable<typeof rightPanel>) => {
    setRightPanel(current => current === panel ? null : panel)
  }, [])
  const closeRightPanel = useCallback((panel: NonNullable<typeof rightPanel>) => {
    setRightPanel(current => current === panel ? null : current)
  }, [])
  const openDetail = useCallback(() => setRightPanel('detail'), [])
  const openNews = useCallback(() => setRightPanel('news'), [])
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
  const selectChartRelease = useCallback((id: string) => {
    selectMarkerRelease(id)
    selectBottomDock('inspector')
  }, [selectMarkerRelease, selectBottomDock])
  const viewReleaseInAlert = useCallback((release: NonNullable<typeof inspector.selectedRelease>) => {
    const date = alertDateForRelease(release)
    if (!calendarSourceId || !date) return
    setAlertFocus(old => ({ request: (old?.request ?? 0) + 1, sourceId: calendarSourceId,
      valueIds: release.events.map(event => event.value_id), date,
      families: [...new Set([release.familyId, ...(release.familyIds ?? []),
        ...(release.pmiPublications ?? release.daily?.publications ?? []).flatMap(item => item.familyIds ?? [item.familyId])])] }))
    selectBottomDock('alert')
  }, [selectBottomDock, calendarSourceId])
  const clearChartInspection = useCallback(() => {
    setReleaseSelection(null)
    setBottomDockWindow(current => current === 'inspector' ? null : current)
  }, [setReleaseSelection])
  const renderChartOverlay = useTerminalChartOverlay({ supported: inspector.supported || specialActive, markers: inspector.markers,
    buildReplayMarkers: specialActive ? inspector.buildMarkersForBars : undefined,
    currencyColors: inspector.markerColors, timeDisplay, onSelectRelease: selectChartRelease,
    onClearInspection: !activeDrawingTool && inspector.selectedRelease ? clearChartInspection : undefined,
    inspectorIconsVisible })
  const sourceState: 'error' | 'live' | 'waiting' = !bridge.reachable || marketData.marketWatchStatus === 'unavailable'
    ? 'error'
    : mt5Connected && marketData.marketWatchStatus === 'live'
      ? 'live'
      : 'waiting'
  const sourceLabel = bridge.terminalLabel === 'Pepperstone-Demo' ? 'Pepperstone' : bridge.terminalLabel ?? (selectedTab?.terminalId === null
    ? 'Choose chart broker' : !bridge.reachable
    ? 'Bridge unreachable'
    : mt5Connected
      ? brokerId ?? 'MT5 connected'
      : bridge.processRunning
        ? 'MT5 disconnected'
        : 'Waiting for MT5')
  return { ...marketStructureState, atrState, efficiencyRatioState, ...volumeState, ...rsiState, ...macroState, timeframe, chartTabs, chartGroups, selectedTab,
    matchVisibleTimeframes, cycleChartFollowMode, setSoundOnVpChange,
    focusChart, addChart, closeChart, selectChartLayout, addChartGroup, selectChartGroup, deleteChartGroup, renameChartGroup, moveChartGroup, changeChartLabelSuffix,
    theme, chartAppearance, timeDisplay, activeDrawingTool, selectedDrawingId, setSelectedDrawingId,
    drawingToolbarVisible, eventIconMode, cycleEventIcons, bottomDockWindow, dockSize, settingsOpen, setSettingsOpen, marketWatch, appendActivity,
    bridge, catalogSources, publishCatalog, sourceForTab, selectInstrument, selectChartTerminal,
    marketData, activeSymbol, bars, brokerId, calendarSourceId, inspector, quote, drawings, drawingsBySymbol, pairDrawingCount, updateDrawingPoint,
    updateDrawingPoints, updateDrawingText, updatePositionWidth, handleDeleteDrawing, changeAlertDrawingDrag, selectSymbol, selectTimeframe,
    recordChartData, changeTheme, changeChartAppearance, changeTimeDisplay, createDrawing, chooseDrawingTool,
    selectCrosshair, deletePairDrawings, toggleBottomDock, exitDrawingMode, toggleDrawingToolbar,
    renderChartOverlay, sourceState, sourceLabel,
    alertFocus, viewReleaseInAlert, rightPanel, toggleRightPanel, closeRightPanel, openNews, openDetail,
    viewLedgerEvent, viewMacroRelease, returnToLedger: inspectorFromLedger ? returnToLedger : undefined,
    priceAlerts, chartAlerts, alertChart, leftDockTab, setLeftDockTab }
}
