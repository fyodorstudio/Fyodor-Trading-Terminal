import { useState } from 'react'
import { type MarketOrder, type Position, type PositionStops, type TradeSnapshot, useTradeSubmission, useTradingSnapshot } from './use-mt5-trading'
import './mt5-trade-dock.css'

const oneClickKey = 'fyodor.mt5.one-click.v1'
const price = (value: number, digits: number) => value.toFixed(digits)
const level = (value: number, digits: number) => value ? price(value, digits) : '—'
const sideLabel = { buy: 'LONG', sell: 'SHORT' } as const

function readOneClick() {
  try { return localStorage.getItem(oneClickKey) === 'true' } catch { return false }
}

function StopFields({ id, sl, tp, step, update, disabled }: {
  id: string; sl: string; tp: string; step?: number | null; update: (field: 'sl' | 'tp', value: string) => void; disabled?: boolean
}) {
  return <>
    <label htmlFor={id + '-sl'}>S/L <input id={id + '-sl'} type="number" min="0" step={step || 'any'} placeholder="—"
      value={sl} disabled={disabled} onChange={event => update('sl', event.target.value)} /></label>
    <label htmlFor={id + '-tp'}>T/P <input id={id + '-tp'} type="number" min="0" step={step || 'any'} placeholder="—"
      value={tp} disabled={disabled} onChange={event => update('tp', event.target.value)} /></label>
  </>
}

function OrderTicket({ symbol, snapshot, synthetic, oneClick, blocked, submit }: {
  symbol: string; snapshot: TradeSnapshot | null; synthetic: boolean; oneClick: boolean; blocked: boolean; submit: (order: MarketOrder) => void
}) {
  const quote = synthetic ? null : snapshot?.quote
  const [draft, setDraft] = useState({ volume: null as string | null, sl: '', tp: '', comment: '' })
  const [review, setReview] = useState<MarketOrder | null>(null)
  const volumeText = draft.volume ?? (quote ? String(quote.volume_min) : '')
  const volume = Number(volumeText)
  const sl = Number(draft.sl)
  const tp = Number(draft.tp)
  const volumeSteps = quote ? (volume - quote.volume_min) / quote.volume_step : NaN
  const validVolume = !!quote && volume >= quote.volume_min && volume <= quote.volume_max
    && Math.abs(volumeSteps - Math.round(volumeSteps)) < 0.000001
  const valid = validVolume && Number.isFinite(sl) && Number.isFinite(tp) && sl >= 0 && tp >= 0
  const ready = !blocked && !!snapshot?.can_trade && !!quote?.fresh
  const update = (key: keyof typeof draft, value: string) => setDraft(current => ({ ...current, [key]: value }))
  const nettingPosition = snapshot?.netting && snapshot.positions.find(position => position.symbol === symbol)

  function prepare(side: MarketOrder['side']) {
    if (!snapshot || !ready || !valid || !quote?.[side]) return
    const order = { request_id: crypto.randomUUID(), login: snapshot.login, server: snapshot.server,
      symbol, side, volume, sl, tp, comment: draft.comment }
    if (oneClick) submit(order)
    else setReview(order)
  }

  function quoteLabel(side: MarketOrder['side']) {
    return quote?.fresh ? price(side === 'buy' ? quote.ask : quote.bid, quote.digits) : '—'
  }

  return <div className="mt5-ticket">
    <div className="mt5-ticket-primary">
      <strong className="mt5-ticket-symbol" title={symbol}>{symbol || 'Select a symbol'}</strong>
      <label htmlFor="mt5-volume">Lots <input id="mt5-volume" type="number" value={volumeText}
        min={quote?.volume_min} max={quote?.volume_max} step={quote?.volume_step ?? 'any'}
        aria-invalid={!!quote && !validVolume} disabled={!quote || blocked || !!review}
        onChange={event => update('volume', event.target.value)} /></label>
      <button type="button" className="mt5-buy" disabled={!ready || !valid || !quote?.buy || !!review}
        onClick={() => prepare('buy')}>LONG · ASK {quoteLabel('buy')}</button>
      <button type="button" className="mt5-sell" disabled={!ready || !valid || !quote?.sell || !!review}
        onClick={() => prepare('sell')}>SHORT · BID {quoteLabel('sell')}</button>
    </div>
    <div className="mt5-ticket-secondary">
      <StopFields id="mt5-ticket" sl={draft.sl} tp={draft.tp} step={quote?.price_step} update={update} disabled={!quote || blocked || !!review} />
      <label htmlFor="mt5-comment">Comment <input id="mt5-comment" value={draft.comment} maxLength={31}
        disabled={!quote || blocked || !!review} onChange={event => update('comment', event.target.value)} /></label>
    </div>
    <div className="mt5-ticket-status" role="status">
      {synthetic ? 'Synthetic symbols are unavailable for trading.'
        : snapshot && !snapshot.can_trade ? 'Trading is disabled in MT5. Check terminal and account permissions.'
        : snapshot && !quote ? 'This symbol is unavailable for trading.'
        : quote && !quote.fresh ? 'Waiting for a fresh MT5 quote.'
        : quote && !validVolume ? `Volume: ${quote.volume_min}–${quote.volume_max} lots, step ${quote.volume_step}.`
        : nettingPosition ? 'This order can change the existing net position and its S/L or T/P.' : null}
    </div>
    {review && <div className="mt5-trade-review" role="group" aria-label="Confirm market order">
      <span><strong>{sideLabel[review.side]} {review.volume} lots · {review.symbol}</strong> · Market
        {review.sl > 0 && ` · S/L ${review.sl}`}{review.tp > 0 && ` · T/P ${review.tp}`}
        {review.comment && ` · “${review.comment}”`}
        {' · '}{review.server} #{review.login}
      </span>
      <button type="button" disabled={!ready || !quote?.[review.side] || snapshot?.login !== review.login || snapshot.server !== review.server}
        onClick={() => { setReview(null); submit(review) }}>Send market order</button>
      <button type="button" onClick={() => setReview(null)}>Cancel</button>
    </div>}
  </div>
}

