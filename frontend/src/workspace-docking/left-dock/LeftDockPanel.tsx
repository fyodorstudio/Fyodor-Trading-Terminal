import { memo, useCallback, useId, useState, type ReactNode } from 'react'
import type { SymbolQuote } from '../../market-data/contracts/SymbolQuote'
import type { ChartTimeframe } from '../../market-data/contracts/ChartTimeframe'
import type { DrawingToolId } from '../../market-data/chart-drawings/drawing-tool'
import { MarketWatchPanel } from '../../market-data/market-watch/MarketWatchPanel'
import type { MarketWatchDock } from './useMarketWatchDock'
import './left-dock-panel.css'
import { PriceAlertsDock } from '../../price-alerts/PriceAlertsDock'
import type { PriceAlertsController } from '../../price-alerts/usePriceAlerts'
import type { AlertChartSource, PriceAlertMonitorStore, PriceAlertSource } from '../../price-alerts/price-alert-sources'
import type { ChartInstrument } from '../../market-data/candlestick-chart/chart-tabs'
import type { TerminalMarketSource } from '../../market-data/mt5-feed/TerminalMarketFeeds'

export type LeftDockTab = 'market-watch' | 'price-alerts' | 'vp-alerts'

type LeftDockPanelProps = {
  marketWatch: MarketWatchDock
  symbols: SymbolQuote[]
  selectedSymbol: string
  timeframe: ChartTimeframe
  terminals: readonly TerminalMarketSource[]
  focusedTerminalId: string | null
  onSelectInstrument: (instrument: ChartInstrument) => void
  onSelectAlertChart: (symbol: string, timeframe?: ChartTimeframe, zoneId?: string, source?: AlertChartSource) => void
  brokerId?: string | null
  activeTab: LeftDockTab
  onSelectTab: (tab: LeftDockTab) => void
  priceAlerts: PriceAlertsController
  priceAlertSources: readonly PriceAlertSource[]
  priceAlertStatuses: PriceAlertMonitorStore
  selectedZoneId: string | null
  drawingTool: DrawingToolId | null
  drawingEnabled: boolean
  onCreatePriceAlert: (tool: DrawingToolId | null) => void
  vpAlerts: ReactNode
  armedVpAlerts: number
}

function LeftDockPanelComponent({ marketWatch, symbols, selectedSymbol, timeframe, terminals, focusedTerminalId,
  onSelectInstrument, brokerId, activeTab, onSelectTab, priceAlerts, onCreatePriceAlert,
  onSelectAlertChart, selectedZoneId, drawingTool, drawingEnabled, vpAlerts, armedVpAlerts, priceAlertSources, priceAlertStatuses }: LeftDockPanelProps) {
  const { collapsed, contentId } = marketWatch
  return <aside className={`left-dock${collapsed ? ' collapsed' : ''}`} hidden={collapsed} aria-label="Market Watch and alerts dock">
    <header className="left-dock-tabs">
      <button type="button" className={activeTab === 'market-watch' ? 'active' : ''} onClick={() => onSelectTab('market-watch')} aria-pressed={activeTab === 'market-watch'}>
        Market Watch <span>{terminals.reduce((count, source) => count + source.marketWatch.symbols.length, 0)}</span>
      </button>
      <button type="button" className={activeTab === 'price-alerts' ? 'active' : ''} onClick={() => onSelectTab('price-alerts')} aria-pressed={activeTab === 'price-alerts'}>
        Price Alerts <span>{priceAlerts.alerts.filter(alert => alert.status === 'armed').length}</span>
      </button>
      <button type="button" className={activeTab === 'vp-alerts' ? 'active' : ''} onClick={() => onSelectTab('vp-alerts')} aria-pressed={activeTab === 'vp-alerts'}>
        VP Alerts <span>{armedVpAlerts}</span>
      </button>
    </header>
    <div id={contentId} className="left-dock-content" hidden={collapsed}>
      <MarketWatchSources dock={marketWatch} terminals={terminals} focusedTerminalId={focusedTerminalId} selectedSymbol={selectedSymbol}
        visible={!collapsed && activeTab === 'market-watch'} onSelect={onSelectInstrument} />
      <div hidden={activeTab !== 'price-alerts'}><PriceAlertsDock controller={priceAlerts} onSelectSymbol={onSelectAlertChart} selectedZoneId={selectedZoneId}
        sources={priceAlertSources} monitorStore={priceAlertStatuses}
        symbols={symbols} selectedSymbol={selectedSymbol} timeframe={timeframe} drawingTool={drawingTool} drawingEnabled={drawingEnabled}
        onCreate={onCreatePriceAlert} brokerId={brokerId ?? null} active={activeTab === 'price-alerts'}
        visible={!collapsed && activeTab === 'price-alerts'} /></div>
      {activeTab === 'vp-alerts' && <div className="left-dock-vp-alerts">{vpAlerts}</div>}
    </div>
  </aside>
}
export const LeftDockPanel = memo(LeftDockPanelComponent)

