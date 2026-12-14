import { useLayoutEffect, useState, type ReactNode } from 'react'
import { useDisplayClock } from '../../appearance/time-display/useDisplayClock'
import { defaultPaperExperimentTwo, paperExperimentTwoError, type PaperExperimentTwo } from '../../market-data/candlestick-chart/paper-experiment-two'
import type { ChartTimeframe } from '../../market-data/contracts/ChartTimeframe'
import { useTradeColumns } from '../../workspace-docking/bottom-dock/useTradeColumns'
import type { TradeChartDraft } from '../contracts/entry-trade-types'
import { LiveStrategyEditor } from './LiveStrategyEditor'
import { OrderTicket } from './OrderTicket'
import { PositionStopEditor } from './PositionStopEditor'
import { cashStopsAvailable } from './trade-stop-units'
import { type LimitRow, type LiveStrategy, type Position, type TradeSnapshot, useTradeSubmission, useTradingSnapshot } from './use-mt5-trading'
import './mt5-trade-dock.css'

const oneClickKey = 'fyodor.mt5.one-click.v1'
const strategyKey = 'fyodor.live-trade.strategy.v1'
const price = (value: number, digits: number) => value.toFixed(digits)
const level = (value: number, digits: number) => value ? price(value, digits) : '—'
const sideLabel = { buy: 'LONG', sell: 'SHORT' } as const
const liveColumns = [
  ['symbol', 'Symbol'], ['ticket', 'Ticket'], ['time', 'Time'], ['side', 'Side'], ['volume', 'Lots'], ['entry', 'Entry'],
  ['sl', 'S/L'], ['tp', 'T/P'], ['current', 'Current'], ['profit', 'P/L'], ['comment', 'Comment'], ['strategy', 'Strategy'],
] as const

function readOneClick() {
  try { return localStorage.getItem(oneClickKey) === 'true' } catch { return false }
}

function readLiveStrategyDefaults() {
  try {
    const saved = JSON.parse(localStorage.getItem(strategyKey) ?? 'null') as PaperExperimentTwo | null
    if (saved && !paperExperimentTwoError(saved)) return saved
  } catch { /* Restore blank strategy settings. */ }
  return defaultPaperExperimentTwo
}