const brokerTime = (time: number) => new Date(time * 1000).toISOString().slice(0, 19).replace('T', ' ')

function PositionsTable({ snapshot, blocked, edit }: {
  snapshot: TradeSnapshot | null; blocked: boolean; edit: (position: Position) => void
}) {
  return <div className="mt5-positions-scroll" tabIndex={0} aria-label="Open MT5 positions">
    <table className="mt5-positions">
      <thead><tr>
        <th>Symbol</th><th>Ticket</th><th>Broker time</th><th>Side</th><th>Lots</th><th>Entry</th>
        <th>S/L</th><th>T/P</th><th>Current</th><th>P/L{snapshot?.currency && ' ' + snapshot.currency}</th><th>Comment</th><th>Actions</th>
      </tr></thead>
      <tbody>
        {!snapshot?.positions.length && <tr><td colSpan={12}>{snapshot ? 'No open positions.' : 'Waiting for MT5 positions.'}</td></tr>}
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
      </tbody>
    </table>
  </div>
}

function StopEditor({ original, current, account, blocked, close, submit }: {
  original: Position; current: Position | undefined; account: TradeSnapshot | null; blocked: boolean
  close: () => void; submit: (request: PositionStops) => void
}) {
  const [draft, setDraft] = useState({ sl: original.sl ? String(original.sl) : '', tp: original.tp ? String(original.tp) : '' })
  const sl = Number(draft.sl)
  const tp = Number(draft.tp)
  const valid = Number.isFinite(sl) && Number.isFinite(tp) && sl >= 0 && tp >= 0
  const changed = current && (current.sl !== original.sl || current.tp !== original.tp)
  return <div className="mt5-trade-review" role="group" aria-label="Edit position stops">
    <strong>{original.symbol} #{original.ticket}</strong>
    <StopFields id="mt5-position" {...draft} step={original.price_step} update={(field, value) => setDraft(values => ({ ...values, [field]: value }))} />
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

export function Mt5TradeDock({ symbol, generation, synthetic }: { symbol: string; generation?: number; synthetic: boolean }) {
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
      : <OrderTicket key={`${symbol}:${accountKey}:${oneClick}`} symbol={symbol} snapshot={snapshot} synthetic={synthetic}
        oneClick={oneClick} blocked={!!submission.pending} submit={submission.submit} />}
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
