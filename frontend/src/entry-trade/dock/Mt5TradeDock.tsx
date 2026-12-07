import { useState } from 'react'
import type { LimitChartDraft } from '../contracts/entry-trade-types'
import { OrderTicket } from './OrderTicket'
import { StopFields } from './StopFields'
import { cashStopsAvailable, changeStopUnit, stopPrice, type StopBasis, type StopsDraft } from './trade-stop-units'
import { type Position, type PositionStops, type TradeSnapshot, useTradeSubmission, useTradingSnapshot } from './use-mt5-trading'
import './mt5-trade-dock.css'

const oneClickKey = 'fyodor.mt5.one-click.v1'
const price = (value: number, digits: number) => value.toFixed(digits)
const level = (value: number, digits: number) => value ? price(value, digits) : '—'
const sideLabel = { buy: 'LONG', sell: 'SHORT' } as const

function readOneClick() {
  try { return localStorage.getItem(oneClickKey) === 'true' } catch { return false }
}

const brokerTime = (time: number) => new Date(time * 1000).toISOString().slice(0, 19).replace('T', ' ')

function PositionsTable({ snapshot, blocked, edit }: {
  snapshot: TradeSnapshot | null; blocked: boolean; edit: (position: Position) => void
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
        {snapshot?.limits?.map(order => <tr key={'order-' + order.ticket}>
          <th scope="row">{order.symbol}</th><td>{order.ticket}</td><td>{brokerTime(order.time)}</td>
          <td className={order.side === 'buy' ? 'mt5-positive' : 'mt5-negative'}>{order.side === 'buy' ? 'Buy Limit' : 'Sell Limit'}</td>
          <td>{order.volume}</td><td>{price(order.entry, order.digits)}</td>
          <td>{level(order.sl, order.digits)}</td><td>{level(order.tp, order.digits)}</td>
          <td>{level(order.current, order.digits)}</td><td>—</td><td>{order.comment}</td><td>Working</td>
        </tr>)}
        {snapshot?.limits === null && <tr><td colSpan={12}>Working limit orders are unavailable.</td></tr>}
      </tbody>
    </table>
  </div>
}

function StopEditor({ original, current, account, blocked, close, submit }: {
  original: Position; current: Position | undefined; account: TradeSnapshot | null; blocked: boolean
  close: () => void; submit: (request: PositionStops) => void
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
  </div>
}

export function Mt5TradeDock({ symbol, generation, synthetic, onChartDraft }: {
  symbol: string; generation?: number; synthetic: boolean; onChartDraft?: (draft: LimitChartDraft | null) => void
}) {
  const { snapshot, error, refresh } = useTradingSnapshot(symbol, generation)
  const submission = useTradeSubmission(refresh)
  const [editing, setEditing] = useState<{ account: string; position: Position } | null>(null)
  const [oneClick, setOneClick] = useState(readOneClick)
  const accountKey = snapshot ? `${snapshot.server}:${snapshot.login}` : ''
  const currentPosition = snapshot && editing?.account === accountKey
    ? snapshot.positions.find(position => position.ticket === editing.position.ticket && position.identifier === editing.position.identifier) : undefined
  const receipt = submission.receipt
  return <div className="mt5-trade-dock">
    <div className="mt5-trade-header">
      <span>{snapshot ? `${snapshot.server} #${snapshot.login}` : generation === undefined ? 'MT5 is disconnected' : 'Connecting to MT5…'}</span>
      <label><input type="checkbox" checked={oneClick} disabled={!!submission.pending}
        onChange={event => {
          const value = event.target.checked
          try { localStorage.setItem(oneClickKey, String(value)) } catch { /* The selection lasts until the dock closes. */ }
          setOneClick(value)
        }} /> One-click trading</label>
    </div>
    {editing ? <StopEditor key={editing.position.ticket} original={editing.position} current={currentPosition} account={snapshot}
      blocked={!!submission.pending} close={() => setEditing(null)} submit={submission.submit} />
      : <OrderTicket key={`${symbol}:${accountKey}`} symbol={symbol} snapshot={snapshot} synthetic={synthetic}
        oneClick={oneClick} blocked={!!submission.pending} submit={submission.submit} onChartDraft={onChartDraft} />}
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
    <PositionsTable snapshot={snapshot} blocked={!!submission.pending} edit={position => setEditing({ account: accountKey, position })} />
  </div>
}
