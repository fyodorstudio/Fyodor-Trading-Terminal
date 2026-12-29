import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { chartTimeframes, type ChartTimeframe } from '../market-data/contracts/ChartTimeframe'
import type { SymbolQuote } from '../market-data/contracts/SymbolQuote'
import type { DrawingToolId } from '../market-data/chart-drawings/drawing-tool'
import type { PriceAlert } from './price-alert-store'
import { maxMaAlertPeriod, validMaAlert, type MaAlertSettings } from './ma-alert'
import { trendScaleCovers } from './trend-alert-scale'
import { trendAlertEndTime } from './trend-alert'
import type { PriceAlertsController } from './usePriceAlerts'
import { priceAlertSource, type AlertChartSource, type PriceAlertMonitorStore, type PriceAlertSource } from './price-alert-sources'
import type { PriceAlertMonitorStatus } from './usePriceAlertMonitor'
import { AlertSoundControls } from './AlertSoundControls'
import { zonePriceBounds } from './zone-alert'
import './price-alerts.css'

const triggerClock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jakarta', weekday: 'short',
  day: '2-digit', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true })
const relativeClock = new Intl.RelativeTimeFormat('en', { numeric: 'always' })
const minute = 60_000, hour = 60 * minute, day = 24 * hour

function alertAge(at: number, now: number) {
  const elapsed = Math.max(0, now - at)
  const [unit, duration] = elapsed >= day ? ['day', day] as const : elapsed >= hour ? ['hour', hour] as const : ['minute', minute] as const
  return { label: elapsed < minute ? 'Just now' : relativeClock.format(-Math.floor(elapsed / duration), unit),
    untilNextLabel: duration - elapsed % duration }
}

function useAlertAgeClock(alerts: PriceAlert[], active: boolean) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const triggers = active ? alerts.flatMap(alert => alert.triggeredAt === null ? [] : [alert.triggeredAt]) : []
    if (!triggers.length) return
    function tick() {
      const current = Date.now()
      setNow(current)
      const delay = triggers.reduce((next, at) => Math.min(next, alertAge(at, current).untilNextLabel), day)
      timer = window.setTimeout(tick, delay)
    }
    let timer = window.setTimeout(tick, 0)
    return () => window.clearTimeout(timer)
  }, [active, alerts])
  return now
}

type OpenAlertChart = (symbol: string, timeframe?: ChartTimeframe, zoneId?: string, source?: AlertChartSource) => void
type RowActions = Pick<PriceAlertsController, 'renameAlert' | 'selectAlert' | 'updateAlert' | 'playSound' | 'enableSound' | 'labelAlert'>
const emptyStatuses = new Map<string, PriceAlertMonitorStatus>()
const readEmptyStatuses = () => emptyStatuses
const subscribeEmptyStatuses = () => () => {}
type AlertGroup = { key: string; symbol: string; brokerId: string; alerts: PriceAlert[] }
type BrokerGroup = { id: string; count: number; groups: Map<string, AlertGroup>; pausedGroups: Map<string, AlertGroup> }
const brokerVisibilityKey = 'fyodor.price-alerts.broker-visibility.v1'

function readBrokerVisibility() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(brokerVisibilityKey) ?? 'null')
    if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
      return new Map(Object.entries(saved).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean'))
    }
  } catch { /* Use the connected broker as the default. */ }
  return new Map<string, boolean>()
}

function alertTriggerTime(alert: PriceAlert) {
  return alert.zone ? alert.triggeredAt : alert.status === 'triggered' ? alert.triggeredAt ?? 0 : null
}

