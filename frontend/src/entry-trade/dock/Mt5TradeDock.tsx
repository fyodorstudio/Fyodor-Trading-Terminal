import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useDisplayClock } from '../../appearance/time-display/useDisplayClock'
import { defaultPaperStrategy, paperStrategyError, type PaperStrategy } from '../../market-data/candlestick-chart/paper-strategy'
import { ReplayPopover } from '../../market-data/candlestick-chart/ReplayPopover'
import type { ChartTimeframe } from '../../market-data/contracts/ChartTimeframe'
import { useTradeColumns } from '../../workspace-docking/bottom-dock/useTradeColumns'
import type { TradeChartDraft, TradePricePreview } from '../contracts/entry-trade-types'
import { ClosedTrades } from './ClosedTrades'
import { LiveStrategyEditor } from './LiveStrategyEditor'
import { OrderTicket } from './OrderTicket'
import { PositionStrategyForm } from './PositionStrategyForm'
import { accountUnitsPerUsd, stopCashLabel, tradeCash, type StopField } from './trade-stop-units'
import { type LimitRow, type Position, type TradeSnapshot, tradeSource, useTradeSubmission, useTradingSnapshot } from './use-mt5-trading'
import './mt5-trade-dock.css'

const oneClickKey = 'fyodor.mt5.one-click.v2'
const strategyKey = 'fyodor.live-trade.strategy.v1'
const price = (value: number, digits: number) => value.toFixed(digits)
const level = (value: number, digits: number) => value ? price(value, digits) : '—'
const sideLabel = { buy: 'LONG', sell: 'SHORT' } as const
type StopSeed = { field: StopField }
const liveColumns = [
  ['symbol', 'Symbol'], ['ticket', 'Ticket'], ['time', 'Time'], ['side', 'Side'], ['volume', 'Lots'], ['entry', 'Entry'],
  ['sl', 'S/L'], ['tp', 'T/P'], ['current', 'Current'], ['profit', 'P/L'], ['source', 'Opened from'], ['comment', 'Comment'], ['strategy', 'Strategy'],
] as const

function readOneClick(account: string) {
  try { return !!account && localStorage.getItem(`${oneClickKey}:${account}`) === 'true' } catch { return false }
}

function readLiveStrategyDefaults() {
  try {
    const saved = JSON.parse(localStorage.getItem(strategyKey) ?? 'null') as PaperStrategy | null
    if (saved && !paperStrategyError(saved))
      return { ...saved, closeBeforeRollover: saved.closeBeforeRollover !== false }
  } catch { /* Restore blank strategy settings. */ }
  return defaultPaperStrategy
}

function ConfirmTradeAction({ label, text, disabled, reason, act }: {
  label: string; text: string; disabled: boolean; reason?: string; act: () => void
}) {
  const timer = useRef<number | undefined>(undefined)
  const [armed, setArmed] = useState(false)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  function reset() {
    window.clearTimeout(timer.current)
    timer.current = undefined
    setArmed(false)
  }

  return <span className="mt5-close-control">
    <button type="button" className="mt5-close-position" disabled={disabled}
      aria-label={label} aria-description={reason ?? 'Activate twice to confirm.'}
      title={reason ?? `Click twice to ${text.toLowerCase()}`} onBlur={reset}
      onKeyDown={event => {
        if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault()
        if (event.key === 'Escape') reset()
      }} onClick={event => {
        event.stopPropagation()
        if (timer.current !== undefined) {
          reset()
          if (!disabled) act()
          return
        }
        setArmed(true)
        timer.current = window.setTimeout(reset, 2500)
      }}>{text}</button>
    {armed && !disabled && <small className="mt5-close-hint" role="status">Press again to confirm</small>}
  </span>
}

function closeQuoteFresh(position: Position, snapshot: TradeSnapshot | null) {
  return position.close_quote_fresh ?? (snapshot?.symbol !== position.symbol || !!snapshot.quote?.fresh)
}