function MarketWatchSources({ dock, terminals, focusedTerminalId, selectedSymbol, visible, onSelect }: {
  dock: MarketWatchDock; terminals: readonly TerminalMarketSource[]; focusedTerminalId: string | null; selectedSymbol: string
  visible: boolean; onSelect: (instrument: ChartInstrument) => void
}) {
  const [selection, setSelection] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState(dock.searchRequest)
  if (search !== dock.searchRequest) {
    setSearch(dock.searchRequest)
    if (dock.searchRequest) {
      setQuery(dock.searchRequest.query)
      setSelection(null)
    }
  }
  const hintId = useId()
  const connectedCount = terminals.filter(terminal => terminal.connected).length
  const selected = terminals.find(terminal => terminal.terminalId === selection)
  const all = !selected
  return <div className="market-watch-sources" hidden={!visible}>
    <div className="market-watch-source-tabs">
      <div className="market-watch-terminal-count">
        <button type="button" aria-label={`${connectedCount} connected MT5 terminals`} aria-describedby={hintId}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" aria-hidden="true">
            <rect x="1.5" y="2" width="13" height="9" rx="1.5" /><path d="M5 14h6m-3-3v3" />
          </svg>
          {connectedCount}
        </button>
        <div id={hintId} role="tooltip" className="market-watch-terminal-tooltip">
          <strong>{connectedCount} of {terminals.length} MT5 connected</strong>
          {terminals.map(source => <span key={source.terminalId}>{source.terminalLabel} · {
            source.connected ? 'Connected' : source.processRunning ? 'Connecting' : 'Offline'}</span>)}
        </div>
      </div>
      <div className="market-watch-source-filters" role="group" aria-label="Market Watch broker filter">
        <button type="button" aria-pressed={all} onClick={() => setSelection(null)}>All</button>
        {terminals.map(source => <button key={source.terminalId} type="button" aria-pressed={source === selected}
          onClick={() => setSelection(source.terminalId)} title={source.terminalLabel ?? undefined}>{source.terminalLabel}</button>)}
      </div>
    </div>
    {all && terminals.length > 1 && <label className="market-watch-search">
      <span aria-hidden="true">⌕</span>
      <input aria-label="Search symbols" placeholder="Search symbols or names" value={query}
        onChange={event => setQuery(event.target.value)} />
    </label>}
    <div className={`market-watch-source-groups${all && terminals.length > 1 ? ' combined' : ''}`}>
      {!terminals.length && <div className="market-watch-source-state waiting" role="status">Waiting for MT5 connection</div>}
      {terminals.map(source => <MarketWatchSource key={source.terminalId} source={source} dock={dock}
        selectedSymbol={source.terminalId === focusedTerminalId ? selectedSymbol : ''} shown={all || source === selected}
        query={all && terminals.length > 1 ? query : undefined} visible={visible} onSelect={onSelect} />)}
    </div>
  </div>
}

function MarketWatchSource({ source, dock, selectedSymbol, shown, visible, query, onSelect }: {
  source: TerminalMarketSource; dock: MarketWatchDock; selectedSymbol: string; shown: boolean; visible: boolean; query?: string
  onSelect: (instrument: ChartInstrument) => void
}) {
  const { terminalId, terminalLabel, brokerId, generation, marketWatch } = source
  const select = useCallback((symbol: string) => {
    if (terminalId) onSelect({ symbol, terminalId, brokerId: brokerId ?? undefined })
  }, [terminalId, brokerId, onSelect])
  return <section hidden={!shown} aria-label={terminalLabel ?? 'MT5'}>
    {query !== undefined && <div className="market-watch-broker-heading">{terminalLabel}</div>}
    <MarketWatchPanel symbols={marketWatch.symbols} selectedSymbol={selectedSymbol}
      brokerId={brokerId} generation={generation} preferencesTerminalId={terminalId ?? undefined}
      metric={dock.metric} onMetricChange={dock.selectMetric} status={marketWatch.marketWatchStatus}
      error={marketWatch.marketWatchError} onSelect={select}
      searchRequest={dock.searchRequest} externalQuery={query} visible={shown && visible} />
  </section>
}
