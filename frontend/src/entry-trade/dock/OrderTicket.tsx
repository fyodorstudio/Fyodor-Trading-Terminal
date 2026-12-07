import { useCallback, useLayoutEffect, useState } from 'react'
import { getPipMultiplier, type LimitChartDraft, type TradePriceField } from '../contracts/entry-trade-types'
import { StopFields } from './StopFields'
import { cashStopsAvailable, changeStopUnit, emptyStops, snapTradePrice, stopInput, stopPrice, type StopBasis, type StopField } from './trade-stop-units'
import type { EntryOrder, TradeSnapshot } from './use-mt5-trading'

type OrderMode = 'market' | 'buy-limit' | 'sell-limit'
const limitLabel = { buy: 'Buy Limit', sell: 'Sell Limit' } as const
const sideLabel = { buy: 'LONG', sell: 'SHORT' } as const

export function OrderTicket({ symbol, snapshot, synthetic, oneClick, blocked, submit, onChartDraft }: {
  symbol: string; snapshot: TradeSnapshot | null; synthetic: boolean; oneClick: boolean; blocked: boolean
  submit: (order: EntryOrder) => void; onChartDraft?: (draft: LimitChartDraft | null) => void
}) {
  const quote = synthetic ? null : snapshot?.quote
  const [mode, setMode] = useState<OrderMode>('market')
  const [entry, setEntry] = useState('')
  const [stops, setStops] = useState(emptyStops)
  const [volumeDraft, setVolume] = useState<string | null>(null)
  const [comment, setComment] = useState('')
  const [review, setReview] = useState<EntryOrder | null>(null)
  const [previousOneClick, setPreviousOneClick] = useState(oneClick)
  if (previousOneClick !== oneClick) {
    setPreviousOneClick(oneClick)
    setReview(null)
  }
  const volumeText = volumeDraft ?? (quote ? String(quote.volume_min) : '')
  const volume = Number(volumeText)
  const volumeSteps = quote ? (volume - quote.volume_min) / quote.volume_step : NaN
  const validVolume = !!quote && volume >= quote.volume_min && volume <= quote.volume_max
    && Math.abs(volumeSteps - Math.round(volumeSteps)) < 0.000001
  const limitSide: EntryOrder['side'] | null = mode === 'market' ? null : mode === 'buy-limit' ? 'buy' : 'sell'
  const entryPrice = Number(entry)
  const ready = !blocked && !!snapshot?.can_trade && !!quote?.fresh
  const disabled = !quote || blocked || !!review
  const priceStep = quote?.price_step ?? 0
  const digits = quote?.digits ?? 5
  const tickProfit = quote?.tick_profit
  const tickLoss = quote?.tick_loss
  const stopDistance = quote?.stop_distance ?? 0
  const nettingPosition = snapshot?.netting && snapshot.positions.find(position => position.symbol === symbol)

  const marketBasis = (side: EntryOrder['side']): StopBasis | undefined => quote
    ? { entry: side === 'buy' ? quote.ask : quote.bid, volume, symbol, side, format: quote } : undefined
  const chartEntry = limitSide && quote && Number.isFinite(entryPrice) && entryPrice > 0 ? entryPrice : null
  const limitBasis: StopBasis | undefined = chartEntry && limitSide && quote
    ? { entry: chartEntry, volume, symbol, side: limitSide, format: quote } : undefined

  const stopSl = stopPrice(stops, 'sl', limitBasis)
  const stopTp = stopPrice(stops, 'tp', limitBasis)
  const chartSl = Number.isFinite(stopSl) && stopSl > 0 ? stopSl : null
  const chartTp = Number.isFinite(stopTp) && stopTp > 0 ? stopTp : null
  const draggable = !disabled

  const changeChartPrice = useCallback((field: TradePriceField, value: number) => {
    if (!limitSide || !chartEntry || priceStep <= 0) return
    const snapped = snapTradePrice(value, priceStep, digits)
    if (snapped <= 0) return
    if (field === 'entryPrice') {
      setEntry(String(snapped))
      return
    }
    const key = field === 'slPrice' ? 'sl' : 'tp'
    const basis: StopBasis = { entry: chartEntry, volume, symbol, side: limitSide,
      format: { digits, price_step: priceStep, tick_profit: tickProfit, tick_loss: tickLoss } }
    setStops(draft => {
      const result = stopInput(snapped, draft.unit, key, basis)
      return result ? { ...draft, [key]: result } : draft
    })
  }, [chartEntry, limitSide, digits, priceStep, symbol, tickLoss, tickProfit, volume])

  useLayoutEffect(() => () => onChartDraft?.(null), [onChartDraft])
  useLayoutEffect(() => {
    onChartDraft?.(chartEntry && limitSide ? {
      symbol, precision: digits, priceStep, draggable, onPriceChange: changeChartPrice,
      plan: { direction: limitSide === 'buy' ? 'long' : 'short', entryPrice: chartEntry, slPrice: chartSl, tpPrice: chartTp, showOnChart: true },
    } : null)
  }, [onChartDraft, chartEntry, chartSl, chartTp, changeChartPrice, digits, draggable, limitSide, priceStep, symbol])

  function chooseMode(next: OrderMode) {
    setMode(next)
    if (next === 'market' || !quote || !priceStep) return
    const distance = Math.max(1 / getPipMultiplier(symbol, digits), stopDistance + priceStep)
    const seeded = next === 'buy-limit' ? quote.ask - distance : quote.bid + distance
    setEntry(seeded > 0 ? String(snapTradePrice(seeded, priceStep, digits)) : '')
  }

  function addStop(field: StopField) {
    if (!limitBasis || !priceStep) return
    const distance = Math.max(stopDistance + priceStep, priceStep * 10, 1 / getPipMultiplier(symbol, digits))
    const raise = (limitSide === 'buy') === (field === 'tp')
    changeChartPrice(field === 'sl' ? 'slPrice' : 'tpPrice', entryPrice + (raise ? distance : -distance))
  }

  function makeLevels(side: EntryOrder['side']) {
    const basis = limitSide ? limitBasis : marketBasis(side)
    return { sl: stopPrice(stops, 'sl', basis), tp: stopPrice(stops, 'tp', basis) }
  }

  function stopSideValid(side: EntryOrder['side'], sl: number, tp: number) {
    if (!Number.isFinite(sl) || !Number.isFinite(tp)) return false
    if (!limitSide) return true
    const sign = side === 'buy' ? 1 : -1
    const min = Math.max(priceStep, stopDistance) - priceStep / 1000
    return (!sl || (entryPrice - sl) * sign >= min) && (!tp || (tp - entryPrice) * sign >= min)
  }

  const limitGap = limitSide === 'buy' ? (quote?.ask ?? 0) - entryPrice : entryPrice - (quote?.bid ?? 0)
  const validLimit = !limitSide || (!!limitBasis && !!quote?.limit_time && limitGap > 0 && limitGap + priceStep / 1000 >= stopDistance)
  const submittable = (side: EntryOrder['side']) => {
    const { sl, tp } = makeLevels(side)
    return ready && validVolume && validLimit && quote?.[side] && stopSideValid(side, sl, tp)
  }

  function prepare(side: EntryOrder['side']) {
    if (!snapshot || !submittable(side)) return
    const { sl, tp } = makeLevels(side)
    const order: EntryOrder = { request_id: crypto.randomUUID(), login: snapshot.login, server: snapshot.server,
      symbol, side, volume, sl, tp, comment, ...(limitSide ? { limit_price: entryPrice } : {}) }
    if (oneClick) submit(order)
    else setReview(order)
  }

  function quoteLabel(side: EntryOrder['side']) {
    return quote?.fresh ? (side === 'buy' ? quote.ask : quote.bid).toFixed(digits) : '—'
  }

  return <div className="mt5-ticket">
    <div className="mt5-ticket-primary">
      <strong className="mt5-ticket-symbol" title={symbol}>{symbol || 'Select a symbol'}</strong>
      <label htmlFor="mt5-volume">Lots <input id="mt5-volume" type="number" value={volumeText}
        min={quote?.volume_min} max={quote?.volume_max} step={quote?.volume_step ?? 'any'}
        aria-invalid={!!quote && !validVolume} disabled={disabled} onChange={event => setVolume(event.target.value)} /></label>
      <label htmlFor="mt5-order-mode">Order <select id="mt5-order-mode" value={mode} disabled={disabled}
        onChange={event => chooseMode(event.target.value as OrderMode)}>
        <option value="market">Market</option>
        <option value="buy-limit" disabled={!quote?.limit_time || !quote.buy}>Buy Limit</option>
        <option value="sell-limit" disabled={!quote?.limit_time || !quote.sell}>Sell Limit</option>
      </select></label>
      {limitSide ? <>
        <label htmlFor="mt5-limit-entry">Entry <input id="mt5-limit-entry" type="number" min="0" step={priceStep || 'any'}
          value={entry} disabled={disabled} aria-invalid={!!entry && !validLimit} onChange={event => setEntry(event.target.value)} /></label>
        <button type="button" className={limitSide === 'buy' ? 'mt5-buy' : 'mt5-sell'}
          disabled={!submittable(limitSide) || !!review} onClick={() => prepare(limitSide)}>Place {limitLabel[limitSide]}</button>
      </> : <>
        <button type="button" className="mt5-buy" disabled={!submittable('buy') || !!review}
          onClick={() => prepare('buy')}>LONG · ASK {quoteLabel('buy')}</button>
        <button type="button" className="mt5-sell" disabled={!submittable('sell') || !!review}
          onClick={() => prepare('sell')}>SHORT · BID {quoteLabel('sell')}</button>
      </>}
    </div>
    <div className="mt5-ticket-secondary">
      <StopFields id="mt5-ticket" draft={stops} currency={snapshot?.currency} cashAvailable={cashStopsAvailable(quote)}
        step={priceStep} update={(field, value) => setStops(draft => ({ ...draft, [field]: value }))}
        changeUnit={unit => setStops(draft => changeStopUnit(draft, unit, limitBasis))}
        disabled={disabled} addOnChart={limitBasis ? addStop : undefined} />
      <label htmlFor="mt5-comment">Comment <input id="mt5-comment" value={comment} maxLength={31}
        disabled={disabled} onChange={event => setComment(event.target.value)} /></label>
    </div>
    <div className="mt5-ticket-status" role="status">
      {synthetic ? 'Synthetic symbols are unavailable for trading.'
        : snapshot && !snapshot.can_trade ? (snapshot.trade_block ?? 'Check the Algo Trading switch in the MT5 toolbar.')
        : snapshot && !quote ? 'This symbol is unavailable for trading.'
        : quote && !quote.fresh ? 'Waiting for a fresh MT5 quote.'
        : quote && !validVolume ? `Volume ${quote.volume_min}–${quote.volume_max} lots, step ${quote.volume_step}.`
        : limitSide && !validLimit ? `Entry must be ${limitSide === 'buy' ? 'below Ask' : 'above Bid'} and meet the broker’s minimum distance.`
        : limitSide && !stopSideValid(limitSide, stopSl, stopTp) ? 'S/L and T/P must be on the correct sides of the entry and meet the broker’s minimum distance.'
        : nettingPosition ? 'This order can change the existing net position and its S/L or T/P.'
        : stops.unit === 'cash' ? 'Cash estimates use MT5 tick values and exclude trading costs.' : null}
    </div>
    {review && <div className="mt5-trade-review" role="group" aria-label={review.limit_price ? 'Confirm limit order' : 'Confirm market order'}>
      <span><strong>{review.limit_price ? limitLabel[review.side] : sideLabel[review.side]} {review.volume} lots · {review.symbol}</strong>
        {review.limit_price ? ` · ${review.limit_price.toFixed(digits)} · ${quote?.limit_time === 'day' ? 'Day' : 'GTC'}` : ' · Market'}
        {review.sl > 0 && ` · S/L ${review.sl}`}{review.tp > 0 && ` · T/P ${review.tp}`}
        {review.comment && ` · “${review.comment}”`}
        {' · '}{review.server} #{review.login}
      </span>
      <button type="button" disabled={!submittable(review.side) || snapshot?.login !== review.login || snapshot?.server !== review.server}
        onClick={() => { setReview(null); submit(review) }}>{review.limit_price ? 'Send limit order' : 'Send market order'}</button>
      <button type="button" onClick={() => setReview(null)}>Cancel</button>
    </div>}
  </div>
}
