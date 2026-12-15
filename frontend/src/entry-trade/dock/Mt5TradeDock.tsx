import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useDisplayClock } from '../../appearance/time-display/useDisplayClock'
import { defaultPaperStrategy, hasPaperMilestones, isLiveStrategySettings, paperStrategyError, type PaperStrategy } from '../../market-data/candlestick-chart/paper-strategy'
import type { ChartTimeframe } from '../../market-data/contracts/ChartTimeframe'
import { useTradeColumns } from '../../workspace-docking/bottom-dock/useTradeColumns'
import type { TradeChartDraft, TradePricePreview } from '../contracts/entry-trade-types'
import { ClosedTrades } from './ClosedTrades'
import { LiveStrategyEditor } from './LiveStrategyEditor'
import { OrderTicket } from './OrderTicket'
import { PositionStopEditor } from './PositionStopEditor'
import { accountUnitsPerUsd, cashStopsAvailable, stopCashLabel, tradeCash, type StopField } from './trade-stop-units'
import { type LimitRow, type LiveStrategy, type Position, type TradeSnapshot, tradeSource, useTradeSubmission, useTradingSnapshot } from './use-mt5-trading'
import './mt5-trade-dock.css'

const oneClickKey = 'fyodor.mt5.one-click.v1'
const strategyKey = 'fyodor.live-trade.strategy.v1'
const price = (value: number, digits: number) => value.toFixed(digits)
const level = (value: number, digits: number) => value ? price(value, digits) : '—'
const sideLabel = { buy: 'LONG', sell: 'SHORT' } as const
type StopSeed = { field: StopField }
const liveColumns = [
  ['symbol', 'Symbol'], ['ticket', 'Ticket'], ['time', 'Time'], ['side', 'Side'], ['volume', 'Lots'], ['entry', 'Entry'],
  ['sl', 'S/L'], ['tp', 'T/P'], ['current', 'Current'], ['profit', 'P/L'], ['source', 'Opened from'], ['comment', 'Comment'], ['strategy', 'Strategy'],
] as const

function readOneClick() {
  try { return localStorage.getItem(oneClickKey) === 'true' } catch { return false }
}

function readLiveStrategyDefaults() {
  try {
    const saved = JSON.parse(localStorage.getItem(strategyKey) ?? 'null') as PaperStrategy | null
    if (saved && isLiveStrategySettings(saved) && !paperStrategyError(saved))
      return { ...saved, closeBeforeRollover: saved.closeBeforeRollover !== false }
  } catch { /* Restore blank strategy settings. */ }
  return defaultPaperStrategy
}

function PositionCloseButton({ position, disabled, close }: {
  position: Position; disabled: boolean; close: (position: Position) => void
}) {
  const firstClick = useRef(false)
  const keyboardTimer = useRef<number | undefined>(undefined)
  const [keyboardReady, setKeyboardReady] = useState(false)
  useEffect(() => () => window.clearTimeout(keyboardTimer.current), [])

  function reset() {
    firstClick.current = false
    window.clearTimeout(keyboardTimer.current)
    keyboardTimer.current = undefined
    setKeyboardReady(false)
  }

  function confirm() {
    reset()
    if (!disabled) close(position)
  }

  return <>
    <button type="button" className="mt5-close-position" disabled={disabled}
      aria-label={`Close position ${position.symbol} #${position.ticket}`}
      aria-description="Double-click to close. With the button focused, press Enter or Space twice."
      title="Double-click to close position" onBlur={reset}
      onKeyDown={event => {
        if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault()
        if (event.key === 'Escape') reset()
      }} onClick={event => {
        event.stopPropagation()
        if (event.detail > 0) {
          if (event.detail === 1) { reset(); firstClick.current = true }
          return
        }
        if (keyboardTimer.current !== undefined) { confirm(); return }
        firstClick.current = false
        setKeyboardReady(true)
        keyboardTimer.current = window.setTimeout(reset, 2500)
      }} onDoubleClick={event => {
        event.stopPropagation()
        if (firstClick.current) confirm()
      }}>×</button>
    {keyboardReady && !disabled && <small role="status">Press again to close</small>}
  </>
}

