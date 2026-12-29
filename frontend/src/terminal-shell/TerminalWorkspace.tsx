import { DisplayClockProvider } from '../appearance/time-display/DisplayClock'
import { createRef, useCallback, useDeferredValue, useEffect, useEffectEvent, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode } from 'react'
import { MarketCandlestickChart, type ChartView, type ChartViewport, type ChartViewportMemory } from '../market-data/candlestick-chart/MarketCandlestickChart'
import { captureMatchedPriceZoom } from '../market-data/candlestick-chart/chart-price-viewport'
import { commonClosedPrices, createSharedChartTimeline } from '../market-data/candlestick-chart/multi-pane-refocus'
import { ChartTabStrip, type ChartTabPopup } from '../market-data/candlestick-chart/ChartTabStrip'
import type { ChartSlot } from '../market-data/candlestick-chart/chart-tabs'
import type { ChartTimeframe } from '../market-data/contracts/ChartTimeframe'
import { ChartReplayDock } from '../market-data/candlestick-chart/ChartReplayDock'
import { useChartReplay } from '../market-data/candlestick-chart/use-chart-replay'
import { useManualReplayTrades } from '../market-data/candlestick-chart/use-manual-replay-trades'
import { formatPaperChartMove } from '../market-data/candlestick-chart/paper-chart-measurements'
import { BacktestDock } from '../backtest/BacktestDock'
import { BacktestChartLayer } from '../backtest/BacktestChartLayer'
import { useBacktest } from '../backtest/use-backtest'
import type { BacktestRun } from '../backtest/backtest-run'
import type { BacktestTrade } from '../backtest/market-structure-backtest'
import { MarketChartErrorBoundary } from '../market-data/candlestick-chart/MarketChartErrorBoundary'
import { FloatingDrawingToolbar } from '../market-data/chart-drawings/FloatingDrawingToolbar'
import { drawingInstrumentKey } from '../market-data/chart-drawings/use-chart-drawings'
import { drawingStyleVariables, readDrawingToolbarPreferences, saveDrawingToolbarPreferences, type DrawingToolbarPreferences } from '../market-data/chart-drawings/drawing-toolbar-preferences'
import { ChartSettingsPopover } from '../market-data/chart-settings/ChartSettingsPopover'
import { readSymbolLabelPosition, saveSymbolLabelPosition, type SymbolLabelPosition } from '../market-data/chart-settings/chart-appearance-preference'
import { CandleHistoryLoadingNotice, MarketDataNotice } from '../market-data/mt5-feed/MarketDataNotice'
import { TerminalMarketFeed } from '../market-data/mt5-feed/TerminalMarketFeeds'
import { BridgeConnectionContext, ChartTerminalContext, type ChartTerminal } from '../system-connectivity/bridge-status/bridge-status-context'
import { BottomDockPanel } from '../workspace-docking/bottom-dock/BottomDockPanel'
import { readBottomDockLayout, saveBottomDockLayout, type BottomDockLayout } from '../workspace-docking/bottom-dock/bottom-dock-layout'
import { LeftDockPanel } from '../workspace-docking/left-dock/LeftDockPanel'
import { ChartWorkspaceHeader } from './ChartWorkspaceHeader'
import { ActivityDock, InspectorDock, LiveTerminalStatusBar } from './LiveTerminalPanels'
import { useTerminalWorkspace } from './runtime/useTerminalWorkspace'
import './terminal-shell.layout.css'
import { RecentEventsPanel } from '../recent-events/RecentEventsPanel'
import { DailyRangePanel } from '../market-data/daily-range/DailyRangePanel'
import { CurrencyDetailPanel } from '../currency-details/CurrencyDetailPanel'
import { EventsDock } from '../events-alarms/EventsDock'
import { TradeEntryDock } from '../entry-trade/trade-entry/TradeEntryDock'
import { rowKey, type TradeEntryChartRow, type TradeEntryChartRows } from '../entry-trade/trade-entry/trade-entry-model'
import { TradeChartLevels } from '../entry-trade/chart-levels/TradeChartLevels'
import { TradeEntryMarkers } from '../entry-trade/chart-levels/TradeEntryMarkers'
import { tradeEntryCandle } from '../entry-trade/chart-levels/trade-entry-candle'
import type { TradeChartDraft } from '../entry-trade/contracts/entry-trade-types'
import type { Position } from '../entry-trade/dock/use-mt5-trading'
import { WildcardsDock } from '../wildcards/WildcardsDock'
import { NewsFlowPanel } from '../news-flow/NewsFlowPanel'
import { NewsSoundAlerts } from '../news-flow/NewsSoundAlerts'
import { PriceAlertDeliveryNotice } from '../price-alerts/PriceAlertDeliveryNotice'
import { priceAlertDrawings } from '../price-alerts/price-alert-drawings'
import type { PriceAlert } from '../price-alerts/price-alert-store'
import { PriceAlertSourceMonitor } from '../price-alerts/PriceAlertSourceMonitor'
import { createPriceAlertMonitorStore, usePriceAlertSubset, type AlertChartSource } from '../price-alerts/price-alert-sources'
import type { ChartDrawingRecord } from '../market-data/chart-drawings/chart-drawing-record'
import { isUniqueBroker } from '../system-connectivity/bridge-status/terminal-source'
import { heatmapNewsSelection } from '../news-flow/date-range'
import { selectNewsDate } from '../news-flow/settings'
import { VolumeSettingsDialog } from '../market-data/indicators/volume/VolumeSettingsDialog'
import { VolumeProfileSettingsDialog } from '../market-data/indicators/volume-profile/VolumeProfileSettingsDialog'
import { ProfileAlertMonitor } from '../market-data/indicators/volume-profile/ProfileAlertMonitor'
import { ReplayProfileAlertMonitor } from '../market-data/indicators/volume-profile/ReplayProfileAlertMonitor'
import { VolumeProfileAlertsDock } from '../market-data/indicators/volume-profile/VolumeProfileAlertsDock'
import { useProfileAlerts } from '../market-data/indicators/volume-profile/use-profile-alerts'
import { readVolumeProfilePreferences, saveVolumeProfilePreferences, type VolumeProfilePreferences } from '../market-data/indicators/volume-profile/volume-profile-preferences'
import { LineIndicatorSettingsDialog } from '../market-data/indicators/LineIndicatorSettingsDialog'
import { defaultAtrPreferences } from '../market-data/indicators/atr/atr-preferences'
import { defaultEfficiencyRatioPreferences } from '../market-data/indicators/efficiency-ratio/efficiency-ratio-preferences'
import { MaSettingsDialog } from '../market-data/indicators/ma/MaSettingsDialog'
import { createMaLine, readMaPreferences, saveMaPreferences, type MaLine } from '../market-data/indicators/ma/ma-preferences'
import { MarketStructureSettingsDialog } from '../market-data/indicators/market-structure/MarketStructureSettingsDialog'
import { readPctlPreferences, savePctlPreferences } from '../market-data/indicators/pctl/pctl-preferences'
import { readReactionBandPreferences, saveReactionBandPreferences } from '../market-data/indicators/reaction-band/reaction-band-preferences'
import { RsiSettingsDialog } from '../market-data/indicators/rsi/RsiSettingsDialog'
import { MacroSettingsDialog } from '../market-data/indicators/macro/MacroSettingsDialog'
import { supportsMacro } from '../market-data/indicators/macro/macro-data'
import { selectMacroMetric, toggleMacroMetric, toggleMacroForecast, toggleMacroNumbers, type MacroMetric } from '../market-data/indicators/macro/macro-preferences'
import { chartEventCurrencies } from '../economic-calendar/forex/chart-event-scope'
import { LedgerProvider } from '../currency-ledger/LedgerProvider'
import { LedgerDock } from '../currency-ledger/LedgerDock'
import { HeatmapDock } from '../heatmap/HeatmapDock'
import { TechnicalDock } from '../market-data/technical/TechnicalDock'
import { ProfileDock } from '../currency-profile/ProfileDock'
import { LedgerCandlePicker } from '../currency-ledger/LedgerCandlePicker'
import { brokerClockProfile } from '../appearance/time-display/chart-clock'
import { WildcardsProvider } from '../wildcards/WildcardsProvider'
import { useWildcards } from '../wildcards/useWildcards'
import { WildcardChartLayer } from '../wildcards/WildcardChartLayer'
import { timeframeToSeconds } from '../market-data/chart-drawings/position-drawing-geometry'
import type { IChartApi, ISeriesApi, Time } from 'lightweight-charts'

const ignoreChartAction = () => undefined
type MultiPaneRequest = { scope: string; source: ChartSlot; timeframe: ChartTimeframe; view: ChartView }
const inactiveChartControls = {
  activeDrawingTool: null, drawings: [], selectedDrawingId: null,
  onSelectDrawing: ignoreChartAction, onCreateDrawing: () => '', onUpdateDrawingPoint: ignoreChartAction,
  onUpdatePositionWidth: ignoreChartAction, onExitDrawingMode: ignoreChartAction, onDataApplied: ignoreChartAction,
}
const noPriceAlerts: PriceAlert[] = []

type PaneChart = ComponentProps<typeof MarketCandlestickChart> & { symbol: string; timeframe: ChartTimeframe }
type PanePriceLines = NonNullable<PaneChart['priceAlertLines']>
type PriceLineActions = Pick<PanePriceLines, 'onPriceChange' | 'onDragChange' | 'onDeleteAlert'>
type ProfileOptions = NonNullable<PaneChart['volumeProfile']>
type PaneProfile = Omit<ProfileOptions, 'symbol' | 'precision' | 'generation' | 'connected' | 'brokerOffset' | 'onMonitor' | 'zoneSound'> & {
  monitor?: (symbol: string, timeframe: ChartTimeframe) => void
  bandSound: boolean
  pocSound: boolean
  toggleSound: (id: ChartSlot, trigger: 'band' | 'poc', enabled: boolean) => void
  playSound: ProfileOptions['zoneSound']['onChange']
}

