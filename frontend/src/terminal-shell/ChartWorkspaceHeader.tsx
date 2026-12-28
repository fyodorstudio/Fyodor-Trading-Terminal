import { Fragment, useId, useState, type ReactNode, type Ref } from 'react'
import type { ChartFollowMode } from '../market-data/candlestick-chart/chart-tabs'
import { chartTimeframes, type ChartTimeframe } from '../market-data/contracts/ChartTimeframe'
import type { SymbolQuote } from '../market-data/contracts/SymbolQuote'
import type { MarketWatchDock } from '../workspace-docking/left-dock/useMarketWatchDock'
import { SessionTimeline } from '../market-data/market-watch/SessionTimeline'
import { isNdfSymbol } from '../market-data/market-watch/symbol-classification'
import { formatMarketMetric, marketMetricValue } from '../market-data/market-watch/market-watch-metric'
import { supportsMacro } from '../market-data/indicators/macro/macro-data'
import { swingStrengthLimits, trendlineLookbackLimits, type MarketStructurePreferences } from '../market-data/indicators/market-structure/market-structure-preferences'
import { pctlSwingStrengthLimits, type PctlPreferences } from '../market-data/indicators/pctl/pctl-preferences'
import { ReactionBandControls } from '../market-data/indicators/reaction-band/ReactionBandControls'
import type { ReactionBandPreferences } from '../market-data/indicators/reaction-band/reaction-band-preferences'
import { cycleEventIconMode, type EventIconMode } from '../appearance/event-icons-visibility'
import { ChartHeaderSettings } from './ChartHeaderSettings'
import { readChartHeaderLayout, saveChartHeaderLayout, type ChartHeaderButton, type ChartHeaderLayout } from './chart-header-preferences'
import '../market-data/indicators/rsi/rsi.css'

const eventIconLabels: Record<EventIconMode, string> = {
  off: 'Off', wildcards: 'Wildcards only', inspector: 'Inspector only', all: 'All', special: 'Special filter',
}
const chartFollowLabels: Record<ChartFollowMode, string> = { off: 'Off', horizontal: 'Horizontal only', both: 'Both' }

const utilityButtons = new Set<ChartHeaderButton>(['eventIcons', 'drawingToolbar', 'recentEvents', 'detail', 'ranking', 'news', 'dailyRange'])

type ChartWorkspaceHeaderProps = {
  marketWatch?: MarketWatchDock
  marketWatchLive?: boolean
  symbol: string
  brokerId?: string | null
  quote: SymbolQuote | null
  timeframe: ChartTimeframe
  sessionCursorTime?: number | null
  onSelectTimeframe: (timeframe: ChartTimeframe) => void
  onRefocus?: () => void
  refocusDisabled?: boolean
  onMatchVisibleCharts?: () => void
  matchVisibleChartsDisabled?: boolean
  matchVisibleChartsHint?: string
  chartFollowMode?: ChartFollowMode
  chartFollowDisabled?: boolean
  onCycleChartFollowMode?: () => void
  drawingToolbarVisible?: boolean
  onToggleDrawingToolbar?: () => void
  reactionBand?: ReactionBandPreferences
  onChangeReactionBand?: (preferences: ReactionBandPreferences) => void
  msv2Enabled?: boolean
  onToggleMsv2?: () => void
  pctl?: PctlPreferences
  onTogglePctl?: () => void
  onChangePctlSwingStrength?: (strength: number) => void
  volumeProfileEnabled?: boolean
  onToggleVolumeProfile?: () => void
  onOpenVolumeProfileSettings?: () => void
  marketStructure?: MarketStructurePreferences
  onChangeMarketStructure?: (changes: Partial<MarketStructurePreferences>) => void
  onToggleMarketStructure?: () => void
  onOpenMarketStructureSettings?: () => void
  efficiencyRatioEnabled?: boolean
  onToggleEfficiencyRatio?: () => void
  onOpenEfficiencyRatioSettings?: () => void
  atrEnabled?: boolean
  onToggleAtr?: () => void
  onOpenAtrSettings?: () => void
  volumeEnabled?: boolean
  onToggleVolume?: () => void
  onOpenVolumeSettings?: () => void
  rsiEnabled?: boolean
  onToggleRsi?: () => void
  onOpenRsiSettings?: () => void
  maEnabled?: boolean
  onToggleMa?: () => void
  onOpenMaSettings?: (trigger: HTMLButtonElement) => void
  maSettingsOpen?: boolean
  macroEnabled?: boolean
  onToggleMacro?: () => void
  onOpenMacroSettings?: () => void
  eventIconMode?: EventIconMode
  onCycleEventIcons?: (direction: 1 | -1) => void
  recentEventsOpen?: boolean
  onToggleRecentEvents?: () => void
  rankingOpen?: boolean
  onToggleRanking?: () => void
  newsOpen?: boolean
  onToggleNews?: () => void
  detailOpen?: boolean
  onToggleDetail?: () => void
  dailyRangeOpen?: boolean
  dailyRangeTrigger?: Ref<HTMLButtonElement>
  onToggleDailyRange?: () => void
}

function PaintbrushIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m9.06 11.9 8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08" />
      <path d="M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02z" />
    </svg>
  )
}

function IndicatorSettingsIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m9 3-.5 2.2-2 .9L4.6 5 2 9.5l1.8 1.4v2.2L2 14.5 4.6 19l1.9-1.1 2 .9L9 21h6l.5-2.2 2-.9 1.9 1.1 2.6-4.5-1.8-1.4v-2.2L22 9.5 19.4 5l-1.9 1.1-2-.9L15 3z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  )
}

export function ChartWorkspaceHeader({
  marketWatch,
  marketWatchLive = true,
  symbol,
  brokerId,
  quote,
  timeframe,
  sessionCursorTime,
  onSelectTimeframe,
  onRefocus,
  refocusDisabled = false,
  onMatchVisibleCharts,
  matchVisibleChartsDisabled = false,
  matchVisibleChartsHint,
  chartFollowMode = 'off',
  chartFollowDisabled = false,
  onCycleChartFollowMode,
  drawingToolbarVisible = true,
  onToggleDrawingToolbar,
  reactionBand,
  onChangeReactionBand,
  msv2Enabled = false,
  onToggleMsv2,
  pctl,
  onTogglePctl,
  onChangePctlSwingStrength,
  volumeProfileEnabled = false,
  onToggleVolumeProfile,
  onOpenVolumeProfileSettings,
  marketStructure,
  onChangeMarketStructure,
  onToggleMarketStructure,
  onOpenMarketStructureSettings,
  efficiencyRatioEnabled = false,
  onToggleEfficiencyRatio,
  onOpenEfficiencyRatioSettings,
  atrEnabled = false,
  onToggleAtr,
  onOpenAtrSettings,
  volumeEnabled = false,
  onToggleVolume,
  onOpenVolumeSettings,
  rsiEnabled = false,
  onToggleRsi,
  onOpenRsiSettings,
  maEnabled = false,
  onToggleMa,
  onOpenMaSettings,
  maSettingsOpen,
  macroEnabled = false,
  onToggleMacro,
  onOpenMacroSettings,
  eventIconMode = 'wildcards',
  onCycleEventIcons,
  recentEventsOpen = false,
  onToggleRecentEvents,
  rankingOpen = false,
  onToggleRanking,
  newsOpen = false,
  onToggleNews,
  detailOpen = false,
  onToggleDetail,
  dailyRangeOpen = false,
  dailyRangeTrigger,
  onToggleDailyRange,
}: ChartWorkspaceHeaderProps) {
  const [headerLayout, setHeaderLayout] = useState(readChartHeaderLayout)
  const [showLookbackSlider, setShowLookbackSlider] = useState(false)
  const applyHeaderLayout = (layout: ChartHeaderLayout) => {
    setHeaderLayout(layout)
    saveChartHeaderLayout(layout)
  }
  const structureSliderId = useId()
  const structureSliderKey = showLookbackSlider ? 'trendlineLookback' : 'swingStrength'
  const structureSliderLimits = showLookbackSlider ? trendlineLookbackLimits : swingStrengthLimits
  const marketStructureEnabled = marketStructure?.enabled ?? false
  const majorTrendlines = !!(marketStructure?.showAutoTrendlines && marketStructure.showMajorTrendlines)
  const minorTrendlines = !!(marketStructure?.showAutoTrendlines && marketStructure.showMinorTrendlines)
  const changeTrendlines = (showMajorTrendlines: boolean, showMinorTrendlines: boolean) =>
    onChangeMarketStructure?.({
      showMajorTrendlines, showMinorTrendlines, showAutoTrendlines: showMajorTrendlines || showMinorTrendlines,
    })
  const actions: Record<ChartHeaderButton, ReactNode> = {
    reactionBand: reactionBand && onChangeReactionBand && <ReactionBandControls preferences={reactionBand} onChange={onChangeReactionBand}
      settingsIcon={<IndicatorSettingsIcon />} />,
    msv2: onToggleMsv2 && <div className="rsi-header-controls">
      <button type="button" aria-pressed={msv2Enabled} onClick={onToggleMsv2}
        aria-label={msv2Enabled ? 'Hide MSV2' : 'Show MSV2'} title="MSV2 · Break and retest trendline">MSV2</button>
    </div>,
    pctl: onTogglePctl && <div className="rsi-header-controls" role="group" aria-label="PCTL indicator">
      {pctl?.enabled && onChangePctlSwingStrength && <label className="chart-swing-strength-slider">
        <span>Swing strength</span>
        <input type="range" aria-label="PCTL swing strength" min={pctlSwingStrengthLimits.min} max={pctlSwingStrengthLimits.max}
          step={1} value={pctl.swingStrength} onChange={event => onChangePctlSwingStrength(event.currentTarget.valueAsNumber)} />
        <span aria-hidden="true">{pctl.swingStrength}</span>
      </label>}
      <button type="button" aria-pressed={pctl?.enabled ?? false} onClick={onTogglePctl}
        aria-label={pctl?.enabled ? 'Hide PCTL' : 'Show PCTL'} title="Parallel Channel Trend Line">PCTL</button>
    </div>,
    volumeProfile: onToggleVolumeProfile && <div className="rsi-header-controls" role="group" aria-label="Volume Profile indicator">
      <button type="button" aria-pressed={volumeProfileEnabled} onClick={onToggleVolumeProfile}
        aria-label={volumeProfileEnabled ? 'Hide Volume Profile' : 'Show Volume Profile'} title="Volume Profile">VP</button>
      {onOpenVolumeProfileSettings && <button type="button" onClick={onOpenVolumeProfileSettings}
        aria-label="Volume Profile settings" title="Volume Profile settings" aria-haspopup="dialog"><IndicatorSettingsIcon /></button>}
    </div>,
    marketStructure: onToggleMarketStructure && <div className="rsi-header-controls" role="group" aria-label="Market Structure indicator">
      {marketStructure?.enabled && onChangeMarketStructure && <>
        <div className="chart-swing-strength-slider">
          <button type="button" className="market-structure-slider-label" aria-controls={structureSliderId}
            title={showLookbackSlider ? 'Switch to swing strength' : 'Switch to trendline lookback'}
            onClick={() => setShowLookbackSlider(value => !value)}>{showLookbackSlider ? 'Lookback' : 'Swing strength'}</button>
          <input id={structureSliderId} type="range" min={structureSliderLimits.min} max={structureSliderLimits.max}
            step={showLookbackSlider ? trendlineLookbackLimits.step : 1} value={marketStructure[structureSliderKey]}
            aria-label={showLookbackSlider ? 'MS trendline lookback' : 'MS swing strength'}
            aria-valuetext={showLookbackSlider ? `${marketStructure.trendlineLookback} candles` : undefined}
            onChange={event => onChangeMarketStructure({ [structureSliderKey]: event.currentTarget.valueAsNumber })} />
          <span aria-hidden="true">{marketStructure[structureSliderKey]}</span>
        </div>
        <button type="button" className="market-structure-toolbar-toggle" aria-pressed={marketStructure.reactivateRetestedZones}
          aria-label="Reactivate retested zones" title="Extend older Market Structure zones after a confirmed rejection"
          onClick={() => onChangeMarketStructure({ reactivateRetestedZones: !marketStructure.reactivateRetestedZones })}>E</button>
        <button type="button" className="market-structure-toolbar-toggle" aria-pressed={majorTrendlines}
          aria-label="Major trendlines" title="Major trendlines · Three or more well-spaced touches"
          onClick={() => changeTrendlines(!majorTrendlines, minorTrendlines)}>M</button>
        <button type="button" className="market-structure-toolbar-toggle" aria-pressed={minorTrendlines}
          aria-label="Minor trendlines" title="Minor trendlines · Fewer than three well-spaced touches"
          onClick={() => changeTrendlines(majorTrendlines, !minorTrendlines)}>m</button>
      </>}
      <button type="button" aria-pressed={marketStructureEnabled} onClick={onToggleMarketStructure}
        aria-label={marketStructureEnabled ? 'Hide Market Structure' : 'Show Market Structure'}
        title={marketStructureEnabled ? 'Hide Market Structure' : 'Show Market Structure'}>MS</button>
      <button type="button" onClick={onOpenMarketStructureSettings} aria-label="Market Structure settings" title="Market Structure settings" aria-haspopup="dialog">
        <IndicatorSettingsIcon />
      </button>
    </div>,
    efficiencyRatio: onToggleEfficiencyRatio && <div className="rsi-header-controls" role="group" aria-label="Efficiency Ratio indicator">
      <button type="button" aria-pressed={efficiencyRatioEnabled} onClick={onToggleEfficiencyRatio}
        aria-label={efficiencyRatioEnabled ? 'Hide Efficiency Ratio' : 'Show Efficiency Ratio'}
        title={efficiencyRatioEnabled ? 'Hide Efficiency Ratio' : 'Show Efficiency Ratio'}>ER</button>
      <button type="button" onClick={onOpenEfficiencyRatioSettings} aria-label="Efficiency Ratio settings"
        title="Efficiency Ratio settings" aria-haspopup="dialog">
        <IndicatorSettingsIcon />
      </button>
    </div>,
    atr: onToggleAtr && <div className="rsi-header-controls" role="group" aria-label="ATR indicator">
      <button type="button" aria-pressed={atrEnabled} onClick={onToggleAtr}
        aria-label={atrEnabled ? 'Hide ATR' : 'Show ATR'} title={atrEnabled ? 'Hide ATR' : 'Show ATR'}>ATR</button>
      <button type="button" onClick={onOpenAtrSettings} aria-label="ATR settings" title="ATR settings" aria-haspopup="dialog">
        <IndicatorSettingsIcon />
      </button>
    </div>,
    volume: onToggleVolume && <div className="rsi-header-controls" role="group" aria-label="Volume indicator">
      <button type="button" aria-pressed={volumeEnabled} onClick={onToggleVolume}
        aria-label={volumeEnabled ? 'Hide Volume' : 'Show Volume'} title={volumeEnabled ? 'Hide Volume' : 'Show Volume'}>Volume</button>
      {onOpenVolumeSettings && <button type="button" onClick={onOpenVolumeSettings} aria-label="Volume settings" title="Volume settings" aria-haspopup="dialog">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m9 3-.5 2.2-2 .9L4.6 5 2 9.5l1.8 1.4v2.2L2 14.5 4.6 19l1.9-1.1 2 .9L9 21h6l.5-2.2 2-.9 1.9 1.1 2.6-4.5-1.8-1.4v-2.2L22 9.5 19.4 5l-1.9 1.1-2-.9L15 3z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      </button>}
    </div>,
    rsi: onToggleRsi && <div className="rsi-header-controls" role="group" aria-label="Indicators">
      <button type="button" aria-pressed={rsiEnabled} onClick={onToggleRsi}
        aria-label={rsiEnabled ? 'Hide RSI' : 'Show RSI'} title={rsiEnabled ? 'Hide RSI' : 'Show RSI'}>RSI</button>
      <button type="button" onClick={onOpenRsiSettings} aria-label="RSI settings" title="RSI settings" aria-haspopup="dialog">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m9 3-.5 2.2-2 .9L4.6 5 2 9.5l1.8 1.4v2.2L2 14.5 4.6 19l1.9-1.1 2 .9L9 21h6l.5-2.2 2-.9 1.9 1.1 2.6-4.5-1.8-1.4v-2.2L22 9.5 19.4 5l-1.9 1.1-2-.9L15 3z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      </button>
    </div>,
    ma: onToggleMa && <div className="rsi-header-controls" role="group" aria-label="MA indicator">
      <button type="button" aria-pressed={maEnabled} onClick={onToggleMa}
        aria-label={maEnabled ? 'Hide MA' : 'Show MA'} title={maEnabled ? 'Hide MA' : 'Show MA'}>MA</button>
      {onOpenMaSettings && <button type="button" onClick={event => onOpenMaSettings(event.currentTarget)}
        aria-label="MA settings" title="MA settings" aria-haspopup="dialog" aria-expanded={maSettingsOpen}>
        <IndicatorSettingsIcon />
      </button>}
    </div>,
    macro: onToggleMacro && supportsMacro(symbol) && <div className="rsi-header-controls" role="group" aria-label="MFDI indicator">
      <button type="button" aria-pressed={macroEnabled} onClick={onToggleMacro}
        aria-label={macroEnabled ? 'Hide MFDI' : 'Show MFDI'}
        title="Macro Factor Data Inspector · USDX">MFDI</button>
      <button type="button" onClick={onOpenMacroSettings} aria-label="MFDI settings" title="MFDI settings" aria-haspopup="dialog">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m9 3-.5 2.2-2 .9L4.6 5 2 9.5l1.8 1.4v2.2L2 14.5 4.6 19l1.9-1.1 2 .9L9 21h6l.5-2.2 2-.9 1.9 1.1 2.6-4.5-1.8-1.4v-2.2L22 9.5 19.4 5l-1.9 1.1-2-.9L15 3z" />
          <circle cx="12" cy="12" r="3" />
        </svg>
      </button>
    </div>,
    eventIcons: onCycleEventIcons && (
      <button type="button" className={`chart-event-toggle${eventIconMode === 'off' ? '' : ' active'}`}
        aria-label={`Event icons: ${eventIconLabels[eventIconMode]}`}
        title={`Event icons: ${eventIconLabels[eventIconMode]} · Click: ${eventIconLabels[cycleEventIconMode(eventIconMode, 1)]} · Right-click: ${eventIconLabels[cycleEventIconMode(eventIconMode, -1)]}`}
        onClick={() => onCycleEventIcons(1)}
        onContextMenu={event => { event.preventDefault(); onCycleEventIcons(-1) }}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {eventIconMode === 'wildcards' ? <path d="M12 3c0 5-4 9-9 9 5 0 9 4 9 9 0-5 4-9 9-9-5 0-9-4-9-9Z" /> : <>
            <rect x="3" y="5" width="18" height="16" rx="2" />
            <path d="M7 3v4M17 3v4M3 11h18" />
            {eventIconMode === 'off' && <path d="m3 3 18 18" />}
            {eventIconMode === 'inspector' && <path d="M8 15h2m4 0h2" />}
            {eventIconMode === 'all' && <path d="M12 13v6m-3-3h6" />}
            {eventIconMode === 'special' && <path d="M7 14h10l-4 3v2h-2v-2Z" />}
          </>}
        </svg>
      </button>
    ),
    drawingToolbar: onToggleDrawingToolbar && (
      <button
        type="button"
        className={`chart-drawing-toggle${drawingToolbarVisible ? ' active' : ''}`}
        aria-pressed={drawingToolbarVisible}
        aria-label={drawingToolbarVisible ? 'Hide drawing toolbar' : 'Show drawing toolbar'}
        title={drawingToolbarVisible ? 'Hide drawing toolbar' : 'Show drawing toolbar'}
        onClick={onToggleDrawingToolbar}
      >
        <PaintbrushIcon />
      </button>
    ),
    recentEvents: onToggleRecentEvents && <button type="button" className={`chart-recent-events-toggle${recentEventsOpen ? ' active' : ''}`}
      aria-label={recentEventsOpen ? 'Hide events' : 'Show events'}
      title={recentEventsOpen ? 'Hide events' : 'Show events'}
      aria-expanded={recentEventsOpen} aria-controls="recent-events-panel" onClick={onToggleRecentEvents}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4M17 3v4M3 11h18M8 15h8M8 18h5" />
      </svg>
    </button>,
    detail: onToggleDetail && <button type="button" className={`chart-detail-toggle${detailOpen ? ' active' : ''}`}
      aria-label={detailOpen ? 'Hide Detail' : 'Show Detail'} title={detailOpen ? 'Hide Detail' : 'Show Detail'}
      aria-expanded={detailOpen} aria-controls="currency-detail-panel" onClick={onToggleDetail}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18M12 9v12M3 15h18" />
      </svg>
    </button>,
    ranking: onToggleRanking && <button type="button" className={`chart-detail-toggle${rankingOpen ? ' active' : ''}`}
      aria-label={rankingOpen ? 'Hide Heatmap Ranking' : 'Show Heatmap Ranking'} title="Heatmap Ranking"
      aria-expanded={rankingOpen} aria-controls="heatmap-ranking-panel" onClick={onToggleRanking}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M4 20h16M6 17V9h3v8M11 17V4h3v13M16 17v-5h3v5"/></svg>
    </button>,
    news: onToggleNews && <button type="button" className={`chart-detail-toggle${newsOpen ? ' active' : ''}`}
      aria-label={newsOpen ? 'Hide News Flow' : 'Show News Flow'} title="News Flow"
      aria-expanded={newsOpen} aria-controls="news-flow-panel" onClick={onToggleNews}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h4v4H7zM14 8h3M14 12h3M7 16h10"/></svg>
    </button>,
    dailyRange: onToggleDailyRange && <button ref={dailyRangeTrigger} type="button" className={`chart-detail-toggle${dailyRangeOpen ? ' active' : ''}`}
      aria-label={dailyRangeOpen ? 'Hide Daily Range' : 'Show Daily Range'} title="Daily Range"
      aria-expanded={dailyRangeOpen} aria-controls="daily-range-panel" onClick={onToggleDailyRange}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        <path d="M5 3v5m0 8v5m7-18v3m0 8v7m7-18v7m0 8v3" />
        <path d="M3 8h4v8H3zM10 6h4v8h-4zM17 10h4v8h-4z" />
      </svg>
    </button>,
  }
  const visibleActions = headerLayout.filter(({ id, visible }) => visible && actions[id])
  const firstUtility = visibleActions.findIndex(({ id }) => utilityButtons.has(id))
  const showDivider = firstUtility > 0 && visibleActions.slice(firstUtility).every(({ id }) => utilityButtons.has(id))
  const metric = marketWatch?.metric ?? 'daily'
  const marketValue = marketMetricValue(metric === 'spread' && !marketWatchLive ? null : quote, metric)
  return (
    <div className="chart-toolbar">
      <div className="active-market">
        {symbol && <div className="market-icon">{symbol.slice(0, 2)}</div>}
        <div className="market-heading">
          <div className="market-title-row">
            <h1>{symbol || 'No chart selected'}</h1>
            {isNdfSymbol(symbol, brokerId) && <span className="market-instrument-badge" title="Non-deliverable forward">NDF</span>}
            {(marketValue != null || (metric === 'spread' && symbol)) && (
              <span className={metric === 'daily' && marketValue != null ? (marketValue >= 0 ? 'positive' : 'negative') : undefined}
                title={metric === 'spread' ? 'Spread in MT5 points' : 'Maximum move from the broker daily open'}>
                {formatMarketMetric(marketValue, metric)}
              </span>
            )}
          </div>
          <p className="market-subtitle" title={quote?.synthetic
            ? 'Equal-weight index against seven currencies. Based at 100 on 6 Jan 2025.' : undefined}>
            {quote?.description ?? (symbol ? 'Waiting for MT5 broker data' : 'Add a chart to this group')}
          </p>
        </div>
        {marketWatch && (
          <button
            type="button"
            className="market-watch-toggle"
            onClick={marketWatch.toggle}
            aria-expanded={!marketWatch.collapsed}
            aria-controls={marketWatch.contentId}
            aria-label={marketWatch.collapsed ? 'Show Market Watch' : 'Collapse Market Watch'}
            title={marketWatch.collapsed ? 'Show Market Watch' : 'Collapse Market Watch'}
          />
        )}
      </div>

      <div className="chart-toolbar-center">
        <div className="timeframe-selector" aria-label="Chart timeframe">
          {chartTimeframes.map((item) => (
            <button
              key={item}
              type="button"
              className={symbol && item === timeframe ? 'active' : ''}
              aria-pressed={Boolean(symbol && item === timeframe)}
              disabled={!symbol}
              onClick={() => onSelectTimeframe(item)}
            >
              {item}
            </button>
          ))}
        </div>
        {onRefocus && <button type="button" className="chart-refocus-button" aria-label="Refocus chart" title="Refocus on latest candles"
          disabled={refocusDisabled} onClick={onRefocus}>
          <span aria-hidden="true">⛶</span>
        </button>}
        {onMatchVisibleCharts && <button type="button" className="chart-sync-time-button" aria-label="Refocus Multi-Pane"
          title={matchVisibleChartsHint ?? 'Refocus Multi-Pane'} disabled={matchVisibleChartsDisabled} onClick={onMatchVisibleCharts}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 5v14M20 5v14M7 12h10m-7-3-3 3 3 3m4-6 3 3-3 3" />
          </svg>
        </button>}
        <div className="chart-scroll-controls">
          {onCycleChartFollowMode && <button type="button" className={`chart-scroll-tick-button${chartFollowMode === 'off' ? '' : ' active'}`}
            aria-label={`Scroll chart to end of tick · ${chartFollowLabels[chartFollowMode]}`}
            title={`Scroll chart to end of tick · ${chartFollowLabels[chartFollowMode]} · Click to change mode`}
            disabled={chartFollowDisabled} onClick={onCycleChartFollowMode}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {chartFollowMode === 'both'
                ? <path d="M12 3v18m-3-15 3-3 3 3m-6 12 3 3 3-3M3 12h18m-3-3 3 3-3 3M6 9l-3 3 3 3" />
                : <path d="M4 12h12m-5-5 5 5-5 5m8-12v14" />}
            </svg>
          </button>}
          <ChartHeaderSettings layout={headerLayout} onApply={applyHeaderLayout} settingsIcon={<IndicatorSettingsIcon />} />
        </div>
        <div className="chart-header-actions">
          {visibleActions.map(({ id }, index) => <Fragment key={id}>
            {showDivider && index === firstUtility && <span className="chart-toolbar-separator" role="separator" aria-orientation="vertical" />}
            {actions[id]}
          </Fragment>)}
        </div>
      </div>

      <div className="chart-toolbar-right">
        <SessionTimeline cursorTime={sessionCursorTime} />
      </div>
    </div>
  )
}