function PositionsTable({ snapshot, blocked, edit, editLimit, showEntry, toggleLevels, expandedTickets,
  selectedPosition, selectedLimit, strategyEditor, draft, preview, closeTrade }: {
  snapshot: TradeSnapshot | null; blocked: boolean; edit: (position: Position, seed?: StopSeed) => void
  editLimit: (order: LimitRow, seed?: StopSeed) => void; showEntry?: (position: Position) => void; selectedPosition?: string; selectedLimit?: string
  toggleLevels?: (position: Position) => void; expandedTickets?: ReadonlySet<string>
  strategyEditor: (position: Position) => ReactNode; draft: TradeChartDraft | null; preview: TradePricePreview | null
  closeTrade: (position: Position) => void
}) {
  const canEditStops = !blocked && !!snapshot?.can_trade
  const clock = useDisplayClock()
  const { columns, header, picker } = useTradeColumns(liveColumns.map(([id, label]) =>
    [id, id === 'profit' && snapshot?.currency ? `${label} ${snapshot.currency}` : label] as const), 'fyodor.live-trade.hidden-columns.v1')
  const span = columns.length + 1

  function stopCell(row: LimitRow, field: StopField, position?: Position) {
    const name = field === 'sl' ? 'S/L' : 'T/P'
    const key = field === 'sl' ? 'slPrice' : 'tpPrice'
    const active = draft?.ticket === row.ticket && draft.symbol === row.symbol ? draft : undefined
    const edited = active && (preview?.field === key ? preview.price : active[key])
    const value = edited ?? row[field]
    const cash = active?.cash ?? tradeCash(snapshot?.currency, row.entry, row.volume, { ...row, price_step: row.price_step ?? null })
    const estimate = stopCashLabel(value, row.side, active?.priceStep ?? row.price_step ?? 0, cash)
    return <div className="mt5-level-cell">
      <span>{level(value, row.digits)}{estimate && <small title="Estimated P/L at this price">{estimate}</small>}</span>
      {value !== row[field] && <small>Draft</small>}
      {!value && <button type="button" disabled={!canEditStops} aria-label={`Add ${name} for ${row.symbol} #${row.ticket}`}
        title={`Add ${name} draft`} onClick={event => {
          event.stopPropagation()
          if (position) edit(position, { field })
          else editLimit(row, { field })
        }}>+</button>}
    </div>
  }

  function cells(row: LimitRow, position?: Position) {
    const values: Record<typeof liveColumns[number][0], ReactNode> = {
      symbol: row.symbol, ticket: row.ticket, time: row.time > 0 ? clock.chart(row.time * 1000, 'date-time-seconds') : '—', volume: row.volume, entry: price(row.entry, row.digits),
      sl: stopCell(row, 'sl', position), tp: stopCell(row, 'tp', position), current: level(row.current, row.digits), comment: row.comment,
      source: tradeSource[row.opened_from ?? 'unknown'],
      side: <span className={row.side === 'buy' ? 'mt5-positive' : 'mt5-negative'}>{position ? sideLabel[row.side]
        : row.side === 'buy' ? 'Buy Limit' : 'Sell Limit'}</span>,
      profit: position ? <div className="mt5-level-cell">
        <span className={position.profit >= 0 ? 'mt5-positive' : 'mt5-negative'}>{position.profit.toFixed(2)}</span>
        <PositionCloseButton key={JSON.stringify([position.ticket, position.identifier, position.symbol, position.side, position.volume, canEditStops])}
          position={position} disabled={!canEditStops} close={closeTrade} />
      </div> : '—',
      strategy: position ? <>{strategyEditor(position)}{position.strategy_status && <small className="mt5-strategy-status">{position.strategy_status}</small>}</> : '—',
    }
    return columns.map(([id]) => id === 'symbol' ? <th scope="row" key={id}>{values[id]}</th>
      : <td key={id} onClick={id === 'strategy' ? event => event.stopPropagation() : undefined}>{values[id]}</td>)
  }
  return <div className="mt5-positions-scroll" tabIndex={0} aria-label="Open MT5 positions and limit orders">
    <table className="mt5-positions">
      {header(<th scope="col">Actions</th>)}
      <tbody>
        {!snapshot?.positions.length && !snapshot?.limits?.length && snapshot?.limits !== null && <tr><td colSpan={span}>{snapshot ? 'No open positions or working limit orders.' : 'Waiting for MT5 positions.'}</td></tr>}
        {snapshot?.positions.map(position => {
          const hasEntryTime = Number.isFinite(position.time) && position.time > 0
          const expanded = expandedTickets?.has(position.ticket) === true
          const activate = toggleLevels && hasEntryTime ? () => toggleLevels(position) : canEditStops ? () => edit(position) : undefined
          const levelLabel = expanded ? 'Hide levels' : 'Show levels'
          return <tr key={position.ticket} className={activate ? 'mt5-editable-row' : undefined}
            data-selected={selectedPosition === position.ticket || undefined} data-viewing-levels={expanded || undefined} onClick={activate}>
            {cells(position, position)}
            <td><div className="mt5-position-actions">
              {toggleLevels && <button type="button" className="mt5-view-levels" disabled={!hasEntryTime}
                aria-label={`${levelLabel} for ${position.symbol} #${position.ticket}`} aria-pressed={expanded}
                onClick={event => { event.stopPropagation(); toggleLevels(position) }}>{levelLabel}</button>}
              <button type="button" disabled={!canEditStops} aria-label={`Edit stops for ${position.symbol} #${position.ticket}`}
                aria-pressed={selectedPosition === position.ticket}
                onClick={event => { event.stopPropagation(); edit(position) }}>Edit stops</button>
              {showEntry && <button type="button" disabled={!hasEntryTime} aria-label={`Show entry for ${position.symbol} #${position.ticket}`}
                onClick={event => { event.stopPropagation(); showEntry(position) }}>Show entry</button>}
            </div></td>
          </tr>
        })}
        {snapshot?.limits?.map(order => <tr key={'order-' + order.ticket}
          className={blocked ? undefined : 'mt5-editable-row'} data-selected={selectedLimit === order.ticket || undefined}
          onClick={blocked ? undefined : () => editLimit(order)}>
          {cells(order)}<td><button type="button" disabled={blocked}
            aria-label={`Edit ${order.symbol} limit order #${order.ticket}`} aria-pressed={selectedLimit === order.ticket}
            onClick={event => { event.stopPropagation(); editLimit(order) }}>Edit order</button></td>
        </tr>)}
        {snapshot?.limits === null && <tr><td colSpan={span}>Working limit orders are unavailable.</td></tr>}
      </tbody>
    </table>
    {picker}
  </div>
}