function ChartFrame({ id, chart, source, passiveAlerts, savedDrawings, allowLegacyAlerts, priceLineActions, profile, focused, onFocus, onError, children }: {
  id: ChartSlot; chart: PaneChart; source: ChartTerminal; passiveAlerts?: PriceAlert[]; savedDrawings?: ChartDrawingRecord[]; allowLegacyAlerts: boolean
  profile?: PaneProfile
  priceLineActions: PriceLineActions; focused: boolean; onFocus: () => void
  onError: (error: Error) => void; children: ReactNode
}) {
  const [toolbar, setToolbar] = useState<HTMLDivElement | null>(null)
  const { terminalId, connected, generation, brokerId, brokerOffsetSeconds } = source
  const terminal = useMemo(() => ({ terminalId, connected, generation, brokerId, brokerOffsetSeconds }),
    [terminalId, connected, generation, brokerId, brokerOffsetSeconds])
  const { symbol, timeframe } = chart
  const alerts = usePriceAlertSubset(passiveAlerts ?? noPriceAlerts, brokerId, terminalId, allowLegacyAlerts, symbol)
  const passive = passiveAlerts !== undefined
  const passiveDrawings = useMemo(() => passive ? [
    ...(savedDrawings ?? []), ...priceAlertDrawings(alerts, symbol, timeframe),
  ] : undefined, [passive, alerts, savedDrawings, symbol, timeframe])
  const passiveLines = useMemo(() => passive && alerts.length ? { ...priceLineActions, alerts, dragEnabled: false, selectedAlertId: null } : undefined,
    [passive, alerts, priceLineActions])
  const { scope, preferences, onChangePreferences, drawingActive, onStartDrawing, replayEnd, replaySeekRevision,
    replayFocusRevision, replayAnchorTime, monitor, bandSound, pocSound, toggleSound, playSound } = profile ?? {}
  const precision = chart.precision
  const volumeProfile = useMemo(() => {
    if (!scope || !preferences || !onChangePreferences || !onStartDrawing || !toggleSound || !playSound) return
    return {
      symbol, scope, precision, generation, connected, brokerOffset: brokerOffsetSeconds,
      preferences, onChangePreferences, drawingActive: Boolean(drawingActive), onStartDrawing,
      replayEnd, replaySeekRevision, replayFocusRevision, replayAnchorTime,
      onMonitor: monitor && (() => monitor(symbol, timeframe)),
      zoneSound: { band: Boolean(bandSound), poc: Boolean(pocSound), onChange: playSound,
        onToggle: (trigger: 'band' | 'poc', enabled: boolean) => toggleSound(id, trigger, enabled) },
    }
  }, [id, symbol, timeframe, scope, precision, generation, connected, brokerOffsetSeconds,
    preferences, onChangePreferences, drawingActive, onStartDrawing, replayEnd, replaySeekRevision, replayFocusRevision,
    replayAnchorTime, monitor, bandSound, pocSound, toggleSound, playSound])
  return <ChartTerminalContext.Provider value={terminal}><div className="chart-frame" role="group" aria-label={`${symbol} ${timeframe} chart`}
    data-focused={focused} tabIndex={focused ? undefined : 0}
    onPointerDownCapture={focused ? undefined : onFocus} onFocus={focused ? undefined : onFocus}>
    {volumeProfile && <div className="market-chart-vp-toolbar" ref={setToolbar} />}
    <div className="chart-frame-plot">
      <MarketChartErrorBoundary symbol={chart.symbol} timeframe={chart.timeframe} onError={onError}>
        <MarketCandlestickChart {...chart} drawings={passiveDrawings ?? chart.drawings}
          priceAlertLines={passiveLines ?? chart.priceAlertLines} volumeProfile={volumeProfile} volumeProfileToolbar={toolbar} />
      </MarketChartErrorBoundary>
      {children}
    </div>
  </div></ChartTerminalContext.Provider>
}

export function TerminalWorkspace() {
  return <WildcardsProvider><TerminalWorkspaceContent /></WildcardsProvider>
}