function alertStatus(alert: PriceAlert, waitingForBroker: boolean, monitor?: Partial<PriceAlertMonitorStatus>) {
  const chartTime = monitor?.trendQuoteTimes?.get(alert.symbol)
  const waitingForQuote = !monitor?.live || (alert.trend ? chartTime === undefined : !monitor.liveSymbols?.has(alert.symbol))
  const segmentStatus = alert.trend && chartTime !== undefined
    ? chartTime < alert.trend[0].time ? 'Waiting for segment' : chartTime > trendAlertEndTime(alert.trend, alert.trendRay) ? 'Segment ended' : null
    : null
  const waitingForCandles = alert.trendScale && chartTime !== undefined && !trendScaleCovers(alert.trendScale, chartTime)
  const zonePosition = alert.zone && alert.status === 'armed' && !waitingForBroker && monitor?.live ? monitor.zonePositions?.get(alert.id) : undefined
  const zoneMonitor = zonePosition ?? (alert.zone && alert.status === 'armed' && !waitingForBroker ? 'Waiting for quote' : undefined)
  const status = alert.status === 'triggered' ? 'Stopped — Triggered' : alert.status === 'paused' ? 'Stopped — Paused'
    : waitingForBroker ? 'Waiting for broker' : alert.ma ? monitor?.maStatuses?.get(alert.id) ?? 'Waiting for quote'
      : alert.zone ? zonePosition ? 'Active' : 'Waiting for quote'
        : waitingForQuote ? 'Waiting for quote' : segmentStatus ?? (waitingForCandles ? 'Waiting for candles' : 'Active')
  return { status, zoneMonitor, zonePosition }
}