function PositionsTable({ snapshot, blocked, edit, editLimit, showEntry, selectedPosition, selectedLimit, strategyEditor }: {
  snapshot: TradeSnapshot | null; blocked: boolean; edit: (position: Position) => void
  editLimit: (order: LimitRow) => void; showEntry?: (position: Position) => void; selectedPosition?: string; selectedLimit?: string
  strategyEditor: (position: Position) => ReactNode
}) {
  const canEditStops = !blocked && !!snapshot?.can_trade
  const clock = useDisplayClock()
  const { columns, header, picker } = useTradeColumns(liveColumns.map(([id, label]) =>
    [id, id === 'profit' && snapshot?.currency ? `${label} ${snapshot.currency}` : label] as const), 'fyodor.live-trade.hidden-columns.v1')
  const span = columns.length + 1

  function cells(row: LimitRow, position?: Position) {
    const values: Record<typeof liveColumns[number][0], ReactNode> = {
      symbol: row.symbol, ticket: row.ticket, time: row.time > 0 ? clock.chart(row.time * 1000, 'date-time-seconds') : '—', volume: row.volume, entry: price(row.entry, row.digits),
      sl: level(row.sl, row.digits), tp: level(row.tp, row.digits), current: level(row.current, row.digits), comment: row.comment,
      side: <span className={row.side === 'buy' ? 'mt5-positive' : 'mt5-negative'}>{position ? sideLabel[row.side]
        : row.side === 'buy' ? 'Buy Limit' : 'Sell Limit'}</span>,
      profit: position ? <span className={position.profit >= 0 ? 'mt5-positive' : 'mt5-negative'}>{position.profit.toFixed(2)}</span> : '—',
      strategy: position ? strategyEditor(position) : '—',
    }
    return columns.map(([id]) => id === 'symbol' ? <th scope="row" key={id}>{values[id]}</th>
      : <td key={id} onClick={id === 'strategy' ? event => event.stopPropagation() : undefined}>{values[id]}</td>)
  }
  return <div className="mt5-positions-scroll" tabIndex={0} aria-label="Open MT5 positions and limit orders">
    <table className="mt5-positions">
      {header(<th scope="col">Actions</th>)}
      <tbody>
        {!snapshot?.positions.length && !snapshot?.limits?.length && snapshot?.limits !== null && <tr><td colSpan={span}>{snapshot ? 'No open positions or working limit orders.' : 'Waiting for MT5 positions.'}</td></tr>}
        {snapshot?.positions.map(position => <tr key={position.ticket}
          className={canEditStops ? 'mt5-editable-row' : undefined} data-selected={selectedPosition === position.ticket || undefined}
          onClick={canEditStops ? () => edit(position) : undefined}>
          {cells(position, position)}
          <td className="mt5-position-actions"><button type="button" disabled={!canEditStops} aria-label={`Edit stops for ${position.symbol} #${position.ticket}`}
            aria-pressed={selectedPosition === position.ticket}
            onClick={event => { event.stopPropagation(); edit(position) }}>Edit stops</button>
            {showEntry && <button type="button" disabled={!Number.isFinite(position.time) || position.time <= 0}
              aria-label={`Show entry for ${position.symbol} #${position.ticket}`}
              onClick={event => { event.stopPropagation(); showEntry(position) }}>Show entry</button>}</td>
        </tr>)}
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

export function Mt5TradeDock({ symbol, timeframe = 'M1', generation, synthetic, terminalId, accountScope, onChartDraft, onPositionsChange, onSelectSymbol, onShowEntry, entryNotice, onCancelEntry }: {
  symbol: string; timeframe?: ChartTimeframe; generation?: number; synthetic: boolean; onChartDraft?: (draft: TradeChartDraft | null) => void
  terminalId?: string | null; accountScope?: string
  onPositionsChange?: (positions: readonly Position[] | null) => void; onSelectSymbol?: (symbol: string) => void
  onShowEntry?: (position: Position) => void; entryNotice?: string | null; onCancelEntry?: () => void
}) {
  const { snapshot, error, refresh } = useTradingSnapshot(symbol, generation, terminalId)
  const clock = useDisplayClock()
  const submission = useTradeSubmission(refresh, terminalId, accountScope)
  const [editing, setEditing] = useState<{ account: string; position: Position } | null>(null)
  const [selectedLimit, setSelectedLimit] = useState<{ account: string; order: LimitRow } | null>(null)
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
  const position = editing?.position
  const currentPosition = position && snapshot && editing.account === accountKey
    ? snapshot.positions.find(row => row.ticket === position.ticket && row.identifier === position.identifier && row.symbol === position.symbol) : undefined
  const limit = selectedLimit?.order.symbol === symbol && (!accountKey || selectedLimit.account === accountKey) ? selectedLimit.order : undefined
  const currentLimit = limit && snapshot?.limits?.find(order => order.ticket === limit.ticket && order.symbol === limit.symbol && order.side === limit.side)
  const closeLimit = () => setSelectedLimit(null)
  const receipt = submission.receipt
  const strategyExit = snapshot?.strategy_exit
  const positions = snapshot?.positions ?? null
  useLayoutEffect(() => () => onPositionsChange?.(null), [onPositionsChange])
  useLayoutEffect(() => { onPositionsChange?.(positions) }, [onPositionsChange, positions])
  const accountControls = <div className="mt5-trade-account">
      <LiveStrategyEditor label="Strategy" settings={strategy} timeframe={timeframe}
        cashAvailable={!snapshot || snapshot.currency === 'USD'} save={async next => {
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
      original={position} current={currentPosition} account={snapshot} chartSymbol={symbol} onChartDraft={onChartDraft}
      blocked={!!submission.pending} close={() => setEditing(null)} accountControls={accountControls}
      submit={async request => {
        const result = await submission.submit(request)
        if (result?.status === 'done') setEditing(current => current === editing ? null : current)
      }} />
      : <OrderTicket key={limit ? `${selectedLimit?.account}:${limit.ticket}:${limit.entry}:${limit.sl}:${limit.tp}` : `${symbol}:${accountKey}`} symbol={symbol} snapshot={snapshot} synthetic={synthetic}
        oneClick={oneClick} blocked={!!submission.pending} onChartDraft={onChartDraft} accountControls={accountControls} strategy={strategy} timeframe={timeframe}
        edit={limit ? { original: limit, current: currentLimit, close: closeLimit } : undefined}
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
      {strategyExit && <span role="status">{strategyExit.symbol} #{strategyExit.ticket} · {strategyExit.frame} MA exit · MT5 fill {strategyExit.price} @ {clock.chart(strategyExit.time * 1000, 'date-time-seconds')}</span>}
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
      strategyEditor={position => <LiveStrategyEditor label={`Strategy for ${position.symbol} #${position.ticket}`} position
        settings={position.strategy?.settings ?? defaultPaperExperimentTwo} timeframe={position.strategy?.chartTimeframe ?? timeframe}
        paused={position.strategy?.slPaused} status={position.strategy_status}
        cashAvailable={snapshot?.currency === 'USD' && cashStopsAvailable(position)} save={async (next: LiveStrategy) => {
          if (!snapshot) return 'Waiting for MT5 position data.'
          const result = await submission.submit({ request_id: crypto.randomUUID(), login: snapshot.login, server: snapshot.server,
            symbol: position.symbol, ticket: position.ticket, identifier: position.identifier, sl: position.sl, tp: position.tp,
            previous_sl: position.sl, previous_tp: position.tp, strategy_revision: position.strategy_revision ?? 0, strategy: next })
          if (result?.status === 'done') return undefined
          return result?.message ?? 'Check the pending MT5 request before saving again.'
        }} />}
      edit={position => {
        closeLimit()
        setEditing({ account: accountKey, position })
        onSelectSymbol?.(position.symbol)
      }}
      editLimit={order => {
        setEditing(null)
        setSelectedLimit({ account: accountKey, order })
        onSelectSymbol?.(order.symbol)
      }} />
  </section>
}
