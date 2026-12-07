import { useState, type ReactNode } from 'react'
import type { LimitChartDraft } from '../contracts/entry-trade-types'
import { OrderTicket } from './OrderTicket'
import { StopFields } from './StopFields'
import { cashStopsAvailable, changeStopUnit, stopPrice, type StopBasis, type StopsDraft } from './trade-stop-units'
import { type LimitRow, type Position, type PositionStops, type TradeSnapshot, useTradeSubmission, useTradingSnapshot } from './use-mt5-trading'
import './mt5-trade-dock.css'

const oneClickKey = 'fyodor.mt5.one-click.v1'
const price = (value: number, digits: number) => value.toFixed(digits)
const level = (value: number, digits: number) => value ? price(value, digits) : '—'
const sideLabel = { buy: 'LONG', sell: 'SHORT' } as const

function readOneClick() {
  try { return localStorage.getItem(oneClickKey) === 'true' } catch { return false }
}

const brokerTime = (time: number) => new Date(time * 1000).toISOString().slice(0, 19).replace('T', ' ')

function PositionsTable({ snapshot, blocked, edit, editLimit, selectedLimit }: {
  snapshot: TradeSnapshot | null; blocked: boolean; edit: (position: Position) => void
  editLimit: (order: LimitRow) => void; selectedLimit?: string
}) {
  return <div className="mt5-positions-scroll" tabIndex={0} aria-label="Open MT5 positions and limit orders">
    <table className="mt5-positions">
      <thead><tr>
        <th>Symbol</th><th>Ticket</th><th>Broker time</th><th>Side</th><th>Lots</th><th>Entry</th>
        <th>S/L</th><th>T/P</th><th>Current</th><th>P/L{snapshot?.currency && ' ' + snapshot.currency}</th><th>Comment</th><th>Actions</th>
      </tr></thead>
      <tbody>
        {!snapshot?.positions.length && !snapshot?.limits?.length && snapshot?.limits !== null && <tr><td colSpan={12}>{snapshot ? 'No open positions or working limit orders.' : 'Waiting for MT5 positions.'}</td></tr>}
        {snapshot?.positions.map(position => <tr key={position.ticket}>
          <th scope="row">{position.symbol}</th><td>{position.ticket}</td><td>{brokerTime(position.time)}</td>
          <td className={position.side === 'buy' ? 'mt5-positive' : 'mt5-negative'}>{sideLabel[position.side]}</td>
          <td>{position.volume}</td><td>{price(position.entry, position.digits)}</td>
          <td>{level(position.sl, position.digits)}</td><td>{level(position.tp, position.digits)}</td>
          <td>{price(position.current, position.digits)}</td>
          <td className={position.profit >= 0 ? 'mt5-positive' : 'mt5-negative'}>{position.profit.toFixed(2)}</td>
          <td>{position.comment}</td>
          <td><button type="button" disabled={blocked || !snapshot.can_trade} aria-label={`Edit stops for ${position.symbol} #${position.ticket}`}
            onClick={() => edit(position)}>Edit stops</button></td>
        </tr>)}
        {snapshot?.limits?.map(order => <tr key={'order-' + order.ticket}
          className={blocked ? undefined : 'mt5-limit-row'} data-selected={selectedLimit === order.ticket || undefined}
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

function StopEditor({ original, current, account, blocked, close, submit, accountControls }: {
  original: Position; current: Position | undefined; account: TradeSnapshot | null; blocked: boolean
  close: () => void; submit: (request: PositionStops) => void; accountControls: ReactNode
}) {
  const [draft, setDraft] = useState<StopsDraft>({ unit: 'price', sl: original.sl ? String(original.sl) : '', tp: original.tp ? String(original.tp) : '' })
  const basis: StopBasis = { entry: original.entry, volume: current?.volume ?? original.volume, symbol: original.symbol,
    side: original.side, format: current ?? original, allowSigned: true }
  const sl = stopPrice(draft, 'sl', basis)
  const tp = stopPrice(draft, 'tp', basis)
  const valid = Number.isFinite(sl) && Number.isFinite(tp) && sl >= 0 && tp >= 0
  const changed = current && (current.sl !== original.sl || current.tp !== original.tp)
  return <div className="mt5-trade-review" role="group" aria-label="Edit position stops">
    <strong>{original.symbol} #{original.ticket}</strong>
    <StopFields id="mt5-position" draft={draft} currency={account?.currency} cashAvailable={cashStopsAvailable(basis.format)}
      step={original.price_step} signedDistances update={(field, value) => setDraft(values => ({ ...values, [field]: value }))}
      changeUnit={unit => setDraft(values => changeStopUnit(values, unit, basis))} />
    <button type="button" disabled={blocked || !account?.can_trade || !current || !!changed || !valid || (sl === original.sl && tp === original.tp)}
      onClick={() => {
        if (!account) return
        submit({ request_id: crypto.randomUUID(), login: account.login, server: account.server, symbol: original.symbol,
          ticket: original.ticket, identifier: original.identifier, sl, tp, previous_sl: original.sl, previous_tp: original.tp })
        close()
      }}>Update stops</button>
    <button type="button" onClick={close}>Cancel</button>
    {!current ? <span role="status">Position unavailable.</span> : changed ? <span role="status">Levels changed in MT5. Reopen to review.</span>
      : <span>Clear a field to remove its level.</span>}
    {accountControls}
  </div>
}

export function Mt5TradeDock({ symbol, generation, synthetic, onChartDraft, onSelectSymbol }: {
  symbol: string; generation?: number; synthetic: boolean; onChartDraft?: (draft: LimitChartDraft | null) => void
  onSelectSymbol?: (symbol: string) => void
}) {
  const { snapshot, error, refresh } = useTradingSnapshot(symbol, generation)
  const submission = useTradeSubmission(refresh)
  const [editing, setEditing] = useState<{ account: string; position: Position } | null>(null)
  const [selectedLimit, setSelectedLimit] = useState<{ account: string; order: LimitRow } | null>(null)
  const [oneClick, setOneClick] = useState(readOneClick)
  const accountKey = snapshot ? `${snapshot.server}:${snapshot.login}` : ''
  const currentPosition = snapshot && editing?.account === accountKey
    ? snapshot.positions.find(position => position.ticket === editing.position.ticket && position.identifier === editing.position.identifier) : undefined
  const limit = selectedLimit?.order.symbol === symbol && (!accountKey || selectedLimit.account === accountKey) ? selectedLimit.order : undefined
  const currentLimit = limit && snapshot?.limits?.find(order => order.ticket === limit.ticket && order.symbol === limit.symbol && order.side === limit.side)
  const closeLimit = () => setSelectedLimit(null)
  const receipt = submission.receipt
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
    {editing ? <StopEditor key={editing.position.ticket} original={editing.position} current={currentPosition} account={snapshot}
      blocked={!!submission.pending} close={() => setEditing(null)} submit={submission.submit} accountControls={accountControls} />
      : <OrderTicket key={limit ? `${limit.ticket}:${limit.entry}:${limit.sl}:${limit.tp}` : `${symbol}:${accountKey}`} symbol={symbol} snapshot={snapshot} synthetic={synthetic}
        oneClick={oneClick} blocked={!!submission.pending} onChartDraft={onChartDraft} accountControls={accountControls}
        edit={limit ? { original: limit, current: currentLimit, close: closeLimit } : undefined}
        submit={async order => {
          const result = await submission.submit(order)
          if ('order_ticket' in order && result?.status === 'done') {
            setSelectedLimit(current => current?.order.ticket === order.order_ticket ? null : current)
          }
        }} />}
    {(error || receipt || submission.pending) && <div className="mt5-trade-feedback">
      {error && <span role="status">{error}</span>}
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
    <PositionsTable snapshot={snapshot} blocked={!!submission.pending} selectedLimit={limit?.ticket}
      edit={position => { closeLimit(); setEditing({ account: accountKey, position }) }}
      editLimit={order => {
        setEditing(null)
        setSelectedLimit({ account: accountKey, order })
        if (order.symbol !== symbol) onSelectSymbol?.(order.symbol)
      }} />
  </section>
}