const AlertRow = memo(function AlertRow({ alert, actions, onSelectSymbol, terminalId, waitingForBroker, selected, age,
  status, zoneMonitor, zonePosition }: ReturnType<typeof alertStatus> & {
  alert: PriceAlert; actions: RowActions; onSelectSymbol: OpenAlertChart; terminalId?: string
  waitingForBroker: boolean; selected: boolean; age?: string
}) {
  const [editing, setEditing] = useState(false)
  const renameActive = useRef(false)
  const [name, setName] = useState('')
  const eventId = useId()
  const statusClass = alert.status !== 'armed' ? 'stopped' : status === 'Active' ? 'active' : 'waiting'
  const crossing = alert.ma ? `${alert.symbol} · ${alert.ma.mode === 'simple' ? 'SMA' : 'EMA'} ${alert.ma.length} · ${alert.ma.timeframe}`
    : alert.trend ? `${alert.symbol} Trend ${alert.trend[0].price.toFixed(alert.precision)} → ${alert.trend[1].price.toFixed(alert.precision)}`
      : alert.zone ? `${alert.symbol} Zone ${zonePriceBounds(alert.zone).map(price => price.toFixed(alert.precision)).join(' – ')}`
        : `${alert.symbol} Crossing ${alert.price.toFixed(alert.precision)}`
  const timeframe = alert.ma?.timeframe ?? alert.zone?.timeframe ?? alert.trendScale?.timeframe
  const title = alert.name || crossing
  const soundStatus = alert.status === 'triggered' || alert.zone ? alert.soundStatus : undefined
  const showTrigger = alert.triggeredAt !== null || soundStatus !== undefined
  const startRename = () => {
    renameActive.current = true
    setName(alert.name || alert.symbol)
    setEditing(true)
  }
  const saveName = () => {
    if (!renameActive.current) return
    renameActive.current = false
    actions.renameAlert(alert.id, name)
    setEditing(false)
  }
  const action = alert.status === 'armed' ? 'Pause' : alert.status === 'triggered' ? 'Rearm' : 'Resume'
  return <article className={`price-alert-row ${alert.status}${selected ? ' selected' : ''}`} aria-label={`${alert.symbol} price alert`}>
    {editing ? <form className="price-alert-rename" onSubmit={event => { event.preventDefault(); saveName() }}>
      <input aria-label={`Alert name for ${alert.symbol}`} type="text" maxLength={120} value={name} autoFocus
        onChange={event => setName(event.target.value)} onBlur={saveName}
        onFocus={event => event.currentTarget.setSelectionRange(event.currentTarget.value.length, event.currentTarget.value.length)}
        onKeyDown={event => {
          if (event.key !== 'Escape') return
          event.preventDefault(); event.stopPropagation(); renameActive.current = false; setEditing(false)
        }} />
    </form> : <button className="price-alert-summary" type="button" aria-disabled={waitingForBroker}
      aria-pressed={selected}
      aria-label={`Open ${alert.symbol} chart · ${title} · ${zoneMonitor ?? status}`}
      aria-describedby={showTrigger ? eventId : undefined}
      title={waitingForBroker ? `Waiting for ${alert.brokerId}` : `Click to open ${timeframe ? `${timeframe} ` : ''}chart · Double-click or press F2 to rename`}
      onDoubleClick={event => { event.preventDefault(); event.stopPropagation(); startRename() }}
      onClick={() => {
        if (waitingForBroker) return
        actions.selectAlert(alert.id)
        onSelectSymbol(alert.symbol, timeframe, alert.zone ? alert.id : undefined,
          terminalId ? { terminalId, brokerId: alert.brokerId } : undefined)
      }} onKeyDown={event => {
        if (event.key === 'F2') { event.preventDefault(); startRename() }
      }}>
      <span className="price-alert-title">{title}</span>
      <span className="price-alert-meta">
        <svg className="price-alert-symbol-icon" aria-hidden="true" width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5"><circle cx="10" cy="11" r="6" /><path d="M10 7v4l3 2M3 5l3-3M14 2l3 3" /></svg>
        <span>{alert.name ? crossing : alert.symbol}</span>
        {zoneMonitor !== status && <><span aria-hidden="true">•</span><span className={`price-alert-state ${statusClass}`}>{status}</span></>}
        {showTrigger && <><span aria-hidden="true">•</span><span className="price-alert-event" id={eventId}>
          {soundStatus && <span className={`price-alert-sound-state ${soundStatus}`}>{
            soundStatus === 'pending' ? 'Sound pending' : soundStatus === 'missed' ? 'Sound not played' : soundStatus === 'muted' ? 'Sound silenced' : 'Sound played'}</span>}
          {alert.triggeredAt !== null && <>
            {soundStatus && <span aria-hidden="true">•</span>}
            <time dateTime={new Date(alert.triggeredAt).toISOString()} title="Asia/Jakarta (UTC+07:00)">
              {triggerClock.format(alert.triggeredAt).replaceAll(',', '')}</time>
            <span aria-hidden="true">•</span><span className="price-alert-age" aria-live="off">{age}</span>
          </>}
        </span></>}
      </span>
    </button>}
    <div className="price-alert-actions">
      <button type="button" aria-label={`${action} ${title}`} title={`${action} alert`} onClick={() => {
        if (alert.status !== 'armed' && actions.playSound) void actions.enableSound()
        actions.updateAlert(alert.id, alert.status === 'armed' ? 'pause' : 'arm')
      }}>
        <svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6">
          {alert.status === 'armed' ? <path d="M7 4v12M13 4v12" strokeWidth="3" />
            : alert.status === 'triggered' ? <><path d="M4 7a6.5 6.5 0 1 1 0 6M4 3v4h4" /><path d="M10 6v4l3 2" /></>
              : <path d="m7 4 9 6-9 6Z" />}
        </svg>
      </button>
      {alert.zone ? zoneMonitor && <span className={`price-alert-zone-position${zonePosition === 'Inside' ? ' inside' : ''}`}>{zoneMonitor}</span>
        : <select aria-label={`Label for ${title}`} value={alert.label ?? ''} onChange={event => {
        const label = event.target.value
        actions.labelAlert(alert.id, label === 'supply' || label === 'demand' ? label : undefined)
      }}>
        <option value="">Unset</option>
        <option value="supply">Supply</option>
        <option value="demand">Demand</option>
      </select>}
      <button type="button" aria-label={`Delete ${title}`} title="Delete alert" onClick={() => actions.updateAlert(alert.id, 'delete')}>
        <svg aria-hidden="true" width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6">
          <path d="M3 5h14M7 5V3h6v2M5 5l1 12h8l1-12M8 8v6M12 8v6" />
        </svg>
      </button>
    </div>
  </article>
})