export function Mt5TradeDock({ symbol, timeframe = 'M1', generation, synthetic, terminalId, accountScope, onChartDraft, onPositionsChange,
  onSelectSymbol, onShowEntry, onShowLevels, onToggleLevels, expandedTickets, entryNotice, onCancelEntry }: {
  symbol: string; timeframe?: ChartTimeframe; generation?: number; synthetic: boolean; onChartDraft?: (draft: TradeChartDraft | null) => void
  terminalId?: string | null; accountScope?: string
  onPositionsChange?: (positions: readonly Position[] | null, account?: Pick<TradeSnapshot, 'login' | 'server'>) => void
  onSelectSymbol?: (symbol: string) => void
  onShowEntry?: (position: Position) => void; entryNotice?: string | null; onCancelEntry?: () => void
  onShowLevels?: (position: Position) => void; onToggleLevels?: (position: Position) => void; expandedTickets?: ReadonlySet<string>
}) {
  const { snapshot, error, refresh } = useTradingSnapshot(symbol, generation, terminalId)
  const clock = useDisplayClock()
  const submission = useTradeSubmission(refresh, terminalId, accountScope)
  const [editing, setEditing] = useState<{ account: string; position: Position; seed?: StopSeed } | null>(null)
  const [selectedLimit, setSelectedLimit] = useState<{ account: string; order: LimitRow; seed?: StopSeed } | null>(null)
  const [showClosed, setShowClosed] = useState(false)
  const [draft, setDraft] = useState<TradeChartDraft | null>(null)
  const [preview, setPreview] = useState<TradePricePreview | null>(null)
  const publishDraft = useCallback((next: TradeChartDraft | null) => {
    setDraft(next)
    if (!next) setPreview(null)
    onChartDraft?.(next && { ...next, onPreview: value => { setPreview(value); next.onPreview(value) } })
  }, [onChartDraft])
  const [oneClick, setOneClick] = useState(readOneClick)
  const [strategy, setStrategy] = useState(readLiveStrategyDefaults)
  const accountKey = snapshot ? `${snapshot.server}:${snapshot.login}` : ''
  const [previousSymbol, setPreviousSymbol] = useState(symbol)
  if (previousSymbol !== symbol) {
    setPreviousSymbol(symbol)
    if (editing && editing.position.symbol !== symbol) setEditing(null)
    if (selectedLimit && selectedLimit.order.symbol !== symbol) setSelectedLimit(null)
  }
  if (accountKey && editing && editing.account !== accountKey) setEditing(null)
  if (accountKey && selectedLimit && selectedLimit.account !== accountKey) setSelectedLimit(null)
  function closeTrade(position: Position) {
    if (!snapshot?.can_trade || submission.pending || !snapshot.positions.some(row => row.identifier === position.identifier &&
        row.symbol === position.symbol && row.ticket === position.ticket && row.side === position.side && row.volume === position.volume)) return
    void submission.submit({ request_id: crypto.randomUUID(), login: snapshot.login, server: snapshot.server,
      symbol: position.symbol, ticket: position.ticket, identifier: position.identifier, close_side: position.side, volume: position.volume })
  }
  const position = editing?.position
  const currentPosition = position && snapshot && editing.account === accountKey
    ? snapshot.positions.find(row => row.ticket === position.ticket && row.identifier === position.identifier && row.symbol === position.symbol) : undefined
  const limit = selectedLimit?.order.symbol === symbol && (!accountKey || selectedLimit.account === accountKey) ? selectedLimit.order : undefined
  const currentLimit = limit && snapshot?.limits?.find(order => order.ticket === limit.ticket && order.symbol === limit.symbol && order.side === limit.side)
  const closeLimit = () => setSelectedLimit(null)
  const receipt = submission.receipt
  const unitsPerUsd = accountUnitsPerUsd(snapshot?.currency)
  const strategyExit = snapshot?.strategy_exit
  const positions = snapshot?.positions ?? null
  useLayoutEffect(() => () => onPositionsChange?.(null), [onPositionsChange])
  const login = snapshot?.login, server = snapshot?.server
  useLayoutEffect(() => {
    onPositionsChange?.(positions, login && server ? { login, server } : undefined)
  }, [onPositionsChange, positions, login, server])
  const accountControls = <div className="mt5-trade-account">
      <button type="button" aria-expanded={showClosed} onClick={() => setShowClosed(value => !value)}>
        {showClosed ? 'Hide closed trades' : 'Show closed trades'}</button>
      <LiveStrategyEditor label="Strategy" settings={strategy} timeframe={timeframe} centAccount={unitsPerUsd === 100}
        cashAvailable={!snapshot || !!unitsPerUsd} save={async next => {
          try { localStorage.setItem(strategyKey, JSON.stringify(next.settings)) }
          catch { return 'Live Trade could not save the strategy defaults.' }
          setStrategy(next.settings)
        }} />
      <label><input type="checkbox" checked={oneClick} disabled={!!submission.pending}
        onChange={event => {
          const value = event.target.checked
          try { localStorage.setItem(oneClickKey, String(value)) } catch { /* The selection lasts until the dock closes. */ }
          setOneClick(value)
        }} /> One-click trading</label>
      <span>{snapshot ? `${snapshot.server} #${snapshot.login}` : generation === undefined ? 'MT5 is disconnected' : 'Connecting to MT5…'}</span>
    </div>
  return <section className="mt5-trade-dock" aria-label="Live Trade">
    {position ? <PositionStopEditor key={`${editing.account}:${position.ticket}:${position.identifier}:${position.side}:${position.entry}:${position.sl}:${position.tp}`}
      original={position} current={currentPosition} account={snapshot} chartSymbol={symbol} onChartDraft={publishDraft} seed={editing.seed}
      blocked={!!submission.pending} close={() => setEditing(null)} accountControls={accountControls}
      submit={async request => {
        const result = await submission.submit(request)
        if (result?.status === 'done') setEditing(current => current === editing ? null : current)
      }} />
      : <OrderTicket key={limit ? `${selectedLimit?.account}:${limit.ticket}:${limit.entry}:${limit.sl}:${limit.tp}` : `${symbol}:${accountKey}`} symbol={symbol} snapshot={snapshot} synthetic={synthetic}
        oneClick={oneClick} blocked={!!submission.pending} onChartDraft={publishDraft} accountControls={accountControls} strategy={strategy} timeframe={timeframe}
        edit={limit ? { original: limit, current: currentLimit, close: closeLimit, seed: selectedLimit?.seed } : undefined}
        submit={async order => {
          const result = await submission.submit(order)
          if ('order_ticket' in order && result?.status === 'done') {
            setSelectedLimit(current => current === selectedLimit ? null : current)
          }
        }} />}
    {(error || receipt || submission.pending || entryNotice || strategyExit) && <div className="mt5-trade-feedback">
      {error && <span role="status">{error}</span>}
      {entryNotice && <span role="status">{entryNotice}</span>}
      {onCancelEntry && <button type="button" onClick={onCancelEntry}>Cancel entry search</button>}
      {strategyExit && <span role="status">{strategyExit.symbol} #{strategyExit.ticket} · {strategyExit.reason === 'rollover'
        ? 'Scheduled close' : `${strategyExit.frame} MA exit`} · MT5 fill {strategyExit.price} @ {clock.chart(strategyExit.time * 1000, 'date-time-seconds')}</span>}
      {(receipt || submission.pending) && <span role="status">
        {receipt?.message ?? 'A trade request is awaiting verification.'}
        {!!receipt?.volume && ` ${Number(receipt.volume.toPrecision(8))} lots`}
        {!!receipt?.price && ` @ ${Number(receipt.price.toPrecision(12))}`}
        {receipt?.deal && ` · Deal #${receipt.deal}`}
        {receipt?.order && ` · Order #${receipt.order}`}
      </span>}
      {submission.pending && <button type="button" disabled={submission.busy} onClick={() => { void submission.check() }}>Check MT5 result</button>}
      {submission.pending && receipt?.status === 'unknown' && <button type="button" disabled={submission.busy}
        onClick={submission.acknowledge}>I verified in MT5</button>}
    </div>}
    <PositionsTable key={accountKey} snapshot={snapshot} blocked={!!submission.pending} selectedLimit={limit?.ticket} selectedPosition={currentPosition?.ticket} showEntry={onShowEntry}
      toggleLevels={onToggleLevels} expandedTickets={expandedTickets} draft={draft} preview={preview}
      closeTrade={closeTrade}
      strategyEditor={position => <LiveStrategyEditor label={`Strategy for ${position.symbol} #${position.ticket}`} position buttonText={position.strategy ? 'Strategy' : 'Configure'}
        settings={position.strategy?.settings ?? defaultPaperStrategy} timeframe={position.strategy?.chartTimeframe ?? timeframe}
        paused={position.strategy?.slPaused} status={position.strategy_status}
        centAccount={unitsPerUsd === 100} cashAvailable={!!unitsPerUsd && cashStopsAvailable(position)} save={async (next: LiveStrategy) => {
          if (!snapshot) return 'Waiting for MT5 position data.'
          const result = await submission.submit({ request_id: crypto.randomUUID(), login: snapshot.login, server: snapshot.server,
            symbol: position.symbol, ticket: position.ticket, identifier: position.identifier, sl: position.sl, tp: position.tp,
            previous_sl: position.sl, previous_tp: position.tp, strategy_revision: position.strategy_revision ?? 0,
            strategy: next, preserve_levels: true })
          if (result?.status === 'done') {
            if (hasPaperMilestones(next.settings.trail.milestones)) onShowLevels?.(position)
            return undefined
          }
          return result?.message ?? 'Check the pending MT5 request before saving again.'
        }} />}
      edit={(position, seed) => {
        closeLimit()
        setEditing({ account: accountKey, position, seed })
        onSelectSymbol?.(position.symbol)
      }}
      editLimit={(order, seed) => {
        setEditing(null)
        setSelectedLimit({ account: accountKey, order, seed })
        onSelectSymbol?.(order.symbol)
      }} />
    {showClosed && snapshot && <ClosedTrades key={`${terminalId}:${accountKey}`} login={snapshot.login} server={snapshot.server}
      currency={snapshot.currency} terminalId={terminalId} refreshKey={snapshot.positions.map(row => row.identifier).sort().join(',')} />}
  </section>
}
