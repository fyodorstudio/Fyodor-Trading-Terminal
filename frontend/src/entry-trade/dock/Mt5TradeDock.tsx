import { useLayoutEffect, useState } from 'react'
import type { TradeChartDraft } from '../contracts/entry-trade-types'
import { OrderTicket } from './OrderTicket'
import { PositionStopEditor } from './PositionStopEditor'
import { type LimitRow, type Position, type TradeSnapshot, useTradeSubmission, useTradingSnapshot } from './use-mt5-trading'
import './mt5-trade-dock.css'

const oneClickKey = 'fyodor.mt5.one-click.v1'
const price = (value: number, digits: number) => value.toFixed(digits)
const level = (value: number, digits: number) => value ? price(value, digits) : '—'
const sideLabel = { buy: 'LONG', sell: 'SHORT' } as const

function readOneClick() {
  try { return localStorage.getItem(oneClickKey) === 'true' } catch { return false }
}

const brokerTime = (time: number) => {
  const date = new Date(time * 1000)
  return time > 0 && Number.isFinite(date.valueOf()) ? date.toISOString().slice(0, 19).replace('T', ' ') : '—'
}

function PositionsTable({ snapshot, blocked, edit, editLimit, showEntry, selectedPosition, selectedLimit }: {
  snapshot: TradeSnapshot | null; blocked: boolean; edit: (position: Position) => void
  editLimit: (order: LimitRow) => void; showEntry?: (position: Position) => void; selectedPosition?: string; selectedLimit?: string
}) {
  const canEditStops = !blocked && !!snapshot?.can_trade
  return <div className="mt5-positions-scroll" tabIndex={0} aria-label="Open MT5 positions and limit orders">
    <table className="mt5-positions">
      <thead><tr>
        <th>Symbol</th><th>Ticket</th><th>Broker time</th><th>Side</th><th>Lots</th><th>Entry</th>
        <th>S/L</th><th>T/P</th><th>Current</th><th>P/L{snapshot?.currency && ' ' + snapshot.currency}</th><th>Comment</th><th>Actions</th>
      </tr></thead>
      <tbody>
        {!snapshot?.positions.length && !snapshot?.limits?.length && snapshot?.limits !== null && <tr><td colSpan={12}>{snapshot ? 'No open positions or working limit orders.' : 'Waiting for MT5 positions.'}</td></tr>}
        {snapshot?.positions.map(position => <tr key={position.ticket}
          className={canEditStops ? 'mt5-editable-row' : undefined} data-selected={selectedPosition === position.ticket || undefined}
          onClick={canEditStops ? () => edit(position) : undefined}>
          <th scope="row">{position.symbol}</th><td>{position.ticket}</td><td>{brokerTime(position.time)}</td>
          <td className={position.side === 'buy' ? 'mt5-positive' : 'mt5-negative'}>{sideLabel[position.side]}</td>
          <td>{position.volume}</td><td>{price(position.entry, position.digits)}</td>
          <td>{level(position.sl, position.digits)}</td><td>{level(position.tp, position.digits)}</td>
          <td>{price(position.current, position.digits)}</td>
          <td className={position.profit >= 0 ? 'mt5-positive' : 'mt5-negative'}>{position.profit.toFixed(2)}</td>
          <td>{position.comment}</td>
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
          <th scope="row">{order.symbol}</th><td>{order.ticket}</td><td>{brokerTime(order.time)}</td>
          <td className={order.side === 'buy' ? 'mt5-positive' : 'mt5-negative'}>{order.side === 'buy' ? 'Buy Limit' : 'Sell Limit'}</td>
          <td>{order.volume}</td><td>{price(order.entry, order.digits)}</td>
          <td>{level(order.sl, order.digits)}</td><td>{level(order.tp, order.digits)}</td>
          <td>{level(order.current, order.digits)}</td><td>—</td><td>{order.comment}</td><td><button type="button" disabled={blocked}
            aria-label={`Edit ${order.symbol} limit order #${order.ticket}`} aria-pressed={selectedLimit === order.ticket}
            onClick={event => { event.stopPropagation(); editLimit(order) }}>Edit order</button></td>
        </tr>)}
        {snapshot?.limits === null && <tr><td colSpan={12}>Working limit orders are unavailable.</td></tr>}
      </tbody>
    </table>
  </div>
}