function MaAlertForm({ symbols, selectedSymbol, timeframe, controller, onClose }: {
  symbols: SymbolQuote[]; selectedSymbol: string; timeframe: ChartTimeframe; controller: PriceAlertsController; onClose: () => void
}) {
  const [symbol, setSymbol] = useState(() => symbols.find(quote => quote.symbol === selectedSymbol)?.symbol ?? symbols[0]?.symbol ?? '')
  const [frame, setFrame] = useState(timeframe)
  const [mode, setMode] = useState<MaAlertSettings['mode']>('simple')
  const [period, setPeriod] = useState('20')
  const ma = { timeframe: frame, mode, length: Number(period) }
  const valid = controller.live && symbols.some(quote => quote.symbol === symbol) && validMaAlert(ma)
  return <form className="price-alert-ma-form" aria-label="MA Touch alert" onSubmit={event => {
    event.preventDefault()
    if (valid && controller.addMaAlert(symbol, ma)) onClose()
  }}>
    <label>Symbol<select value={symbol} autoFocus onChange={event => setSymbol(event.currentTarget.value)}>
      {symbols.map(quote => <option key={quote.symbol} value={quote.symbol}>{quote.symbol}</option>)}
    </select></label>
    <label>Timeframe<select value={frame} onChange={event => setFrame(event.currentTarget.value as ChartTimeframe)}>
      {chartTimeframes.map(item => <option key={item} value={item}>{item}</option>)}
    </select></label>
    <label>MA type<select value={mode} onChange={event => setMode(event.currentTarget.value as MaAlertSettings['mode'])}>
      <option value="simple">SMA</option><option value="exponential">EMA</option>
    </select></label>
    <label>Period<input type="number" min={1} max={maxMaAlertPeriod} step={1} required value={period}
      onChange={event => setPeriod(event.currentTarget.value)} /></label>
    <button type="button" onClick={onClose}>Cancel</button><button type="submit" disabled={!valid}>Arm alert</button>
  </form>
}