function TerminalWorkspaceContent() {
  const wildcards = useWildcards()
  // Keep the selected tab as the header's target after its pane loses focus.
  const [paneFocused, setPaneFocused] = useState(true)
  const [chartViewportRefs] = useState(() => ({ 1: createRef<ChartViewport>(), 2: createRef<ChartViewport>(),
    3: createRef<ChartViewport>(), 4: createRef<ChartViewport>(), 5: createRef<ChartViewport>(), 6: createRef<ChartViewport>() }))
  const [refocusRequests, setRefocusRequests] = useState<Partial<Record<ChartSlot, { scope: string; revision: number }>>>({})
  const [viewportsByGroup, setViewportsByGroup] = useState<Record<number, Record<ChartSlot, ChartViewportMemory>>>({})
  const [chartPopup, setChartPopup] = useState<ChartTabPopup>(null)
  const dailyRangeTrigger = useRef<HTMLButtonElement>(null)
  const [bottomDockLayout, setBottomDockLayout] = useState(readBottomDockLayout)
  const [drawingPreferences, setDrawingPreferences] = useState(readDrawingToolbarPreferences)
  const [drawingPreview, setDrawingPreview] = useState<DrawingToolbarPreferences | null>(null)
  const currentDrawingPreferences = drawingPreview ?? drawingPreferences
  const applyDrawingPreferences = (preferences: DrawingToolbarPreferences) => {
    setDrawingPreferences(preferences)
    saveDrawingToolbarPreferences(preferences)
  }
  const changeBottomDockLayout = (layout: BottomDockLayout) => {
    setBottomDockLayout(layout)
    saveBottomDockLayout(layout)
  }
  const [symbolLabelPosition, setSymbolLabelPosition] = useState(readSymbolLabelPosition)
  const symbolLabelRef = useRef<HTMLDivElement>(null)
  const changeSymbolLabelPosition = (position: SymbolLabelPosition) => {
    setSymbolLabelPosition(position)
    saveSymbolLabelPosition(position)
  }
  const addChartTrigger = useRef<HTMLButtonElement>(null)
  const [msv2Enabled, setMsv2Enabled] = useState(false)
  const [reactionBand, setReactionBand] = useState(readReactionBandPreferences)
  useEffect(() => { saveReactionBandPreferences(reactionBand) }, [reactionBand])
  const [pctl, setPctl] = useState(readPctlPreferences)
  const pctlSwingStrength = useDeferredValue(pctl.swingStrength)
  useEffect(() => { savePctlPreferences(pctl) }, [pctl])
  const [ma, setMa] = useState(readMaPreferences)
  const [maSettingsAnchor, setMaSettingsAnchor] = useState<HTMLButtonElement | null>(null)
  useEffect(() => { saveMaPreferences(ma) }, [ma])
  const changeChartMaLines = useCallback((update: (lines: MaLine[]) => MaLine[]) => setMa(current => {
    const lines = update(current.lines)
    return { enabled: lines.length > 0, lines }
  }), [])
  const [volumeProfileEnabled, setVolumeProfileEnabled] = useState(false)
  const [volumeProfileSettingsOpen, setVolumeProfileSettingsOpen] = useState(false)
  const [volumeProfile, setVolumeProfile] = useState(readVolumeProfilePreferences)
  useEffect(() => { saveVolumeProfilePreferences(volumeProfile) }, [volumeProfile])
  const changeVolumeProfile = useCallback((patch: Partial<VolumeProfilePreferences>) =>
    setVolumeProfile(current => ({ ...current, ...patch })), [])
  const closeVolumeProfileSettings = useCallback(() => setVolumeProfileSettingsOpen(false), [])
  const [rankingTarget, setRankingTarget] = useState<HTMLDivElement | null>(null)
  const { marketStructure, changeMarketStructure, toggleMarketStructure, marketStructureSettingsOpen, setMarketStructureSettingsOpen,
    atrState: { preferences: atr, change: changeAtr, toggle: toggleAtr, settingsOpen: atrSettingsOpen, setSettingsOpen: setAtrSettingsOpen },
    efficiencyRatioState: { preferences: efficiencyRatio, change: changeEfficiencyRatio, toggle: toggleEfficiencyRatio,
      settingsOpen: efficiencyRatioSettingsOpen, setSettingsOpen: setEfficiencyRatioSettingsOpen },
    volume, changeVolume, changeTickDeltaView, toggleTickDeltaLine, changeTickDeltaAxis, toggleVolume, volumeSettingsOpen, setVolumeSettingsOpen,
    rsi, changeRsi, toggleRsi, rsiSettingsOpen, setRsiSettingsOpen,
    macro, toggleMacro, macroPreferences, changeMacro, macroSettingsOpen, setMacroSettingsOpen,
    timeframe, chartTabs, chartGroups, selectedTab, focusChart, addChart, closeChart, selectChartLayout, addChartGroup, selectChartGroup, deleteChartGroup,
    renameChartGroup, moveChartGroup, changeChartLabelSuffix, matchVisibleTimeframes, cycleChartFollowMode, setSoundOnVpChange,
    theme, chartAppearance, timeDisplay, activeDrawingTool, selectedDrawingId, setSelectedDrawingId,
    drawingToolbarVisible, eventIconMode, cycleEventIcons, bottomDockWindow, dockSize, settingsOpen, setSettingsOpen, marketWatch, appendActivity,
    bridge, catalogSources, publishCatalog, sourceForTab, selectInstrument, selectChartTerminal,
    marketData, activeSymbol, bars, brokerId, calendarSourceId, inspector, quote, drawings, drawingsBySymbol, pairDrawingCount,
    updateDrawingPoint, updateDrawingPoints, updateDrawingText, updatePositionWidth, handleDeleteDrawing, changeAlertDrawingDrag,
    selectSymbol, selectTimeframe, recordChartData, changeTheme, changeChartAppearance, changeTimeDisplay,
    createDrawing, chooseDrawingTool, selectCrosshair, deletePairDrawings, toggleBottomDock, exitDrawingMode,
    toggleDrawingToolbar, renderChartOverlay, sourceState, sourceLabel,
    alertFocus, viewReleaseInAlert, rightPanel, toggleRightPanel, closeRightPanel, openNews, openDetail,
    viewLedgerEvent, viewMacroRelease, returnToLedger,
    priceAlerts, chartAlerts, alertChart, leftDockTab, setLeftDockTab } = useTerminalWorkspace()
  const [priceAlertStatuses] = useState(createPriceAlertMonitorStore)
  const priceAlertSources = useMemo(() => bridge.terminals.map(terminal => {
    const brokerId = terminal.account_server ?? terminal.label
    return { terminalId: terminal.id, brokerId, connected: bridge.reachable && terminal.connected && terminal.account_server !== null,
      allowLegacy: isUniqueBroker(bridge.terminals, brokerId) }
  }), [bridge.terminals, bridge.reachable])
  const { selectAlert } = priceAlerts
  const selectedZoneId = chartAlerts.some(alert => alert.zone && alert.id === selectedDrawingId) ? selectedDrawingId : null
  const selectAlertChart = useCallback((symbol: string, frame?: ChartTimeframe, zoneId?: string, source?: AlertChartSource) => {
    const existing = source && chartTabs.tabs.find(tab => tab.terminalId === source.terminalId && (!tab.brokerId || tab.brokerId === source.brokerId)
      && tab.symbol === symbol && (!frame || tab.timeframe === frame))
    if (existing) focusChart(existing.id)
    else selectSymbol(symbol, frame, source)
    setPaneFocused(true)
    if (zoneId || selectedZoneId) setSelectedDrawingId(zoneId ?? null)
  }, [chartTabs.tabs, focusChart, selectSymbol, selectedZoneId, setSelectedDrawingId])
  const selectDrawing = useCallback((id: string | null) => {
    setSelectedDrawingId(id)
    if (id && (activeDrawingTool === 'zone-price-alert' || chartAlerts.some(alert => alert.zone && alert.id === id))) selectAlert(id)
  }, [activeDrawingTool, chartAlerts, selectAlert, setSelectedDrawingId])
  const recentEventsOpen = rightPanel === 'events', rankingOpen = rightPanel === 'ranking'
  const detailOpen = rightPanel === 'detail', newsOpen = rightPanel === 'news', dailyRangeOpen = rightPanel === 'daily-range'
  const closeRanking = useCallback(() => closeRightPanel('ranking'), [closeRightPanel])
  const toggleChartSettings = () => setSettingsOpen(current => !current)
  const settingsButtonHidden = bottomDockLayout.some(button => button.id === 'settings' && !button.visible)
  const groupId = chartGroups.activeGroupId
  const viewportScope = `${bridge.terminalId}:${brokerId}:${bridge.generation}:${groupId}`
  const refocusChart = (symbol: string) => {
    const pane = chartTabs.focused
    setRefocusRequests(current => ({ ...current, [pane]: { scope: `${viewportScope}:${symbol}`, revision: (current[pane]?.revision ?? 0) + 1 } }))
  }
  const chartViewports = viewportsByGroup[groupId]
  if (!chartViewports) setViewportsByGroup(current => ({ ...current, [groupId]: { 1: {}, 2: {}, 3: {}, 4: {}, 5: {}, 6: {} } }))
  const visiblePanes = chartTabs.panes.slice(0, chartTabs.layout)
  const visibleTabs = visiblePanes.map(id => chartTabs.tabs.find(tab => tab.id === id)!)
  const compatibleChartClocks = Boolean(brokerId && visibleTabs.every(({ id }) => sourceForTab(id).brokerId === brokerId))
  const multiPaneScope = JSON.stringify([groupId, visibleTabs.map(({ id, terminalId, symbol }) => [id, terminalId, sourceForTab(id).generation, symbol])])
  const [multiPaneRequest, setMultiPaneRequest] = useState<MultiPaneRequest | null>(null)
  const [appliedMultiPaneRequest, setAppliedMultiPaneRequest] = useState<MultiPaneRequest | null>(null)
  const [mergePaneTimelines] = useState(createSharedChartTimeline)
  const matchedRequest = compatibleChartClocks && multiPaneRequest?.scope === multiPaneScope &&
    visibleTabs.every(tab => tab.timeframe === multiPaneRequest.timeframe) ? multiPaneRequest : null
  if (multiPaneRequest && !matchedRequest) setMultiPaneRequest(null)
  const focusPane = (id: ChartSlot) => { focusChart(id); setPaneFocused(true) }
  const matchVisibleCharts = () => {
    if (!paneFocused || !compatibleChartClocks) return
    const view = chartViewportRefs[chartTabs.focused].current?.readView()
    if (!view) return
    for (const id of visiblePanes) chartViewportRefs[id].current?.matchView({ dates: view.dates }, timeframe)
    matchVisibleTimeframes()
    setMultiPaneRequest({ scope: multiPaneScope, source: chartTabs.focused, timeframe, view })
  }
  useEffect(() => {
    if (!paneFocused) return
    const clearOutsideFocus = (event: PointerEvent) => {
      const target = event.target as Element | null
      if (target?.closest?.('.chart-frame, .chart-sync-time-button, .chart-scroll-tick-button')) return
      setPaneFocused(false)
      const active = document.activeElement as HTMLElement | null
      const scope = active?.closest('.chart-frame, .chart-tab')
      if (scope && !scope.contains(target)) active?.blur()
    }
    window.addEventListener('pointerdown', clearOutsideFocus, true)
    return () => window.removeEventListener('pointerdown', clearOutsideFocus, true)
  }, [paneFocused])
  const brokerOffsetSeconds = bridge.brokerOffsetSeconds
  const priceLineActions = useMemo(() => ({ onPriceChange: priceAlerts.moveAlert,
    onDragChange: priceAlerts.setDraggingAlertId, onDeleteAlert: priceAlerts.deleteAlert }),
  [priceAlerts.moveAlert, priceAlerts.setDraggingAlertId, priceAlerts.deleteAlert])
  const focusedPriceLines = useMemo(() => ({ ...priceLineActions, alerts: chartAlerts,
    dragEnabled: !activeDrawingTool, selectedAlertId: priceAlerts.selectedAlertId }),
  [priceLineActions, chartAlerts, activeDrawingTool, priceAlerts.selectedAlertId])
  const chartScope = `${viewportScope}:${chartTabs.focused}:${activeSymbol}:${timeframe}`
  const backtestOpen = bottomDockWindow === 'backtest'
  const replayOpen = bottomDockWindow === 'replay'
  const replayInstrument = { symbol: activeSymbol, timeframe, generation: bridge.generation, terminalId: bridge.terminalId, precision: quote?.precision ?? 5,
    ticksAvailable: bridge.connected && !quote?.synthetic, detailed: reactionBand.enabled }
  const replay = useChartReplay(replayOpen, chartScope, bars, timeframeToSeconds(timeframe), brokerOffsetSeconds, backtestOpen, replayInstrument)
  const manual = useManualReplayTrades(replayOpen, chartScope, replay, replayInstrument, { brokerId, brokerOffsetSeconds }, quote)
  const backtest = useBacktest(backtestOpen, chartScope, bars, replay.latest, {
    connected: bridge.connected, generation: bridge.generation, symbol: activeSymbol, synthetic: quote?.synthetic, terminalId: bridge.terminalId,
    marketStructure, changeMarketStructure,
  })
  const trueReplay = backtest.replay.view
  const displayedBacktest = backtestOpen ? (backtest.mode === 'replay' ? trueReplay?.run : backtest.selectedRun) : undefined
  const backtestChartRun = displayedBacktest?.symbol === activeSymbol && displayedBacktest.timeframe === timeframe &&
    displayedBacktest.clock.brokerId === brokerId ? displayedBacktest : undefined
  const backtestChartTrades = backtestChartRun && (trueReplay?.result.trades ?? backtestChartRun.result.trades)
  const backtestChartThrough = trueReplay?.bars.at(-1)?.time ?? backtestChartRun?.end
  const [backtestExpansion, setBacktestExpansion] = useState<{ runId: string; entries: ReadonlySet<number> }>()
  const expandedBacktestEntries = backtestExpansion?.runId === backtestChartRun?.id ? backtestExpansion?.entries : undefined
  const toggleBacktestEntry = useCallback((runId: string, time: number) => {
    setBacktestExpansion(current => {
      const entries = new Set(current?.runId === runId ? current.entries : undefined)
      if (entries.has(time)) entries.delete(time)
      else entries.add(time)
      return { runId, entries }
    })
  }, [])
  const chartBars = trueReplay?.bars ?? replay.bars
  const backtestRiskBars = trueReplay?.closedBars ?? chartBars
  const backtestReplaying = Boolean(trueReplay && !trueReplay.finished)
  const backtestJump = useRef<{ run: BacktestRun; entry: BacktestTrade['entry']; pane: ChartSlot; group: number; requestedHistory: boolean } | null>(null)
  const applyBacktestJump = useCallback(() => {
    const jump = backtestJump.current
    if (!jump) return
    if (jump.group !== groupId || jump.pane !== chartTabs.focused || jump.run.id !== displayedBacktest?.id) {
      backtestJump.current = null
      return
    }
    if (jump.run.symbol !== activeSymbol || jump.run.timeframe !== timeframe) return
    const viewport = chartViewportRefs[jump.pane].current
    if (!viewport) return
    if (viewport.focusEntry(jump.entry.time, jump.entry.price)) {
      backtestJump.current = null
    } else if (!jump.requestedHistory && chartBars.length && jump.entry.time < chartBars[0].time) {
      jump.requestedHistory = true
      const dates = viewport.readView()?.dates
      const half = dates ? (dates.to - dates.from) / 2 : timeframeToSeconds(timeframe) * 30
      viewport.matchView({ dates: { from: jump.entry.time - half, to: jump.entry.time + half } }, timeframe)
    }
  }, [groupId, chartTabs.focused, displayedBacktest?.id, activeSymbol, timeframe, chartViewportRefs, chartBars])
  useEffect(() => { applyBacktestJump() }, [applyBacktestJump])
  const jumpToBacktestEntry = (run: BacktestRun, entry: BacktestTrade['entry']) => {
    if (run.clock.brokerId !== brokerId) return
    setBacktestExpansion({ runId: run.id, entries: new Set([entry.time]) })
    backtest.replay.pause()
    backtestJump.current = { run, entry, pane: chartTabs.focused, group: groupId, requestedHistory: false }
    if (run.symbol !== activeSymbol || run.timeframe !== timeframe) selectSymbol(run.symbol, run.timeframe)
    else applyBacktestJump()
  }
  const chartReplayEnd = trueReplay?.cutoff ?? replay.end
  const chartPause = trueReplay ? backtest.replay.pause : replay.pause
  const backtestStructureSettings = trueReplay?.run.settings
  const chartMarketStructure = useMemo(() => backtestStructureSettings ?
    { ...marketStructure, ...backtestStructureSettings, enabled: true, showAutoTrendlines: false } : marketStructure,
  [marketStructure, backtestStructureSettings])
  const chartAnchor = backtestOpen ? backtest : replay
  const chartPicking = chartAnchor.picking || !!manual.picking
  const { mode: manualMode, markTime: manualThrough, trades: manualTrades, expanded: manualExpanded, showTradeLevels: showPaperTradeLevels } = manual
  const replayClosedBars = replay.closedBars
  const paneBars = visiblePanes.map(id => id === chartTabs.focused ? chartBars : marketData.chartFeeds[id].bars)
  const matchStep = timeframeToSeconds(matchedRequest?.timeframe)
  const readyRequest = matchedRequest && (matchedRequest === appliedMultiPaneRequest || visiblePanes.every((id, i) => {
    const feed = marketData.chartFeeds[id]
    if (feed.chartStatus === 'unavailable') return true
    if (feed.chartStatus === 'loading' || feed.chartStatus === 'waiting') return false
    if (!paneBars[i].length || feed.chartHistoryComplete || feed.chartHistoryStalled || feed.chartError) return true
    return !feed.chartHistoryLoading && paneBars[i][0]?.time <= matchedRequest.view.dates.from + matchStep / 2
  })) ? matchedRequest : null
  const sharedTimeline = readyRequest ? mergePaneTimelines(paneBars) : undefined
  const applyMultiPaneRefocus = useEffectEvent((request: MultiPaneRequest) => {
    if (readyRequest !== request) return
    const viewports = visiblePanes.map(id => chartViewportRefs[id].current)
    const { dates, closedThrough, priceViewport } = request.view
    const references = closedThrough === undefined ? undefined : commonClosedPrices(paneBars, dates, matchStep, closedThrough)
    const sourceReference = references?.[visiblePanes.indexOf(request.source)]
    const zoom = priceViewport && sourceReference !== undefined ? captureMatchedPriceZoom(priceViewport, sourceReference) : undefined
    const readGutter = () => Math.max(0, ...viewports.map(viewport => viewport?.readRightGutter() ?? 0))
    let gutter = readGutter()
    viewports.forEach((viewport, i) => viewport?.applyMultiPaneView(dates, gutter, zoom, references?.[i]))
    // New price bounds can widen native tick labels. Let each layout settle
    // before using the largest gutter to give equal-width panes equal plots.
    let frame = 0
    let passes = 0
    const settle = () => {
      const measured = readGutter()
      if (measured > gutter) {
        gutter = measured
        viewports.forEach(viewport => viewport?.applyMultiPaneView(dates, gutter))
      }
      if (++passes < 3) frame = window.requestAnimationFrame(settle)
    }
    frame = window.requestAnimationFrame(settle)
    return () => window.cancelAnimationFrame(frame)
  })
  useEffect(() => {
    if (!readyRequest) return
    let cancelLayout: (() => void) | undefined
    const frame = window.requestAnimationFrame(() => {
      cancelLayout = applyMultiPaneRefocus(readyRequest)
      if (cancelLayout) setAppliedMultiPaneRequest(readyRequest)
    })
    return () => { window.cancelAnimationFrame(frame); cancelLayout?.() }
  }, [readyRequest])
  const replaying = replay.end !== null
  const pauseReplay = replay.pause
  const inspectMacroRelease = useCallback((reading: Parameters<typeof viewMacroRelease>[0]) => {
    pauseReplay()
    viewMacroRelease(reading)
  }, [pauseReplay, viewMacroRelease])
  const recordVpAlert = useCallback((message: string) => appendActivity('Chart', 'Volume Profile alert', message), [appendActivity])
  const vpAlerts = useProfileAlerts(brokerId, recordVpAlert)
  const enableVpSound = vpAlerts.enableSound
  const toggleVpZoneSound = useCallback((id: ChartSlot, trigger: 'band' | 'poc', enabled: boolean) => {
    setSoundOnVpChange(id, trigger, enabled)
    if (enabled) enableVpSound()
  }, [setSoundOnVpChange, enableVpSound])
  const [vpReplayTestScope, setVpReplayTestScope] = useState<string | null>(null)
  const vpReplayScope = `${brokerId}:${bridge.generation}:${groupId}:${activeSymbol}:${timeframe}`
  if (vpReplayTestScope !== null && (!replaying || vpReplayTestScope !== vpReplayScope)) setVpReplayTestScope(null)
  const vpReplayMonitor = vpAlerts.monitors.find(monitor => monitor.symbol === activeSymbol)
  const vpReplayTesting = replaying && bridge.connected && vpReplayTestScope === vpReplayScope && Boolean(vpReplayMonitor)
  const { monitor: addProfileMonitor } = vpAlerts
  const openLeftDock = marketWatch.open
  const monitorFromProfile = useCallback((symbol: string, timeframe: ChartTimeframe) => {
    addProfileMonitor(symbol, timeframe, volumeProfile.autoLookbackMinutes)
    setLeftDockTab('vp-alerts')
    openLeftDock()
  }, [addProfileMonitor, volumeProfile.autoLookbackMinutes, setLeftDockTab, openLeftDock])
  const setWildcardPlacing = wildcards.setPlacing
  const startProfileDrawing = useCallback(() => {
    selectCrosshair()
    setWildcardPlacing(false)
  }, [selectCrosshair, setWildcardPlacing])
  const syntheticQuote = quote?.synthetic === true
  const tickActivityOpen = volume.enabled && (syntheticQuote || volume.mode === 'tick-delta')
  const showTickDelta = !trueReplay && (tickActivityOpen || volume.tickDeltaLabels.position !== 'off')
  const tickDelta = useMemo(() => showTickDelta ? {
    showPane: tickActivityOpen,
    tickDeltaView: volume.tickDeltaView, onTickDeltaViewChange: changeTickDeltaView,
    tickDeltaLines: volume.tickDeltaLines, onToggleTickDeltaLine: toggleTickDeltaLine,
    tickDeltaAxis: volume.tickDeltaAxis, onTickDeltaAxisChange: changeTickDeltaAxis,
    symbol: activeSymbol, timeframe, synthetic: syntheticQuote, canRank: brokerId === 'Pepperstone-Demo',
    connected: bridge.connected, generation: bridge.generation, upColor: volume.upColor, downColor: volume.downColor,
    totalTicksColor: volume.totalTicksColor, tickDeltaColor: volume.tickDeltaColor,
    redCandleDivergenceColor: volume.redCandleDivergenceColor, greenCandleDivergenceColor: volume.greenCandleDivergenceColor,
    tickDeltaDotsVisible: volume.tickDeltaDotsVisible, totalTicksDotsVisible: volume.totalTicksDotsVisible,
  } : undefined, [showTickDelta, tickActivityOpen, volume, changeTickDeltaView, toggleTickDeltaLine, changeTickDeltaAxis,
    activeSymbol, timeframe, syntheticQuote, brokerId, bridge.connected, bridge.generation])
  const [sessionCursorTime, setSessionCursorTime] = useState<number | null>(null)
  const switchGroup = (id: number) => {
    if (id === groupId) return
    setSessionCursorTime(null)
    setPaneFocused(true)
    selectChartGroup(id)
  }
  const removeGroup = (id: number) => {
    setViewportsByGroup(current => {
      const next = { ...current }
      delete next[id]
      return next
    })
    setChartPopup(null)
    if (id === groupId) {
      setSessionCursorTime(null)
      setPaneFocused(true)
    }
    deleteChartGroup(id)
  }
  const [heatmapStarted, setHeatmapStarted] = useState(false)
  if ((bottomDockWindow === 'heatmap' || rankingOpen) && !heatmapStarted) setHeatmapStarted(true)
  const showHeatmapNews = useCallback((date: string) => {
    const selection = heatmapNewsSelection(date, { brokerId, brokerOffsetSeconds })
    if (selection) { selectNewsDate(selection); openNews() }
  }, [brokerId, brokerOffsetSeconds, openNews])
  const searchMarketWatch = marketWatch.search
  const openHeatmapInstrument = useCallback((rowId: string) => {
    if (rowId.startsWith('symbol:')) selectSymbol(rowId.slice(7))
    else if (rowId.startsWith('basket:')) {
      setLeftDockTab('market-watch')
      searchMarketWatch(rowId.slice(7))
    }
  }, [selectSymbol, setLeftDockTab, searchMarketWatch])
  const ledgerCurrencies = chartEventCurrencies(activeSymbol)
  const ledgerSupported = ledgerCurrencies.length === 2
  const openLedgerDetail = useCallback(() => { openDetail() }, [openDetail])
  const pickerScope = !chartPicking && !trueReplay && (ledgerSupported || detailOpen) && (bottomDockWindow === 'ledger' || detailOpen) && replay.bars.length && brokerClockProfile(brokerId) && !activeDrawingTool && !wildcards.placing && !wildcards.editor
    ? `${brokerId}:${activeSymbol}:${timeframe}` : null
  const wildcardIconsVisible = eventIconMode === 'wildcards' || eventIconMode === 'all'
  const [tradeDraftState, setTradeDraftState] = useState<{ scope: string; draft: TradeChartDraft } | null>(null)
  const [chartTradeSelection, setChartTradeSelection] = useState<{ position: Position; scope: string }>()
  const [paperDraft, setPaperDraft] = useState<TradeChartDraft | null>(null)
  const [paperLadderReveal, setPaperLadderReveal] = useState(0)
  const selectPaperLadder = useCallback((id: number, show?: boolean) => {
    const open = show ?? (!!paperDraft || !manualExpanded?.has(id))
    showPaperTradeLevels(id, open)
    if (open) setPaperLadderReveal(value => value + 1)
  }, [manualExpanded, paperDraft, showPaperTradeLevels])
  const [tradeAccountState, setTradeAccountState] = useState<{ scope: string; account: TradeEntryChartRows } | null>(null)
  const [tradeEntry, setTradeEntry] = useState<{ scope: string; account: string; key: string; unavailable?: boolean } | null>(null)
  const tradeEntryOpen = bottomDockWindow === 'trade-entry'
  const tradeUiScope = `${viewportScope}:${bridge.accountLogin}:${chartTabs.focused}`
  const tradeDraft = tradeDraftState?.scope === tradeUiScope ? tradeDraftState.draft : null
  const tradeAccount = tradeAccountState?.scope === tradeUiScope ? tradeAccountState.account : null
  const setTradeDraft = useCallback((draft: TradeChartDraft | null) => {
    setTradeDraftState(current => draft ? { scope: tradeUiScope, draft } : current?.scope === tradeUiScope ? null : current)
  }, [tradeUiScope])
  const setTradeAccount = useCallback((account: TradeEntryChartRows | null) => {
    setTradeAccountState(current => account ? { scope: tradeUiScope, account } : current?.scope === tradeUiScope ? null : current)
  }, [tradeUiScope])
  const tradeChartLive = tradeEntryOpen && bridge.connected && chartReplayEnd === null && Boolean(quote && !quote.synthetic)
  const tradeAccountScope = `${tradeAccount?.server}:${tradeAccount?.login}`
  const tradeLadderScope = `${chartScope}:${tradeAccountScope}`
  const selectChartTrade = useCallback((position: Position) => setChartTradeSelection({ position, scope: tradeLadderScope }), [tradeLadderScope])
  if (chartTradeSelection && (!tradeChartLive || chartTradeSelection.scope !== tradeLadderScope)) setChartTradeSelection(undefined)
  const focusedTradeRows = useMemo(() => tradeAccount?.rows.filter(row => row.trade.symbol === activeSymbol) ?? [], [activeSymbol, tradeAccount])
  const dockTradeDraft = tradeChartLive ? tradeDraft : replayOpen ? paperDraft : null
  const activeTradeDraft = dockTradeDraft?.symbol === activeSymbol && chartBars.length ? dockTradeDraft : null
  const tradeEntryTicket = activeTradeDraft?.entryPrice === undefined ? activeTradeDraft?.ticket : undefined
  const tradeEntryExpanded = useMemo(() => new Set(tradeEntryTicket ? [tradeEntryTicket] : []), [tradeEntryTicket])
  const tradeDragEnabled = !!activeTradeDraft && !activeDrawingTool && !wildcards.placing && !wildcards.editor
  const ladderInteractive = !activeDrawingTool && !wildcards.placing && !wildcards.editor && !chartPicking
  const liveLadderInteractive = tradeChartLive && ladderInteractive
  const { priceStep: paperPriceStep, startLadderEdit, previewLadder, editLadder } = manual
  const paperLadder = useMemo(() => replayOpen && ladderInteractive && !activeTradeDraft && paperPriceStep > 0 ? {
    step: paperPriceStep, start: startLadderEdit, preview: previewLadder, commit: editLadder,
  } : undefined, [replayOpen, ladderInteractive, activeTradeDraft, paperPriceStep, startLadderEdit, previewLadder, editLadder])
  const paperDraftTicket = replayOpen && paperDraft?.entryPrice === undefined ? paperDraft?.ticket : undefined
  const paperChartTrades = useMemo(() => paperDraftTicket === undefined ? manualTrades : manualTrades.map(trade =>
    String(trade.id) === paperDraftTicket ? { ...trade, draftLevels: true } : trade), [manualTrades, paperDraftTicket])
  const { chartStatus, chartHistoryComplete, chartHistoryStalled, chartHistoryLoading, requestOlderBars } = marketData
  const tradeStep = timeframeToSeconds(timeframe)
  const milestoneCandle = useCallback((time: number) => time < chartBars[0]?.time ? 'before-history' as const
    : tradeEntryCandle(chartBars, time, tradeStep)?.time, [chartBars, tradeStep])
  const tradeEntryRow = tradeEntry && focusedTradeRows.find(row => rowKey(row) === tradeEntry.key)
  if (tradeEntry && (!tradeChartLive || tradeEntry.scope !== chartScope || tradeEntry.account !== tradeAccountScope))
    setTradeEntry(null)
  const tradeEntryCandleName = tradeEntryRow?.kind === 'limit' ? 'placement candle' : 'entry candle'
  useEffect(() => {
    if (!tradeEntry || (tradeEntry.unavailable && tradeEntryRow) || !tradeChartLive || tradeEntry.scope !== chartScope) return
    const frame = window.requestAnimationFrame(() => {
      // Show entry can check a closed trade and publish its arrow in the same commit.
      if (!tradeEntryRow) { setTradeEntry(null); return }
      const { time, entry } = tradeEntryRow.trade
      const bar = tradeEntryCandle(chartBars, time, tradeStep)
      if (bar) {
        const located = chartViewportRefs[chartTabs.focused].current?.focusEntry(bar.time, entry,
          { defaultZoom: true, revealPrice: tradeEntryRow.kind !== 'position' })
        setTradeEntry(located ? null : { ...tradeEntry, unavailable: true })
      } else if (chartStatus === 'unavailable' || (chartStatus === 'live' && !chartBars.length) || (chartBars.length &&
        (time >= chartBars[0].time || chartHistoryComplete || chartHistoryStalled))) {
        setTradeEntry({ ...tradeEntry, unavailable: true })
      } else if (chartBars.length && !chartHistoryLoading) {
        requestOlderBars()
      }
    })
    return () => window.cancelAnimationFrame(frame)
  }, [tradeEntry, tradeEntryRow, tradeChartLive, chartScope, chartBars, chartTabs.focused, chartViewportRefs, tradeStep, chartStatus,
    chartHistoryComplete, chartHistoryStalled, chartHistoryLoading, requestOlderBars])
  const showTradeChart = (symbol: string, refocus = true) => {
    selectCrosshair()
    wildcards.setPlacing(false)
    if (symbol === activeSymbol) return
    if (refocus) refocusChart(symbol)
    selectSymbol(symbol)
  }
  const showTradeEntry = (row: TradeEntryChartRow) => {
    const { symbol, time } = row.trade
    showTradeChart(symbol, false)
    if (symbol === activeSymbol && chartHistoryStalled && time < chartBars[0]?.time) requestOlderBars()
    setTradeEntry({ scope: `${viewportScope}:${chartTabs.focused}:${symbol}:${timeframe}`, account: tradeAccountScope, key: rowKey(row) })
  }
  const renderChartWithLedger = useCallback((chartApi: IChartApi, seriesApi: ISeriesApi<'Candlestick', Time>) => <>
    {renderChartOverlay(chartApi, chartReplayEnd === null ? undefined : { bars: chartBars, end: chartReplayEnd, pause: chartPause })}
    {tradeChartLive && focusedTradeRows.length > 0 && <TradeEntryMarkers key={tradeLadderScope}
      chart={chartApi} series={seriesApi} rows={focusedTradeRows} bars={chartBars} step={tradeStep}
      expanded={tradeEntryExpanded} onToggle={liveLadderInteractive ? selectChartTrade : undefined} closedInteractive={liveLadderInteractive} />}
    {activeTradeDraft && <TradeChartLevels key={`${brokerId}:${activeSymbol}:${timeframe}:${activeTradeDraft.entryPrice === undefined ? 'position' : 'limit'}:${activeTradeDraft.ticket ?? 'draft'}`}
      chartApi={chartApi} seriesApi={seriesApi} draft={activeTradeDraft} dragEnabled={tradeDragEnabled} milestoneCandle={milestoneCandle} />}
    {backtestChartRun && !!backtestChartTrades?.length && backtestChartThrough !== undefined && !activeDrawingTool &&
      <BacktestChartLayer key={backtestChartRun.id} chartApi={chartApi} seriesApi={seriesApi} trades={backtestChartTrades}
        bars={backtestRiskBars} through={backtestChartThrough} replaying={backtestReplaying}
        precision={backtestChartRun.precision} expanded={expandedBacktestEntries}
        onToggle={time => toggleBacktestEntry(backtestChartRun.id, time)} />}
    {!backtestOpen && manualTrades.length > 0 && manualThrough !== undefined && !activeDrawingTool &&
      <BacktestChartLayer key={`${chartScope}:${manualMode}`} chartApi={chartApi} seriesApi={seriesApi} trades={paperChartTrades}
        bars={replayClosedBars} through={manualThrough} replaying label={manualMode === 'live' ? 'Live paper' : 'Replay'} precision={replayInstrument.precision}
        expanded={manualExpanded} onToggle={selectPaperLadder} formatMove={formatPaperChartMove} edit={paperLadder} reveal={paperLadderReveal} />}
    <LedgerCandlePicker chartApi={chartApi} bars={chartBars} />
    <WildcardChartLayer chartApi={chartApi} seriesApi={seriesApi} bars={chartBars} step={timeframeToSeconds(timeframe)} visible={wildcardIconsVisible} context={`${brokerId}:${activeSymbol}:${timeframe}`} />
  </>, [renderChartOverlay, chartBars, chartReplayEnd, chartPause, timeframe, wildcardIconsVisible, brokerId, activeSymbol, activeTradeDraft, activeDrawingTool,
    focusedTradeRows, tradeStep, tradeDragEnabled, tradeChartLive, tradeEntryExpanded, tradeLadderScope, chartScope, milestoneCandle,
    liveLadderInteractive, paperLadder, selectChartTrade,
    backtestChartRun, backtestChartTrades, backtestChartThrough, backtestRiskBars, backtestReplaying, expandedBacktestEntries, toggleBacktestEntry,
    backtestOpen, manualMode, manualTrades, paperChartTrades, manualThrough, replayClosedBars, replayInstrument.precision, manualExpanded, selectPaperLadder, paperLadderReveal])
  const closeRsiSettings = useCallback(() => setRsiSettingsOpen(false), [setRsiSettingsOpen])
  const closeAtrSettings = useCallback(() => setAtrSettingsOpen(false), [setAtrSettingsOpen])
  const closeEfficiencyRatioSettings = useCallback(() => setEfficiencyRatioSettingsOpen(false), [setEfficiencyRatioSettingsOpen])
  const closeMarketStructureSettings = useCallback(() => setMarketStructureSettingsOpen(false), [setMarketStructureSettingsOpen])
  const closeVolumeSettings = useCallback(() => setVolumeSettingsOpen(false), [setVolumeSettingsOpen])
  const closeMacroSettings = useCallback(() => setMacroSettingsOpen(false), [setMacroSettingsOpen])
  const toggleMacroSeries = useCallback((metric: MacroMetric) => changeMacro(toggleMacroMetric(macroPreferences, metric)), [macroPreferences, changeMacro])
  const toggleMacroForecastSeries = useCallback((metric: MacroMetric) => changeMacro(toggleMacroForecast(macroPreferences, metric)), [macroPreferences, changeMacro])
  const toggleMacroNumberSeries = useCallback((metric: MacroMetric) => changeMacro(toggleMacroNumbers(macroPreferences, metric)), [macroPreferences, changeMacro])
  const selectMacroSeries = useCallback((metric: MacroMetric) => changeMacro(selectMacroMetric(macroPreferences, metric)), [macroPreferences, changeMacro])
  const changeVolumeAxis = useCallback((axisTarget: typeof volume.axisTarget) => changeVolume({ ...volume, axisTarget,
    ...(volume.mode === 'raw' && axisTarget === 'relative' ? { relativeLineVisible: true } : {}),
    ...(volume.mode === 'raw' && axisTarget === 'volume' && !volume.barsVisible && !volume.averageVisible ? { barsVisible: true } : {}),
  }), [volume, changeVolume])
  const toggleVolumeLayer = useCallback((layer: 'barsVisible' | 'relativeLineVisible' | 'averageVisible') => changeVolume({ ...volume, [layer]: !volume[layer] }), [volume, changeVolume])
  const recordChartTrace = useCallback((trace: string) => appendActivity('Chart', 'Timeframe trace', trace), [appendActivity])
  return (
    <BridgeConnectionContext.Provider value={bridge}>
    <DisplayClockProvider brokerId={brokerId} brokerOffsetSeconds={brokerOffsetSeconds} preference={timeDisplay}>
    {catalogSources.map(({ terminalId, connected, generation, brokerId, brokerOffsetSeconds }) =>
      <TerminalMarketFeed key={terminalId} terminalId={terminalId} connected={connected} generation={generation}
        brokerId={brokerId} brokerOffsetSeconds={brokerOffsetSeconds}
        enrich={!marketWatch.collapsed && leftDockTab === 'market-watch' && marketWatch.metric === 'daily'}
        selected={terminalId === bridge.terminalId ? selectedTab?.symbol ?? '' : ''} onFeed={publishCatalog} />)}
    {priceAlertSources.map(source => {
      const market = catalogSources.find(item => item.terminalId === source.terminalId)!
      return <PriceAlertSourceMonitor key={source.terminalId} terminalId={source.terminalId} brokerId={source.brokerId}
        allowLegacy={source.allowLegacy} quotes={market.marketWatch.symbols}
        live={source.connected && market.marketWatch.marketWatchStatus === 'live'} generation={market.generation}
        chart={source.terminalId === bridge.terminalId ? alertChart : undefined}
        alerts={priceAlerts.alerts} monitoring={priceAlerts.monitoring} statuses={priceAlertStatuses} />
    })}
    <NewsSoundAlerts />
    <PriceAlertDeliveryNotice controller={priceAlerts} />
    {bridge.connected && vpAlerts.monitors.map(monitor =>
      <ProfileAlertMonitor key={`${brokerId}:${bridge.generation}:${monitor.symbol}:${monitor.timeframe}:${monitor.lookbackMinutes}:${volumeProfile.pocTiming}`}
        monitor={monitor} quote={marketData.symbols.find(item => item.symbol === monitor.symbol)} timing={volumeProfile.pocTiming}
        generation={bridge.generation} offset={brokerOffsetSeconds} onReading={vpAlerts.onReading} onEvents={vpAlerts.onEvents} />)}
    {vpReplayTesting && !replay.picking && vpReplayMonitor && bars[replay.index] &&
      <ReplayProfileAlertMonitor key={`${vpReplayScope}:${volumeProfile.autoLookbackMinutes}:${replay.focusRevision}:${replay.anchor}`}
        monitor={vpReplayMonitor} bars={bars} index={replay.index} step={timeframeToSeconds(timeframe)}
        lookback={volumeProfile.autoLookbackMinutes} generation={bridge.generation} offset={brokerOffsetSeconds}
        precision={quote?.precision ?? 5} onReading={vpAlerts.onReading} onEvents={vpAlerts.onEvents} />}
    <LedgerProvider broker={calendarSourceId} enabled={ledgerCurrencies.length > 0 && (detailOpen || bottomDockWindow === 'ledger')} pickerScope={pickerScope} currencies={ledgerCurrencies}>
    <div className={`terminal-shell${bottomDockWindow ? ' bottom-dock-open' : ''}`}
      style={{ '--bottom-dock-height': `${dockSize.height}px` } as CSSProperties}>
      <main className={`terminal-workspace${marketWatch.collapsed ? ' market-watch-collapsed' : ''}`}>
        <LeftDockPanel
          marketWatch={marketWatch}
          symbols={marketData.symbols}
          selectedSymbol={activeSymbol}
          timeframe={timeframe}
          brokerId={brokerId}
          terminals={catalogSources}
          focusedTerminalId={bridge.terminalId}
          onSelectInstrument={selectInstrument}
          onSelectAlertChart={selectAlertChart}
          selectedZoneId={selectedZoneId}
          activeTab={leftDockTab}
          onSelectTab={setLeftDockTab}
          priceAlerts={priceAlerts}
          priceAlertSources={priceAlertSources}
          priceAlertStatuses={priceAlertStatuses}
          drawingTool={activeDrawingTool}
          drawingEnabled={!trueReplay && Boolean(brokerId && quote && priceAlerts.live)}
          onCreatePriceAlert={chooseDrawingTool}
          armedVpAlerts={vpAlerts.monitors.length}
          vpAlerts={<VolumeProfileAlertsDock controller={vpAlerts} symbol={activeSymbol} lookback={volumeProfile.autoLookbackMinutes}
            timeframe={timeframe} timing={volumeProfile.pocTiming} canMonitor={Boolean(brokerId && bridge.connected)} onSelectSymbol={selectSymbol}
            replayTest={replaying ? { enabled: vpReplayTesting, available: Boolean(bridge.connected && vpReplayMonitor), change: enabled => {
              if (enabled) vpAlerts.enableSound()
              setVpReplayTestScope(enabled ? vpReplayScope : null)
            } } : undefined} />}
        />

        <section className="chart-workspace" aria-label={activeSymbol ? `${activeSymbol} chart workspace` : 'Chart workspace'}
          style={{ ...drawingStyleVariables(currentDrawingPreferences), '--chart-watermark-left': `${symbolLabelPosition.x}px`,
            '--chart-watermark-top': `${symbolLabelPosition.y}px` } as CSSProperties}>
          <ChartWorkspaceHeader
            sessionCursorTime={chartAppearance.showSessionCursor ? sessionCursorTime : null}
            marketWatch={marketWatch}
            marketWatchLive={marketData.marketWatchStatus === 'live'}
            symbol={activeSymbol}
            brokerId={brokerId}
            quote={quote}
            timeframe={timeframe}
            onSelectTimeframe={selectTimeframe}
            onRefocus={() => refocusChart(activeSymbol)}
            refocusDisabled={!bars.length}
            onMatchVisibleCharts={matchVisibleCharts}
            matchVisibleChartsDisabled={!compatibleChartClocks || !paneFocused || !bars.length || visiblePanes.length < 2}
            matchVisibleChartsHint={visiblePanes.length > 1 && !compatibleChartClocks ? 'Refocus requires charts on the same broker server.' : undefined}
            chartFollowMode={selectedTab?.chartFollowMode}
            chartFollowDisabled={!selectedTab || chartPicking}
            onCycleChartFollowMode={cycleChartFollowMode}
            msv2Enabled={msv2Enabled}
            onToggleMsv2={() => setMsv2Enabled(enabled => !enabled)}
            reactionBand={reactionBand} onChangeReactionBand={setReactionBand}
            pctl={pctl}
            onTogglePctl={() => setPctl(current => ({ ...current, enabled: !current.enabled }))}
            onChangePctlSwingStrength={swingStrength => setPctl(current => ({ ...current, swingStrength }))}
            volumeProfileEnabled={volumeProfileEnabled}
            onToggleVolumeProfile={() => {
              if (!volumeProfileEnabled && (selectedTab?.soundOnVpChange || selectedTab?.soundOnVpPocChange)) enableVpSound()
              setVolumeProfileEnabled(value => !value)
            }}
            onOpenVolumeProfileSettings={() => setVolumeProfileSettingsOpen(true)}
            marketStructure={marketStructure}
            onChangeMarketStructure={changeMarketStructure}
            onToggleMarketStructure={toggleMarketStructure}
            onOpenMarketStructureSettings={() => setMarketStructureSettingsOpen(true)}
            efficiencyRatioEnabled={efficiencyRatio.enabled}
            onToggleEfficiencyRatio={toggleEfficiencyRatio}
            onOpenEfficiencyRatioSettings={() => setEfficiencyRatioSettingsOpen(true)}
            atrEnabled={atr.enabled}
            onToggleAtr={toggleAtr}
            onOpenAtrSettings={() => setAtrSettingsOpen(true)}
            volumeEnabled={volume.enabled}
            onToggleVolume={toggleVolume}
            onOpenVolumeSettings={() => setVolumeSettingsOpen(true)}
            rsiEnabled={rsi.enabled}
            onToggleRsi={toggleRsi}
            onOpenRsiSettings={() => setRsiSettingsOpen(true)}
            maEnabled={ma.enabled}
            onToggleMa={() => setMa(current => ({
              enabled: !current.enabled, lines: current.lines.length ? current.lines : [createMaLine(current.lines)],
            }))}
            maSettingsOpen={maSettingsAnchor !== null}
            onOpenMaSettings={anchor => setMaSettingsAnchor(current => current ? null : anchor)}
            macroEnabled={macro.enabled}
            onToggleMacro={toggleMacro}
            onOpenMacroSettings={() => setMacroSettingsOpen(true)}
            eventIconMode={eventIconMode}
            onCycleEventIcons={cycleEventIcons}
            drawingToolbarVisible={drawingToolbarVisible}
            onToggleDrawingToolbar={toggleDrawingToolbar}
            recentEventsOpen={recentEventsOpen}
            onToggleRecentEvents={() => toggleRightPanel('events')}
            rankingOpen={rankingOpen}
            onToggleRanking={() => toggleRightPanel('ranking')}
            newsOpen={newsOpen}
            onToggleNews={() => toggleRightPanel('news')}
            detailOpen={detailOpen}
            onToggleDetail={() => toggleRightPanel('detail')}
            dailyRangeOpen={dailyRangeOpen}
            dailyRangeTrigger={dailyRangeTrigger}
            onToggleDailyRange={() => toggleRightPanel('daily-range')}
          />
          <ChartTabStrip state={chartTabs} chartGroups={chartGroups} paneFocused={paneFocused} terminals={catalogSources}
            popup={chartPopup} setPopup={setChartPopup} onFocus={focusPane} onLayout={selectChartLayout}
            chartSettings={settingsButtonHidden ? { open: settingsOpen, toggle: toggleChartSettings } : undefined}
            onAddChart={instrument => { addChart(instrument); setPaneFocused(true) }} onCancelAdd={() => addChartTrigger.current?.focus()}
            onAddGroup={() => { setChartPopup(null); setPaneFocused(false); setSessionCursorTime(null); addChartGroup() }}
            onSelectGroup={switchGroup} onRenameGroup={renameChartGroup} onDeleteGroup={removeGroup} onMoveGroup={moveChartGroup} onClose={id => {
              setViewportsByGroup(current => ({ ...current, [groupId]: { ...current[groupId], [id]: {} } }))
              closeChart(id)
            }} />
          <div className="chart-workspace-row">
            <div className="chart-grid" data-layout={chartTabs.layout}>
              {visiblePanes.map((id) => {
                const tab = chartTabs.tabs.find(tab => tab.id === id)!
                const paneSource = sourceForTab(id)
                const liveServer = catalogSources.find(source => source.terminalId === tab.terminalId)?.brokerId
                const chooseBroker = tab.terminalId === null || Boolean(liveServer && tab.brokerId && liveServer !== tab.brokerId)
                const focused = id === chartTabs.focused
                const feed = marketData.chartFeeds[id]
                const symbol = feed.activeSymbol
                const paneTimeframe = tab.timeframe
                const paneQuote = focused ? quote : paneSource.marketWatch.symbols.find(item => item.symbol === symbol)
                const paneBars = focused ? chartBars : feed.bars
                const spreadQuote = chartAppearance.priceLineMode === 'spread' && paneSource.marketWatch.marketWatchStatus === 'live' &&
                  feed.chartStatus === 'live' && (!focused || chartReplayEnd === null) && !paneQuote?.synthetic ? paneQuote : undefined
                const refocus = refocusRequests[id]
                const focusedControls = focused ? {
                  replayEnd: chartReplayEnd, replaySeekRevision: trueReplay?.focus ?? replay.seekRevision,
                  replayFocusRevision: trueReplay?.focus ?? replay.focusRevision,
                  replayAdvanceRevision: trueReplay?.advance ?? replay.advanceRevision,
                  onReplayStep: replaying && !chartPicking ? replay.stepBy : undefined,
                  onReplayTogglePlay: replaying && !chartPicking ? replay.togglePlay : undefined,
                  liveCandleJump: chartReplayEnd === null && !chartPicking ? replay.jump : undefined,
                  replayAnchor: chartPicking || chartAnchor.anchor !== null ? {
                    anchor: chartAnchor.anchor, onPick: manual.picking ? manual.pickEntry : chartAnchor.picking ? chartAnchor.pickAnchor : undefined,
                    onCancel: manual.picking ? manual.cancelPicking : chartAnchor.cancelPicking,
                  } : undefined,
                  onSessionCursor: chartAppearance.showSessionCursor ? setSessionCursorTime : undefined,
                  volume: quote?.synthetic || volume.mode === 'tick-delta' ? undefined : volume,
                  tickDeltaLabels: volume.tickDeltaLabels,
                  tickDelta,
                  marketStructure: chartMarketStructure, replayClosedBars: trueReplay?.closedBars ?? (replay.partial ? replay.closedBars : undefined),
                  atr, efficiencyRatio, onChangeVolumeAxis: changeVolumeAxis, onToggleVolumeLayer: toggleVolumeLayer, rsi, ma, macro,
                  msv2Enabled,
                  reactionBand,
                  reactionHistoryGeneration: bridge.connected ? bridge.generation : undefined,
                  reactionQuoteGeneration: bridge.connected && !paneQuote?.synthetic && !trueReplay ? bridge.generation : undefined,
                  msv2AlertsAvailable: Boolean(!trueReplay && brokerId && quote && priceAlerts.live && feed.chartStatus === 'live'),
                  pctlSwingStrength: pctl.enabled ? pctlSwingStrength : undefined,
                  onToggleMacroMetric: toggleMacroSeries, onToggleMacroForecast: toggleMacroForecastSeries, onToggleMacroNumbers: toggleMacroNumberSeries,
                  onChangeMacroPreferences: changeMacro, onSelectMacroMetric: selectMacroSeries, onInspectMacroRelease: inspectMacroRelease,
                  activeDrawingTool: chartPicking ? null : activeDrawingTool,
                  drawings, selectedDrawingId, onSelectDrawing: selectDrawing, onCreateDrawing: createDrawing,
                  onUpdateDrawingPoint: updateDrawingPoint, onUpdateDrawingPoints: updateDrawingPoints, onDrawingDragChange: changeAlertDrawingDrag,
                  onUpdatePositionWidth: updatePositionWidth, onUpdateDrawingText: updateDrawingText, onDeleteDrawing: handleDeleteDrawing,
                  onExitDrawingMode: exitDrawingMode, onDataApplied: recordChartData, onChartTrace: recordChartTrace,
                  renderChartOverlay: chartPicking ? undefined : renderChartWithLedger,
                } : inactiveChartControls

                return <DisplayClockProvider key={`${groupId}:${id}`} brokerId={paneSource.brokerId}
                  brokerOffsetSeconds={paneSource.brokerOffsetSeconds} preference={timeDisplay}>
                  <ChartFrame id={id} source={paneSource} passiveAlerts={!focused ? priceAlerts.alerts : undefined}
                  savedDrawings={!focused ? drawingsBySymbol.get(drawingInstrumentKey(symbol,
                    tab.terminalId ? `${tab.terminalId}:${paneSource.brokerId}` : undefined)) : undefined}
                  allowLegacyAlerts={isUniqueBroker(paneSource.terminals, paneSource.brokerId)} priceLineActions={priceLineActions}
                  focused={focused && paneFocused} onFocus={() => focusPane(id)}
                  onError={error => appendActivity('Chart', 'Chart error caught', error.message, { severity: 'error' })}
                  profile={volumeProfileEnabled && (!focused || !trueReplay) ? {
                    scope: `${paneSource.terminalId}:${paneSource.generation}:${groupId}:${id}:${symbol}`,
                    replayEnd: focused ? replay.end : null, replaySeekRevision: focused ? replay.seekRevision : undefined,
                    replayFocusRevision: focused ? replay.focusRevision : undefined, replayAnchorTime: focused ? replay.anchor : undefined,
                    drawingActive: !focused || Boolean(activeDrawingTool || wildcards.placing || wildcards.editor || chartPicking),
                    onStartDrawing: startProfileDrawing, preferences: volumeProfile, onChangePreferences: changeVolumeProfile,
                    monitor: focused && paneSource.connected ? monitorFromProfile : undefined,
                    bandSound: tab.soundOnVpChange === true, pocSound: tab.soundOnVpPocChange === true,
                    toggleSound: toggleVpZoneSound, playSound: focused ? vpAlerts.playConfiguredSound : ignoreChartAction,
                  } : undefined}
                  chart={{ ...focusedControls, symbol, bars: paneBars, timeframe: paneTimeframe, zoneStyle: currentDrawingPreferences.zoneAlert,
                    liveBid: spreadQuote?.bid, liveAsk: spreadQuote?.ask,
                    fitContentKey: `${paneSource.terminalId}:${symbol}:${paneTimeframe}`, viewportMemory: chartViewports?.[id], timeViewportRef: chartViewportRefs[id], sharedTimeline,
                    chartFollowMode: tab.chartFollowMode,
                    precision: paneQuote?.precision ?? 5, theme, appearance: chartAppearance, timeDisplay,
                    refocusRequest: refocus?.scope === `${viewportScope}:${symbol}` ? refocus.revision : undefined,
                    hasDailyCloseHistory: paneQuote?.synthetic === true && paneTimeframe === 'D1' && paneBars.some(bar => bar.closeOnly),
                    readOnlyDrawings: !focused,
                    priceAlertLines: focused && !chartPicking && !trueReplay ? focusedPriceLines : undefined,
                    hasOlderData: !feed.chartHistoryComplete, isLoadingOlderData: feed.chartHistoryLoading,
                    onRequestOlderData: feed.requestOlderBars,
                  }}>
                  {focused && vpAlerts.notice && <div className="vp-alert-notice" role="status">{vpAlerts.notice}
                    <button type="button" onClick={vpAlerts.dismissNotice} aria-label="Dismiss VP alert">×</button></div>}
                  <MarketDataNotice status={feed.chartStatus} symbol={symbol} timeframe={paneTimeframe} error={feed.chartError} chooseBroker={chooseBroker} />
                  {feed.chartStatus === 'live' && feed.chartHistoryLoading && <CandleHistoryLoadingNotice symbol={symbol} timeframe={paneTimeframe} />}
                  {focused && drawingToolbarVisible && <FloatingDrawingToolbar
                    key={activeSymbol}
                    symbol={activeSymbol}
                    activeTool={activeDrawingTool}
                    drawingCount={pairDrawingCount}
                    onSelectCrosshair={() => { wildcards.setPlacing(false); selectCrosshair() }}
                    onToolChange={tool => { wildcards.setPlacing(false); chooseDrawingTool(tool) }}
                    wildcardActive={wildcards.placing}
                    wildcardDisabled={!wildcards.snapshot || !bars.length || !brokerClockProfile(brokerId)}
                    onAddWildcard={() => { selectCrosshair(); wildcards.setPlacing(value => !value) }}
                    onClearPair={deletePairDrawings}
                    priceAlertDisabled={!!trueReplay || !brokerId || !quote || !priceAlerts.live}
                    preferences={currentDrawingPreferences}
                    onPreviewPreferences={setDrawingPreview}
                    onApplyPreferences={applyDrawingPreferences}
                  />}
                  <div className="chart-watermark" ref={focused ? symbolLabelRef : undefined} aria-hidden="true">
                    <div className="chart-watermark-column">
                      <div className="chart-watermark-text">
                        <strong>{symbol}{tab.labelSuffix ? ` | ${tab.labelSuffix}` : ''}</strong>
                        <span>{[paneTimeframe, paneSource.terminalLabel,
                          focused && chartReplayEnd !== null ? trueReplay ? 'MS Backtest Replay' : 'Replay'
                            : paneQuote?.synthetic ? 'Synthetic index'
                              : feed.chartStatus === 'live' ? null : feed.chartStatus === 'unavailable' ? 'Data unavailable' : 'Awaiting data',
                        ].filter(Boolean).join(' · ')}</span>
                      </div>
                    </div>
                  </div>
                  </ChartFrame>
                  </DisplayClockProvider>
              })}
              {Array.from({ length: Math.max(0, chartTabs.layout - chartTabs.tabs.length) }, (_, index) =>
                <div className="chart-empty-pane" key={`empty-${index}`}>
                  <button type="button" onClick={event => { addChartTrigger.current = event.currentTarget; setChartPopup('add') }}>+ Add chart</button>
                </div>)}
            </div>
            {recentEventsOpen && <RecentEventsPanel brokerId={calendarSourceId} symbol={activeSymbol} onClose={() => closeRightPanel('events')} />}
            {rankingOpen && <aside id="heatmap-ranking-panel" className="heatmap-ranking-slot" aria-label="Heatmap Ranking" onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();closeRanking()}}}>
              <header><strong>Heatmap Ranking</strong><button type="button" aria-label="Close Heatmap Ranking" autoFocus onClick={closeRanking}>×</button></header>
              <div ref={setRankingTarget}/>
            </aside>}
            {detailOpen && <CurrencyDetailPanel brokerId={calendarSourceId} symbol={activeSymbol} onClose={() => closeRightPanel('detail')} />}
            {newsOpen && <NewsFlowPanel onClose={() => closeRightPanel('news')} />}
            {dailyRangeOpen && <DailyRangePanel symbol={activeSymbol} synthetic={quote?.synthetic === true} onClose={() => {
              closeRightPanel('daily-range')
              dailyRangeTrigger.current?.focus()
            }} />}
          </div>
        </section>
      </main>

      <BottomDockPanel resizeHandle={dockSize.resizeHandle} hidden={!bottomDockWindow}>
          {heatmapStarted && <div className="heatmap-slot" hidden={bottomDockWindow !== 'heatmap'}>
            <HeatmapDock symbols={marketData.symbols} broker={brokerId} generation={bridge.generation} active={bottomDockWindow === 'heatmap' || rankingOpen} dockActive={bottomDockWindow === 'heatmap'} rankingTarget={rankingTarget} onCloseRanking={closeRanking} onOpenNews={showHeatmapNews} onOpenRow={openHeatmapInstrument} connected={bridge.connected} />
          </div>}
          {bottomDockWindow === 'wildcards' && <WildcardsDock />}
          {replayOpen && <ChartReplayDock scope={chartScope} source={bars} replay={replay} manual={manual} precision={replayInstrument.precision}
            historyLoading={marketData.chartHistoryLoading} hasEarlier={!marketData.chartHistoryComplete}
            onChartDraft={setPaperDraft} onSelectLevels={selectPaperLadder} onEditStart={() => {
              replay.pause(); selectCrosshair(); wildcards.setPlacing(false); replay.cancelPicking(); manual.cancelPicking()
            }} onShowEntry={trade => {
              replay.pause()
              return chartViewportRefs[chartTabs.focused].current?.focusEntry(trade.entry.time, trade.entry.price) ?? false
            }}
            loadEarlier={marketData.requestOlderBars} onPickStart={() => {
              selectCrosshair(); wildcards.setPlacing(false); manual.cancelPicking(); replay.startPicking()
            }} onPickTrade={(side, comment) => {
              selectCrosshair(); wildcards.setPlacing(false); replay.cancelPicking(); manual.startPicking(side, comment)
            }} />}
          {backtestOpen && <BacktestDock backtest={backtest} symbol={activeSymbol}
            timeframe={timeframe} onJumpToEntry={jumpToBacktestEntry}
            precision={quote?.precision ?? 5} onPickStart={() => {
              selectCrosshair(); wildcards.setPlacing(false); backtest.startPicking()
            }} />}
          {bottomDockWindow === 'ledger' && <LedgerDock supported={ledgerSupported} broker={calendarSourceId} onOpenDetail={openLedgerDetail} onViewEvent={viewLedgerEvent} />}
          {bottomDockWindow === 'activity' && (
            <ActivityDock timeDisplay={timeDisplay} />
          )}
          <TechnicalDock visible={bottomDockWindow === 'technical'} symbol={activeSymbol} timeframe={timeframe}
            quotes={marketData.symbols} onSelectChart={selectSymbol} />
          {bottomDockWindow === 'profile' && <ProfileDock brokerId={brokerId} generation={bridge.generation} connected={bridge.connected} quotes={marketData.symbols} />}
          {bottomDockWindow === 'alert' && <EventsDock sourceId={calendarSourceId} focus={alertFocus} />}
          {tradeEntryOpen && <TradeEntryDock key={tradeUiScope} symbol={activeSymbol} timeframe={timeframe}
            synthetic={quote?.synthetic === true} terminalId={bridge.terminalId} brokerLabel={bridge.terminalLabel}
            expectedAccount={bridge.accountLogin === null || !brokerId ? undefined : { server: brokerId, login: String(bridge.accountLogin) }}
            entryBlocked={!quote || chartReplayEnd !== null || marketData.marketWatchStatus !== 'live' || marketData.chartStatus !== 'live'}
            accountScope={bridge.terminalId && bridge.accountLogin !== null ? `${bridge.terminalId}:${brokerId}:${bridge.accountLogin}` : undefined}
            generation={bridge.connected ? bridge.generation : undefined} onChartDraft={setTradeDraft} onChartRowsChange={setTradeAccount}
            onSelectSymbol={symbol => { setTradeEntry(null); showTradeChart(symbol) }} chartSelection={chartTradeSelection} onShowEntry={showTradeEntry}
            onCancelEntry={tradeEntry && !tradeEntry.unavailable ? () => setTradeEntry(null) : undefined}
            entryNotice={tradeEntry ? tradeEntry.unavailable ? `The ${tradeEntryCandleName} is unavailable on this timeframe.`
              : `Locating the ${tradeEntryCandleName}…` : undefined} />}
          {bottomDockWindow === 'inspector' && <InspectorDock view={inspector} symbol={activeSymbol}
            timeDisplay={timeDisplay} onViewInAlert={viewReleaseInAlert}
            onReturnToLedger={returnToLedger}
            />}
      </BottomDockPanel>

      <LiveTerminalStatusBar
        sourceState={sourceState}
        sourceLabel={sourceLabel}
        sourceSymbolCount={marketData.brokerSymbols.length}
        terminalId={bridge.terminalId}
        terminals={bridge.terminals}
        onSelectTerminal={selectChartTerminal}
        selectedSymbol={activeSymbol}
        timeframe={timeframe}
        barCount={bars.length}
        bottomDockWindow={bottomDockWindow}
        bottomDockLayout={bottomDockLayout}
        settingsOpen={settingsOpen}
        timeDisplay={timeDisplay}
        onToggleBottomDock={dock => {
          if (dock === 'backtest') replay.pause()
          if (dock === 'trade-entry' && replaying) {
            replay.returnToLive()
            refocusChart(activeSymbol)
          }
          toggleBottomDock(dock)
        }}
        onToggleSettings={toggleChartSettings}
      />

      {settingsOpen && (
        <ChartSettingsPopover
          appearance={chartAppearance}
          theme={theme}
          timeDisplay={timeDisplay}
          chartClockAvailable={!brokerId || Boolean(brokerClockProfile(brokerId))}
          onChange={changeChartAppearance}
          symbolLabelPosition={symbolLabelPosition}
          symbolLabelRef={symbolLabelRef}
          symbolLabelTarget={selectedTab ? { key: `${groupId}:${selectedTab.id}:${selectedTab.symbol}`,
            pane: visiblePanes.indexOf(selectedTab.id) + 1, symbol: activeSymbol, suffix: selectedTab.labelSuffix } : undefined}
          onSymbolLabelPositionChange={changeSymbolLabelPosition}
          onSymbolLabelSuffixChange={changeChartLabelSuffix}
          onTimeDisplayChange={changeTimeDisplay}
          bottomDock={{ layout: bottomDockLayout, onChange: changeBottomDockLayout }}
          onThemeChanged={changeTheme}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {volumeSettingsOpen && <VolumeSettingsDialog preferences={volume} synthetic={quote?.synthetic} onSave={changeVolume} onClose={closeVolumeSettings} />}
      {volumeProfileSettingsOpen && <VolumeProfileSettingsDialog key={bridge.terminalId} preferences={volumeProfile} preloadTimeout={chartAppearance.vpPreloadTimeout}
        symbol={activeSymbol} connected={bridge.connected} brokerOffset={brokerOffsetSeconds}
        onPreloadTimeoutChange={vpPreloadTimeout => changeChartAppearance({ ...chartAppearance, vpPreloadTimeout })}
        onSave={changeVolumeProfile} onClose={closeVolumeProfileSettings}
        onSensitivityChange={patch => setVolumeProfile(current => ({ ...current, sensitivity: { ...current.sensitivity, ...patch } }))} />}
      {marketStructureSettingsOpen && <MarketStructureSettingsDialog preferences={marketStructure} onSave={changeMarketStructure} onClose={closeMarketStructureSettings} />}
      {atrSettingsOpen && <LineIndicatorSettingsDialog abbreviation="ATR" name="Average True Range" preferences={atr}
        defaults={defaultAtrPreferences} onSave={changeAtr} onClose={closeAtrSettings}>
        Wilder smoothing (RMA) of true range, including price gaps. Values use price units and the chart timeframe, and update with the current candle. Settings are shared across all symbols and timeframes.
      </LineIndicatorSettingsDialog>}
      {efficiencyRatioSettingsOpen && <LineIndicatorSettingsDialog abbreviation="ER" name="Efficiency Ratio" preferences={efficiencyRatio}
        defaults={defaultEfficiencyRatioPreferences} onSave={changeEfficiencyRatio} onClose={closeEfficiencyRatioSettings}>
        The ratio compares the net move with the total distance traveled over the selected number of close-to-close changes. Values range from 0 to 1 and update with the current candle.
      </LineIndicatorSettingsDialog>}
      {macroSettingsOpen && supportsMacro(activeSymbol) && <MacroSettingsDialog preferences={macroPreferences} onSave={changeMacro} onClose={closeMacroSettings} />}
      {rsiSettingsOpen && <RsiSettingsDialog preferences={rsi} onSave={changeRsi} onClose={closeRsiSettings} />}
      {maSettingsAnchor && <MaSettingsDialog anchor={maSettingsAnchor} lines={ma.lines}
        onChange={changeChartMaLines} onClose={() => setMaSettingsAnchor(null)} />}
    </div>
    </LedgerProvider>
    </DisplayClockProvider>
    </BridgeConnectionContext.Provider>
  )
}