export function Mt5TradeDock({ symbol, generation, synthetic, onChartDraft, onPositionsChange, onSelectSymbol, onShowEntry, entryNotice, onCancelEntry }: {
  symbol: string; generation?: number; synthetic: boolean; onChartDraft?: (draft: TradeChartDraft | null) => void
  onPositionsChange?: (positions: readonly Position[] | null) => void; onSelectSymbol?: (symbol: string) => void
  onShowEntry?: (position: Position) => void; entryNotice?: string | null; onCancelEntry?: () => void
}) {
  const { snapshot, error, refresh } = useTradingSnapshot(symbol, generation)
  const submission = useTradeSubmission(refresh)
  const [editing, setEditing] = useState<{ account: string; position: Position } | null>(null)
  const [selectedLimit, setSelectedLimit] = useState<{ account: string; order: LimitRow } | null>(null)
  const [oneClick, setOneClick] = useState(readOneClick)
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
  const positions = snapshot?.positions ?? null
  useLayoutEffect(() => () => onPositionsChange?.(null), [onPositionsChange])
  useLayoutEffect(() => { onPositionsChange?.(positions) }, [onPositionsChange, positions])
  const accountControls = <div className="mt5-trade-account">
      <label><input type="checkbox" checked={oneClick} disabled={!!submission.pending}
        onChange={event => {
          const value = event.target.checked
          try { localStorage.setItem(oneClickKey, String(value)) } catch { /* The selection lasts until the dock closes. */ }
          setOneClick(value)
        }} /> One-click trading</label>
      <span>{snapshot ? `${snapshot.server} #${snapshot.login}` : generation === undefined ? 'MT5 is disconnected' : 'Connecting to MT5…'}</span>
    </div>
  return <section className="mt5-trade-dock" aria-label="Entry Trade">
    {position ? <PositionStopEditor key={`${editing.account}:${position.ticket}:${position.identifier}:${position.side}:${position.entry}:${position.sl}:${position.tp}`}
      original={position} current={currentPosition} account={snapshot} chartSymbol={symbol} onChartDraft={onChartDraft}
      blocked={!!submission.pending} close={() => setEditing(null)} accountControls={accountControls}
      submit={async request => {
        const result = await submission.submit(request)
        if (result?.status === 'done') setEditing(current => current === editing ? null : current)
      }} />
      : <OrderTicket key={limit ? `${selectedLimit?.account}:${limit.ticket}:${limit.entry}:${limit.sl}:${limit.tp}` : `${symbol}:${accountKey}`} symbol={symbol} snapshot={snapshot} synthetic={synthetic}
        oneClick={oneClick} blocked={!!submission.pending} onChartDraft={onChartDraft} accountControls={accountControls}
        edit={limit ? { original: limit, current: currentLimit, close: closeLimit } : undefined}
        submit={async order => {
          const result = await submission.submit(order)
          if ('order_ticket' in order && result?.status === 'done') {
            setSelectedLimit(current => current === selectedLimit ? null : current)
          }
        }} />}
    {(error || receipt || submission.pending || entryNotice) && <div className="mt5-trade-feedback">
      {error && <span role="status">{error}</span>}
      {entryNotice && <span role="status">{entryNotice}</span>}
      {onCancelEntry && <button type="button" onClick={onCancelEntry}>Cancel entry search</button>}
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
    <PositionsTable snapshot={snapshot} blocked={!!submission.pending} selectedLimit={limit?.ticket} selectedPosition={currentPosition?.ticket} showEntry={onShowEntry}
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