export function PriceAlertsDock({ controller, onSelectSymbol, onCreate, brokerId, symbols, selectedSymbol, timeframe,
  drawingTool, drawingEnabled, selectedZoneId, sources, monitorStore, active = true, visible = active }: {
  controller: PriceAlertsController; onSelectSymbol: OpenAlertChart; selectedZoneId?: string | null
  onCreate: (tool: DrawingToolId | null) => void; brokerId: string | null; symbols: SymbolQuote[]; selectedSymbol: string
  timeframe: ChartTimeframe; drawingTool: DrawingToolId | null; drawingEnabled: boolean; active?: boolean; visible?: boolean
  sources?: readonly PriceAlertSource[]; monitorStore?: PriceAlertMonitorStore
}) {
  const [maFormOpen, setMaFormOpen] = useState(false)
  const [brokerVisibility, setBrokerVisibility] = useState(readBrokerVisibility)
  const dock = useRef<HTMLElement>(null)
  const pausedSectionId = useId()
  const brokerListId = useId()
  const statuses = useSyncExternalStore(visible && monitorStore ? monitorStore.subscribe : subscribeEmptyStatuses,
    visible && monitorStore ? monitorStore.read : readEmptyStatuses)
  const { renameAlert, selectAlert, updateAlert, playSound, enableSound, labelAlert, selectedAlertId,
    live, liveSymbols, trendQuoteTimes, maStatuses, zonePositions } = controller
  const actions = useMemo(() => ({ renameAlert, selectAlert, updateAlert, playSound, enableSound, labelAlert }),
    [renameAlert, selectAlert, updateAlert, playSound, enableSound, labelAlert])
  const focusedMonitor = useMemo(() => ({ live, liveSymbols, trendQuoteTimes, maStatuses, zonePositions }),
    [live, liveSymbols, trendQuoteTimes, maStatuses, zonePositions])
  const focusedIds = useMemo(() => new Set(controller.brokerAlerts.map(alert => alert.id)), [controller.brokerAlerts])
  const { brokers, pausedGroups, visibleAlerts, latestZoneCrossing } = useMemo(() => {
    const orderedAlerts = [...controller.alerts].reverse().sort((a, b) => {
      const aTrigger = alertTriggerTime(a), bTrigger = alertTriggerTime(b)
      if (aTrigger === null && bTrigger === null) return 0
      return (bTrigger ?? -Infinity) - (aTrigger ?? -Infinity) || Number(!!b.zone) - Number(!!a.zone)
    })
    const byBroker = new Map<string, BrokerGroup>()
    for (const alert of orderedAlerts) {
      let broker = byBroker.get(alert.brokerId)
      if (!broker) {
        broker = { id: alert.brokerId, count: 0, groups: new Map(), pausedGroups: new Map() }
        byBroker.set(broker.id, broker)
      }
      broker.count++
      const pairs = alert.zone && alert.status === 'paused' ? broker.pausedGroups : broker.groups
      const group = pairs.get(alert.symbol)
      if (group) group.alerts.push(alert)
      else pairs.set(alert.symbol, { key: JSON.stringify([alert.brokerId, alert.symbol]), symbol: alert.symbol, brokerId: alert.brokerId, alerts: [alert] })
    }
    const brokers = [...byBroker.values()].sort((a, b) => Number(b.id === brokerId) - Number(a.id === brokerId))
      .map(broker => ({ ...broker, expanded: brokerVisibility.get(broker.id)
        ?? (broker.id === brokerId || Boolean(sources?.some(source => source.brokerId === broker.id))) }))
    const expandedBrokers = new Set(brokers.filter(broker => broker.expanded).map(broker => broker.id))
    const pausedGroups = brokers.flatMap(broker => broker.expanded ? [...broker.pausedGroups.values()] : [])
    const visibleAlerts = orderedAlerts.filter(alert => expandedBrokers.has(alert.brokerId))
    const latestZone = orderedAlerts.find(alert => alert.brokerId === brokerId && alert.zone && alert.triggeredAt !== null)
    return { brokers, pausedGroups, visibleAlerts, latestZoneCrossing: latestZone?.triggeredAt ?? null }
  }, [controller.alerts, brokerId, brokerVisibility, sources])
  const pausedCount = pausedGroups.reduce((count, group) => count + group.alerts.length, 0)
  const now = useAlertAgeClock(visibleAlerts, visible)
  const connectedBrokerExpanded = brokerId !== null && (brokerVisibility.get(brokerId) ?? true)
  const seenZoneCrossing = useRef({ brokerId, at: latestZoneCrossing })
  useLayoutEffect(() => {
    if (!visible) return
    const seen = seenZoneCrossing.current
    if (seen.brokerId === brokerId && (!connectedBrokerExpanded || latestZoneCrossing === null ||
      (seen.at !== null && latestZoneCrossing <= seen.at))) return
    seenZoneCrossing.current = { brokerId, at: latestZoneCrossing }
    if (dock.current) dock.current.scrollTop = 0
  }, [brokerId, connectedBrokerExpanded, latestZoneCrossing, visible])
  const toggleBroker = useCallback((id: string, expanded: boolean) => {
    const next = new Map(brokerVisibility).set(id, !expanded)
    setBrokerVisibility(next)
    try { window.localStorage.setItem(brokerVisibilityKey, JSON.stringify(Object.fromEntries(next))) }
    catch { /* Keep visibility changes for this session. */ }
  }, [brokerVisibility])
  const renderGroups = useCallback((items: Iterable<AlertGroup>, showBroker = false) => Array.from(items, group => <section key={group.key} className="price-alert-group"
    aria-label={`${group.symbol} price alerts · ${group.brokerId}`}>
    <h3 className="price-alert-group-title"><span>{group.symbol}</span><span>{group.alerts.length}</span>
      {showBroker && group.brokerId !== brokerId && <span className="price-alert-group-broker">{group.brokerId}</span>}
    </h3>
    {group.alerts.map(alert => {
      const source = sources && priceAlertSource(alert, sources)
      const waiting = sources ? !source : !focusedIds.has(alert.id)
      const monitor = sources ? (source ? statuses.get(source.terminalId) : undefined) : focusedMonitor
      return <AlertRow key={alert.id} alert={alert} actions={actions} onSelectSymbol={onSelectSymbol}
        waitingForBroker={waiting} terminalId={source?.terminalId}
        selected={(alert.zone ? selectedZoneId : selectedAlertId) === alert.id}
        age={alert.triggeredAt === null ? undefined : alertAge(alert.triggeredAt, now).label}
        {...alertStatus(alert, waiting, monitor)} />
    })}
  </section>), [brokerId, sources, focusedIds, statuses, focusedMonitor, actions, onSelectSymbol, selectedZoneId, selectedAlertId, now])
  const alertList = useMemo(() => <div className="price-alert-list" aria-live="polite">
    {pausedCount > 0 && <details className="price-alert-paused" aria-labelledby={pausedSectionId}>
      <summary><span id={pausedSectionId}>Paused</span> <span className="price-alert-paused-count">{pausedCount}</span></summary>
      <div className="price-alert-paused-groups">{renderGroups(pausedGroups, true)}</div>
    </details>}
    {brokers.map((broker, index) => {
      const groupId = `${brokerListId}-${index}`
      return <section key={broker.id} aria-label={`${broker.id} alerts`}>
        <button type="button" className="price-alert-broker-toggle" aria-expanded={broker.expanded} aria-controls={groupId}
          aria-label={`${broker.expanded ? 'Collapse' : 'Expand'} ${broker.id} alerts`} onClick={() => toggleBroker(broker.id, broker.expanded)}>
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="m4 2 4 4-4 4" /></svg>
          <span className="price-alert-broker-name">{broker.id}</span><span className="price-alert-broker-count">{broker.count}</span>
        </button>
        <div id={groupId} hidden={!broker.expanded}>{broker.expanded && renderGroups(broker.groups.values())}</div>
      </section>
    })}
  </div>, [brokers, pausedCount, pausedGroups, pausedSectionId, brokerListId, toggleBroker, renderGroups])
  return <section ref={dock} className="price-alerts-dock" aria-label="Price Alerts">
    <div className="price-alerts-header">
      <div className="price-alert-create">
        <button type="button" aria-pressed={drawingTool === 'price-alert'} disabled={!drawingEnabled}
          onClick={() => { setMaFormOpen(false); onCreate('price-alert') }}>Horizontal</button>
        <button type="button" aria-pressed={drawingTool === 'trend-price-alert'} disabled={!drawingEnabled}
          onClick={() => { setMaFormOpen(false); onCreate('trend-price-alert') }}>Trend</button>
        <button type="button" aria-expanded={maFormOpen} disabled={!brokerId || !controller.live || !symbols.length}
          onClick={() => { if (!maFormOpen) onCreate(null); setMaFormOpen(!maFormOpen) }}>MA Touch</button>
        <button type="button" aria-pressed={drawingTool === 'zone-price-alert'} disabled={!drawingEnabled}
          onClick={() => { setMaFormOpen(false); onCreate('zone-price-alert') }}>Zone</button>
      </div>
      {maFormOpen && active && <MaAlertForm key={brokerId} symbols={symbols} selectedSymbol={selectedSymbol}
        timeframe={timeframe} controller={controller} onClose={() => setMaFormOpen(false)} />}
      {active && <AlertSoundControls controller={controller} name="Price alert" />}
      {!(sources ? [...statuses.values()].some(status => status.live) : controller.live)
        && <p role="status">Monitoring paused · waiting for live broker quotes.</p>}
      {controller.storageError && <p role="alert">Browser storage unavailable. Changes are kept for this session only.</p>}
    </div>
    {alertList}
  </section>
}