function PositionsTable({ snapshot, blocked, editLimit, showEntry, expandedTickets,
  selectedPosition, selectedLimit, strategyEditor, draft, preview, closeTrade, cancelOrder }: {
  snapshot: TradeSnapshot | null; blocked: boolean
  editLimit: (order: LimitRow, seed?: StopSeed) => void; showEntry?: (position: Position) => void; selectedPosition?: string; selectedLimit?: string
  expandedTickets?: ReadonlySet<string>
  strategyEditor: (position: Position) => ReactNode; draft: TradeChartDraft | null; preview: TradePricePreview | null
  closeTrade: (position: Position) => void
  cancelOrder: (order: LimitRow) => void
}) {
  const canEditStops = !blocked && !!snapshot?.can_trade
  const canCancel = !blocked && !!(snapshot?.can_cancel_order ?? snapshot?.can_trade)
  const clock = useDisplayClock()
  const { columns, header, picker } = useTradeColumns(liveColumns.map(([id, label]) =>
    [id, id === 'profit' && snapshot?.currency ? `${label} ${snapshot.currency}` : label] as const), 'fyodor.live-trade.hidden-columns.v1')
  const span = columns.length + 1
  const showStrategyColumn = columns.some(([id]) => id === 'strategy')

  function stopCell(row: LimitRow, field: StopField, position?: Position) {
    const name = field === 'sl' ? 'S/L' : 'T/P'
    const key = field === 'sl' ? 'slPrice' : 'tpPrice'
    const active = draft?.ticket === row.ticket && draft.symbol === row.symbol && (draft.entryPrice === undefined) === !!position
      ? draft : undefined
    const edited = active && (preview?.field === key ? preview.price : active[key])
    const value = edited ?? row[field]
    const cash = active?.cash ?? tradeCash(snapshot?.currency, row.entry, row.volume, { ...row, price_step: row.price_step ?? null })
    const estimate = stopCashLabel(value, row.side, active?.priceStep ?? row.price_step ?? 0, cash)
    return <div className="mt5-level-cell">
      <span>{level(value, row.digits)}{estimate && <small title="Estimated P/L at this price">{estimate}</small>}</span>
      {value !== row[field] && <small>Draft</small>}
      {!value && !position && <button type="button" disabled={!canEditStops} aria-label={`Add ${name} for ${row.symbol} #${row.ticket}`}
        title={`Add ${name} draft`} onClick={event => {
          event.stopPropagation()
          editLimit(row, { field })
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
      profit: position ? <span className={position.profit >= 0 ? 'mt5-positive' : 'mt5-negative'}>{position.profit.toFixed(2)}</span> : '—',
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
          const fresh = closeQuoteFresh(position, snapshot)
          return <tr key={`${position.ticket}:${position.identifier}`}
            data-selected={selectedPosition === position.ticket || undefined} data-viewing-levels={expanded || undefined}>
            {cells(position, position)}
            <td><div className="mt5-position-actions">
              <ConfirmTradeAction key={`${position.side}:${position.volume}:${canEditStops}:${fresh}`}
                label={`Close position ${position.symbol} #${position.ticket}`} text="Close position" disabled={!canEditStops || !fresh}
                reason={canEditStops && !fresh ? `Waiting for a fresh ${position.symbol} quote.` : undefined} act={() => closeTrade(position)} />
              {!showStrategyColumn && strategyEditor(position)}
              {showEntry && <button type="button" disabled={!hasEntryTime} aria-label={`Show entry for ${position.symbol} #${position.ticket}`}
                onClick={event => { event.stopPropagation(); showEntry(position) }}>Show entry</button>}
            </div></td>
          </tr>
        })}
        {snapshot?.limits?.map(order => <tr key={'order-' + order.ticket}
          className={blocked ? undefined : 'mt5-editable-row'} data-selected={selectedLimit === order.ticket || undefined}
          onClick={blocked ? undefined : () => editLimit(order)}>
          {cells(order)}<td><div className="mt5-position-actions"><button type="button" disabled={blocked}
            aria-label={`Edit ${order.symbol} limit order #${order.ticket}`} aria-pressed={selectedLimit === order.ticket}
            onClick={event => { event.stopPropagation(); editLimit(order) }}>Edit order</button>
            <ConfirmTradeAction key={`${order.side}:${order.volume}:${canCancel}`} label={`Cancel limit order ${order.symbol} #${order.ticket}`}
              text="Cancel order" disabled={!canCancel} act={() => cancelOrder(order)} />
          </div></td>
        </tr>)}
        {snapshot?.limits === null && <tr><td colSpan={span}>Working limit orders are unavailable.</td></tr>}
      </tbody>
    </table>
    {picker}
  </div>
}

export function Mt5TradeDock({ symbol, timeframe = 'M1', generation, synthetic, terminalId, accountScope, onChartDraft, onPositionsChange,
  onSelectSymbol, onShowEntry, expandedTickets, chartSelection, entryNotice, onCancelEntry }: {
  symbol: string; timeframe?: ChartTimeframe; generation?: number; synthetic: boolean; onChartDraft?: (draft: TradeChartDraft | null) => void
  terminalId?: string | null; accountScope?: string
  onPositionsChange?: (positions: readonly Position[] | null, account?: Pick<TradeSnapshot, 'login' | 'server'>) => void
  onSelectSymbol?: (symbol: string) => void
  onShowEntry?: (position: Position) => void; entryNotice?: string | null; onCancelEntry?: () => void
  expandedTickets?: ReadonlySet<string>
  chartSelection?: { position: Position }
}) {
  const { snapshot, error, refresh } = useTradingSnapshot(symbol, generation, terminalId)
  const clock = useDisplayClock()
  const submission = useTradeSubmission(refresh, terminalId, accountScope)
  const dockId = useId()
  const [editing, setEditing] = useState<{ account: string; position: Position; fromChart?: boolean } | null>(null)
  const dismissStrategy = useCallback(() => setEditing(null), [])
  const [selectedLimit, setSelectedLimit] = useState<{ account: string; order: LimitRow; seed?: StopSeed } | null>(null)
  const [showClosed, setShowClosed] = useState(false)
  const [draft, setDraft] = useState<TradeChartDraft | null>(null)
  const [preview, setPreview] = useState<TradePricePreview | null>(null)
  const draftRef = useRef<TradeChartDraft | null>(null)
  const publishPreview = useCallback((value: TradePricePreview | null) => {
    setPreview(value)
    draftRef.current?.onPreview(value)
  }, [])
  const publishDraft = useCallback((next: TradeChartDraft | null) => {
    draftRef.current = next
    setDraft(next)
    if (!next) setPreview(null)
    onChartDraft?.(next && { ...next, onPreview: publishPreview })
  }, [onChartDraft, publishPreview])
  const [strategy, setStrategy] = useState(readLiveStrategyDefaults)
  const accountKey = snapshot ? `${snapshot.server}:${snapshot.login}` : ''
  const [lastChartSelection, setLastChartSelection] = useState(chartSelection)
  if (chartSelection !== lastChartSelection) {
    setLastChartSelection(chartSelection)
    const requested = chartSelection?.position
    const position = requested && snapshot?.positions.find(row => row.ticket === requested.ticket &&
      row.identifier === requested.identifier && row.symbol === symbol)
    if (position && !submission.pending) {
      if (!editing) {
        setEditing({ account: accountKey, position, fromChart: true })
        setSelectedLimit(null)
        setShowClosed(false)
      } else if (draft?.onDismiss) {
        setEditing(editing.position.ticket === position.ticket ? null : { account: accountKey, position, fromChart: true })
      }
    }
  }
  const [oneClickSetting, setOneClick] = useState({ account: accountKey, enabled: readOneClick(accountKey) })
  const oneClick = oneClickSetting.account === accountKey && oneClickSetting.enabled
  if (oneClickSetting.account !== accountKey) setOneClick({ account: accountKey, enabled: readOneClick(accountKey) })
  const [previousSymbol, setPreviousSymbol] = useState(symbol)
  if (previousSymbol !== symbol) {
    setPreviousSymbol(symbol)
    if (editing && editing.position.symbol !== symbol) setEditing(null)
    if (selectedLimit && selectedLimit.order.symbol !== symbol) setSelectedLimit(null)
  }
  if (accountKey && editing && editing.account !== accountKey) setEditing(null)
  if (accountKey && selectedLimit && selectedLimit.account !== accountKey) setSelectedLimit(null)
  function closeTrade(position: Position) {
    if (!snapshot?.can_trade || submission.pending || !closeQuoteFresh(position, snapshot) || !snapshot.positions.some(row => row.identifier === position.identifier &&
        row.symbol === position.symbol && row.ticket === position.ticket && row.side === position.side && row.volume === position.volume)) return
    void submission.submit({ request_id: crypto.randomUUID(), login: snapshot.login, server: snapshot.server,
      symbol: position.symbol, ticket: position.ticket, identifier: position.identifier, close_side: position.side, volume: position.volume })
  }
  async function cancelOrder(order: LimitRow) {
    if (!snapshot || !(snapshot.can_cancel_order ?? snapshot.can_trade) || submission.pending || !snapshot.limits?.some(row => row.ticket === order.ticket &&
        row.symbol === order.symbol && row.side === order.side)) return
    const result = await submission.submit({ request_id: crypto.randomUUID(), login: snapshot.login, server: snapshot.server,
      symbol: order.symbol, cancel_order_ticket: order.ticket, side: order.side })
    if (result?.status === 'done') setSelectedLimit(current => current?.account === accountKey && current.order.ticket === order.ticket ? null : current)
  }
  const currentPosition = editing && snapshot && editing.account === accountKey
    ? snapshot.positions.find(row => row.ticket === editing.position.ticket && row.identifier === editing.position.identifier &&
      row.symbol === editing.position.symbol) : undefined
  if (editing && !currentPosition) setEditing(null)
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
  const headerStrategy = <LiveStrategyEditor label="Strategy for new live orders" buttonText="Strategy"
        settings={strategy} timeframe={timeframe} centAccount={unitsPerUsd === 100}
        cashAvailable={!snapshot || !!unitsPerUsd} save={async next => {
          try { localStorage.setItem(strategyKey, JSON.stringify(next.settings)) }
          catch { return 'Live Trade could not save the strategy defaults.' }
          setStrategy(next.settings)
        }} />
  const accountControls = <div className="mt5-trade-account">
    <button type="button" onClick={() => { setEditing(null); closeLimit(); setShowClosed(value => !value) }}>
      {showClosed ? 'Open Trade' : 'Closed Trade'}</button>
    <ReplayPopover label="Live Trade settings" buttonText="⚙" width={232}>{() => <>
      <strong>{snapshot ? `${snapshot.server} #${snapshot.login}` : generation === undefined ? 'MT5 is disconnected' : 'Connecting to MT5…'}</strong>
      <label className="mt5-one-click"><input type="checkbox" checked={oneClick} disabled={!accountKey || !!submission.pending}
        onChange={event => {
          const enabled = event.target.checked
          try { localStorage.setItem(`${oneClickKey}:${accountKey}`, String(enabled)) } catch { /* Keep the choice for this session. */ }
          setOneClick({ account: accountKey, enabled })
        }} /> One-click trading</label>
    </>}</ReplayPopover>
  </div>
  return <section id={dockId} className="mt5-trade-dock" aria-label="Live Trade">
    <OrderTicket key={limit ? `${selectedLimit?.account}:${limit.ticket}:${limit.entry}:${limit.sl}:${limit.tp}` : `${symbol}:${accountKey}`} symbol={symbol} snapshot={snapshot} synthetic={synthetic}
        oneClick={oneClick} blocked={!!submission.pending} onChartDraft={editing ? undefined : publishDraft}
        headerStrategy={headerStrategy} accountControls={accountControls} strategy={strategy} timeframe={timeframe}
        edit={limit ? { original: limit, current: currentLimit, close: closeLimit, seed: selectedLimit?.seed } : undefined}
        submit={async order => {
          const result = await submission.submit(order)
          if ('order_ticket' in order && result?.status === 'done') {
            setSelectedLimit(current => current === selectedLimit ? null : current)
          }
        }} />
    {(error || receipt || submission.pending || entryNotice || strategyExit) && <div className="mt5-trade-feedback">
      {error && <span role="status">{error}</span>}
      {entryNotice && <span role="status">{entryNotice}</span>}
      {onCancelEntry && <button type="button" onClick={onCancelEntry}>Cancel entry search</button>}
      {strategyExit && <span role="status">{strategyExit.symbol} #{strategyExit.ticket} · {strategyExit.reason === 'rollover'
        ? 'Scheduled close' : strategyExit.reason === 'milestone' ? 'SL+ milestone' : `${strategyExit.frame} MA exit`} · MT5 fill {strategyExit.price} @ {clock.chart(strategyExit.time * 1000, 'date-time-seconds')}</span>}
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
    {showClosed ? snapshot ? <ClosedTrades key={`${terminalId}:${accountKey}`} login={snapshot.login} server={snapshot.server}
      currency={snapshot.currency} terminalId={terminalId}
      refreshKey={snapshot.positions.map(row => `${row.identifier}:${row.volume}`).sort().join(',')} /> :
      <div className="mt5-trade-feedback" role="status">Waiting for MT5 history.</div>
      : <PositionsTable key={accountKey} snapshot={snapshot} blocked={!!submission.pending}
      selectedLimit={limit?.ticket} selectedPosition={currentPosition?.ticket} showEntry={onShowEntry}
      expandedTickets={expandedTickets} draft={draft} preview={preview}
      closeTrade={closeTrade}
      cancelOrder={cancelOrder}
      strategyEditor={position => <ReplayPopover label={`Strategy for ${position.symbol} #${position.ticket}`} buttonText="Strategy"
        expanded={currentPosition === position} width={660} keepOpen movable anchorId={editing?.fromChart ? dockId : undefined} onOpenChange={open => {
          if (!open) {
            setEditing(previous => previous?.position.ticket === position.ticket ? null : previous)
            return
          }
          closeLimit()
          setEditing({ account: accountKey, position })
          onSelectSymbol?.(position.symbol)
        }}>{close => <PositionStrategyForm position={position} account={snapshot} timeframe={timeframe}
          blocked={!!submission.pending} close={close} dismiss={dismissStrategy} onChartDraft={publishDraft}
          save={async request => {
            const result = await submission.submit(request)
            if (result?.status === 'done') return undefined
            return result?.message ?? 'Check the pending MT5 request before saving again.'
          }} />}</ReplayPopover>}
      editLimit={(order, seed) => {
        setEditing(null)
        setSelectedLimit({ account: accountKey, order, seed })
        onSelectSymbol?.(order.symbol)
      }} />}
  </section>
}
