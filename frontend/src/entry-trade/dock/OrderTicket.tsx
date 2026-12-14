import { useCallback, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { paperExperimentTwoUsesCash, type LiveStrategySettings } from '../../market-data/candlestick-chart/paper-experiment-two'
import type { ChartTimeframe } from '../../market-data/contracts/ChartTimeframe'
import { getPipMultiplier, type TradeChartDraft, type TradePriceField, type TradePricePreview } from '../contracts/entry-trade-types'
import { StopFields } from './StopFields'
import { accountUnitsPerUsd, cashStopsAvailable, changeStopUnit, emptyStops, isTradePriceAligned, seedTradeStop, snapTradePrice, stopInput, stopPrice,
  tradeCash, type StopBasis, type StopField, type StopUnit } from './trade-stop-units'
import type { EntryOrder, LimitRow, TradeSnapshot, WorkingLimitEdit } from './use-mt5-trading'

type OrderMode = 'market' | 'buy-limit' | 'sell-limit'
type TicketRequest = EntryOrder | WorkingLimitEdit
const limitLabel = { buy: 'Buy Limit', sell: 'Sell Limit' } as const
const sideLabel = { buy: 'LONG', sell: 'SHORT' } as const
const stopFields = ['sl', 'tp'] as const

export function OrderTicket({ symbol, snapshot, synthetic, oneClick, blocked, submit, onChartDraft, accountControls, edit,
  strategy, timeframe }: {
  symbol: string; snapshot: TradeSnapshot | null; synthetic: boolean; oneClick: boolean; blocked: boolean
  submit: (order: TicketRequest) => void; onChartDraft?: (draft: TradeChartDraft | null) => void; accountControls: ReactNode
  edit?: { original: LimitRow; current: LimitRow | undefined; close: () => void; seed?: { field: StopField } }
  strategy: LiveStrategySettings; timeframe: ChartTimeframe
}) {
  const original = edit?.original
  const quote = !synthetic && snapshot?.symbol === symbol ? snapshot.quote : null
  const [mode, setMode] = useState<OrderMode>(original ? (original.side === 'buy' ? 'buy-limit' : 'sell-limit') : 'market')
  const [entry, setEntry] = useState(original ? String(original.entry) : '')
  const [limitLevels, setLimitLevels] = useState({ sl: original?.sl ?? 0, tp: original?.tp ?? 0 })
  const [limitUnit, setLimitUnit] = useState<StopUnit>('price')
  const [limitInputs, setLimitInputs] = useState<Partial<Record<StopField, string>>>({})
  const [limitOverrides, setLimitOverrides] = useState<Partial<Record<StopField, true>>>({})
  const [preview, setPreview] = useState<TradePricePreview | null>(null)
  const [reveal, setReveal] = useState(0)
  const [seeded, setSeeded] = useState<{ field: StopField }>()
  const [marketStops, setMarketStops] = useState(emptyStops)
  const [volumeDraft, setVolume] = useState<string | null>(null)
  const [comment, setComment] = useState(original?.comment ?? '')
  const [review, setReview] = useState<TicketRequest | null>(null)
  const [previousOneClick, setPreviousOneClick] = useState(oneClick)
  if (previousOneClick !== oneClick) {
    setPreviousOneClick(oneClick)
    setReview(null)
  }

  const volumeText = original ? String(edit?.current?.volume ?? original.volume) : volumeDraft ?? (quote ? String(quote.volume_min) : '')
  const volume = Number(volumeText)
  const volumeSteps = quote ? (volume - quote.volume_min) / quote.volume_step : NaN
  const validVolume = !!original || (!!quote && volume >= quote.volume_min && volume <= quote.volume_max
    && Math.abs(volumeSteps - Math.round(volumeSteps)) < 0.000001)
  const limitSide: EntryOrder['side'] | null = mode === 'market' ? null : mode === 'buy-limit' ? 'buy' : 'sell'
  const entryPrice = Number(entry)
  const priceStep = quote?.price_step ?? 0
  const digits = quote?.digits ?? original?.digits ?? 5
  const stopDistance = quote?.stop_distance ?? 0
  const current = edit?.current
  const editChanged = original && current && (current.entry !== original.entry || current.sl !== original.sl || current.tp !== original.tp)
  const editUnavailable = !!edit && (!current || !!editChanged)
  const ready = !blocked && !editUnavailable && !!snapshot?.can_trade && !!quote?.fresh
  const disabled = !quote || blocked || !!review || editUnavailable
  const nettingPosition = snapshot?.netting && snapshot.positions.find(position => position.symbol === symbol)
  const useStrategy = !original && !(snapshot?.netting && (nettingPosition || limitSide))
  const unitsPerUsd = accountUnitsPerUsd(snapshot?.currency)
  const missingStrategyUsd = useStrategy && paperExperimentTwoUsesCash(strategy) && (!unitsPerUsd || !cashStopsAvailable(quote))
  const chartEntry = limitSide && quote && Number.isFinite(entryPrice) && entryPrice > 0 ? entryPrice : null
  const currency = snapshot?.currency, tick_profit = quote?.tick_profit, tick_loss = quote?.tick_loss
  const cash = useMemo(() => tradeCash(currency, chartEntry ?? 0, volume, { digits, price_step: priceStep, tick_profit, tick_loss }),
    [currency, chartEntry, volume, digits, priceStep, tick_profit, tick_loss])

  const basisAt = (price: number, side: EntryOrder['side']): StopBasis | undefined =>
    quote && price > 0 ? { entry: price, volume, symbol, side, format: quote } : undefined
  function strategyLevel(field: StopField, basis: StopBasis | undefined) {
    const { amount, unit } = field === 'sl' ? strategy.stop : strategy.target
    const value = unit === 'usd' ? amount * (unitsPerUsd ?? NaN) : amount
    return useStrategy && amount > 0 ? stopPrice({ ...emptyStops, [field]: String(value), unit: unit === 'usd' ? 'cash' : unit }, field, basis) : 0
  }
  const limitBasis = limitSide && chartEntry ? basisAt(chartEntry, limitSide) : undefined
  const limitStop = (field: StopField) => original || limitOverrides[field] ? limitLevels[field] : strategyLevel(field, limitBasis)
  const slPrice = limitStop('sl'), tpPrice = limitStop('tp')
  const displayedEntry = preview?.field === 'entryPrice' ? String(preview.price) : entry
  const displayBasis = limitSide ? basisAt(Number(displayedEntry), limitSide) : undefined
  const displayStops = { unit: limitUnit, sl: '', tp: '' }
  for (const field of stopFields) {
    const draggingStop = preview?.field === (field === 'sl' ? 'slPrice' : 'tpPrice')
    const value = draggingStop ? preview.price : field === 'sl' ? slPrice : tpPrice
    displayStops[field] = !preview && limitInputs[field] !== undefined ? limitInputs[field]
      : displayBasis ? stopInput(value, limitUnit, field, { ...displayBasis, allowSigned: true })
        : limitUnit === 'price' && value ? String(value) : ''
  }

  const moveLevel = useCallback((field: TradePriceField, price: number) => {
    if (field === 'entryPrice') {
      setEntry(String(price))
      setLimitInputs({})
    } else {
      const key = field === 'slPrice' ? 'sl' : 'tp'
      setLimitLevels(levels => ({ ...levels, [key]: price }))
      setLimitOverrides(values => ({ ...values, [key]: true }))
      setLimitInputs(inputs => ({ ...inputs, [key]: undefined }))
    }
  }, [])
  const draggable = !disabled && !!snapshot?.can_trade
  const chartTicket = original?.ticket
  useLayoutEffect(() => () => onChartDraft?.(null), [onChartDraft])
  useLayoutEffect(() => {
    onChartDraft?.(chartEntry && limitSide && !editUnavailable ? { symbol, side: limitSide, ticket: chartTicket,
      entryPrice: chartEntry, slPrice, tpPrice, precision: digits, priceStep, cash, draggable, reveal,
      onPriceChange: moveLevel, onPreview: setPreview } : null)
  }, [onChartDraft, chartEntry, slPrice, tpPrice, moveLevel, digits, draggable, reveal, limitSide, priceStep, symbol, chartTicket, editUnavailable, cash])

  function chooseMode(next: OrderMode) {
    setMode(next)
    setLimitInputs({})
    if (next === 'market' || !quote || !priceStep) return
    if (mode !== next) {
      setLimitLevels({ sl: 0, tp: 0 })
      setLimitOverrides({})
    }
    const distance = Math.max(1 / getPipMultiplier(symbol, digits), stopDistance + priceStep)
    const seeded = next === 'buy-limit' ? quote.ask - distance : quote.bid + distance
    setEntry(seeded > 0 ? String(snapTradePrice(seeded, priceStep, digits)) : '')
  }

  function updateStop(field: StopField, value: string) {
    if (!limitSide) {
      setMarketStops(draft => ({ ...draft, [field]: value }))
      return
    }
    const price = stopPrice({ ...emptyStops, unit: limitUnit, [field]: value }, field, limitBasis)
    setLimitInputs(inputs => ({ ...inputs, [field]: value }))
    setLimitOverrides(values => ({ ...values, [field]: true }))
    if (Number.isFinite(price)) setLimitLevels(levels => ({ ...levels, [field]: price }))
  }

  const addStop = useCallback((field: StopField) => {
    if (!limitSide || !chartEntry) return
    const price = seedTradeStop(field, limitSide, chartEntry, symbol, priceStep, digits, stopDistance)
    if (price > 0) moveLevel(field === 'sl' ? 'slPrice' : 'tpPrice', price)
  }, [limitSide, chartEntry, symbol, priceStep, digits, stopDistance, moveLevel])
  const seed = edit?.seed
  if (seed && seeded !== seed && ready && chartEntry) {
    setSeeded(seed)
    if (seed.field === 'sl' ? !slPrice : !tpPrice) addStop(seed.field)
  }

  function makeLevels(side: EntryOrder['side']) {
    if (limitSide) return { sl: slPrice, tp: tpPrice }
    const basis = basisAt(side === 'buy' ? quote?.ask ?? 0 : quote?.bid ?? 0, side)
    return { sl: marketStops.sl ? stopPrice(marketStops, 'sl', basis) : strategyLevel('sl', basis),
      tp: marketStops.tp ? stopPrice(marketStops, 'tp', basis) : strategyLevel('tp', basis) }
  }

  function stopSideValid(side: EntryOrder['side'], sl: number, tp: number) {
    if (!Number.isFinite(sl) || !Number.isFinite(tp)) return false
    const reference = limitSide ? entryPrice : side === 'buy' ? quote?.bid : quote?.ask
    if (!reference) return false
    const sign = side === 'buy' ? 1 : -1
    const validGap = (gap: number) => gap > 0 && gap + 10 ** -digits / 1000 >= stopDistance
    const invalidInput = !!limitSide && stopFields.some(field => !Number.isFinite(stopPrice({ ...emptyStops, unit: limitUnit,
      [field]: limitInputs[field] ?? '' }, field, limitBasis)))
    return !invalidInput && (!sl || (isTradePriceAligned(sl, priceStep) && validGap((reference - sl) * sign)))
      && (!tp || (isTradePriceAligned(tp, priceStep) && validGap((tp - reference) * sign)))
  }

  const limitGap = limitSide === 'buy' ? (quote?.ask ?? 0) - entryPrice : entryPrice - (quote?.bid ?? 0)
  const validLimit = !limitSide || (!!limitBasis && (!!original || !!quote?.limit_time) && isTradePriceAligned(entryPrice, priceStep)
    && limitGap > 0 && limitGap + 10 ** -digits / 1000 >= stopDistance)
  const changed = !original || original.entry !== entryPrice || original.sl !== slPrice || original.tp !== tpPrice
  const submittable = (side: EntryOrder['side']) => {
    const { sl, tp } = makeLevels(side)
    return ready && !missingStrategyUsd && !preview && validVolume && validLimit && changed && (!!original || quote?.[side]) && stopSideValid(side, sl, tp)
  }

  function prepare(side: EntryOrder['side']) {
    if (!snapshot || !submittable(side)) return
    const { sl, tp } = makeLevels(side)
    const request = { request_id: crypto.randomUUID(), login: snapshot.login, server: snapshot.server, symbol, side, sl, tp }
    if (original) {
      setReview({ ...request, order_ticket: original.ticket, limit_price: entryPrice,
        previous_price: original.entry, previous_sl: original.sl, previous_tp: original.tp })
      return
    }
    const order: EntryOrder = { ...request, volume, comment, ...(limitSide ? { limit_price: entryPrice } : {}),
      ...(useStrategy ? { strategy: { settings: strategy, chartTimeframe: timeframe, slPaused: limitSide ? !!limitOverrides.sl : !!marketStops.sl } } : {}) }
    if (oneClick) submit(order)
    else setReview(order)
  }

  const quoteLabel = (side: EntryOrder['side']) => quote?.fresh ? (side === 'buy' ? quote.ask : quote.bid).toFixed(digits) : '—'
  const stops = limitSide ? displayStops : marketStops
  return <div className="mt5-ticket">
    <div className="mt5-ticket-primary">
      <strong className="mt5-ticket-symbol" title={symbol}>{symbol || 'Select a symbol'}</strong>
      <label htmlFor="mt5-volume">Lots <input id="mt5-volume" type="number" value={volumeText}
        min={quote?.volume_min} max={quote?.volume_max} step={quote?.volume_step ?? 'any'}
        aria-invalid={!!quote && !validVolume} disabled={disabled || !!original}
        onChange={event => { setVolume(event.target.value); setLimitInputs({}) }} /></label>
      {original ? <span>{limitLabel[original.side]} #{original.ticket}</span> : <label htmlFor="mt5-order-mode">Order
        <select id="mt5-order-mode" value={mode} disabled={disabled} onChange={event => chooseMode(event.target.value as OrderMode)}>
          <option value="market">Market</option>
          <option value="buy-limit" disabled={!quote?.limit_time || !quote.buy}>Buy Limit</option>
          <option value="sell-limit" disabled={!quote?.limit_time || !quote.sell}>Sell Limit</option>
        </select></label>}
      {limitSide ? <>
        <label htmlFor="mt5-limit-entry">Entry <input id="mt5-limit-entry" type="number" min="0" step={priceStep || 'any'}
          value={displayedEntry} disabled={disabled} aria-invalid={!!entry && !validLimit}
          onChange={event => { setEntry(event.target.value); setLimitInputs({}) }} /></label>
        <button type="button" className={limitSide === 'buy' ? 'mt5-buy' : 'mt5-sell'}
          disabled={!submittable(limitSide) || !!review} onClick={() => prepare(limitSide)}>
          {original ? 'Review changes' : 'Place ' + limitLabel[limitSide]}</button>
        {chartEntry && !editUnavailable && <button type="button" onClick={() => setReveal(value => value + 1)}>Show levels</button>}
        {edit && <button type="button" onClick={edit.close}>Cancel edit</button>}
      </> : <>
        <button type="button" className="mt5-buy" disabled={!submittable('buy') || !!review}
          onClick={() => prepare('buy')}>LONG · ASK {quoteLabel('buy')}</button>
        <button type="button" className="mt5-sell" disabled={!submittable('sell') || !!review}
          onClick={() => prepare('sell')}>SHORT · BID {quoteLabel('sell')}</button>
      </>}
      {accountControls}
    </div>
    <div className="mt5-ticket-secondary">
      <StopFields id="mt5-ticket" draft={stops} currency={snapshot?.currency} cashAvailable={cashStopsAvailable(quote)}
        step={priceStep} update={updateStop} changeUnit={unit => {
          if (limitSide) { setLimitUnit(unit); setLimitInputs({}) }
          else setMarketStops(draft => changeStopUnit(draft, unit))
        }} disabled={disabled} addOnChart={limitBasis ? addStop : undefined} />
      <label htmlFor="mt5-comment">Comment <input id="mt5-comment" value={comment} maxLength={31}
        disabled={disabled || !!original} onChange={event => setComment(event.target.value)} /></label>
    </div>
    <div className="mt5-ticket-status" role="status">
      {editChanged ? 'This order changed in MT5. Select its row again to review the latest levels.'
        : edit && snapshot && !current ? 'This limit order is unavailable or no longer working.'
        : synthetic ? 'Synthetic symbols are unavailable for trading.'
        : snapshot && !snapshot.can_trade ? (snapshot.trade_block ?? 'Check the Algo Trading switch in the MT5 toolbar.')
        : snapshot && !quote ? 'This symbol is unavailable for trading.'
        : quote && !quote.fresh ? 'Waiting for a fresh MT5 quote.'
        : quote && !validVolume ? `Volume ${quote.volume_min}–${quote.volume_max} lots, step ${quote.volume_step}.`
        : missingStrategyUsd ? 'Dollar settings need a USD or CNT account with live tick values.'
        : limitSide && !validLimit ? `Entry must match the tick size, be ${limitSide === 'buy' ? 'below Ask' : 'above Bid'}, and meet the broker’s minimum distance.`
        : limitSide && !stopSideValid(limitSide, slPrice, tpPrice) ? 'S/L and T/P must match the tick size and meet the minimum distance on the correct sides of the entry.'
        : !limitSide && (marketStops.sl || marketStops.tp || (useStrategy && (strategy.stop.amount || strategy.target.amount))) && !(['buy', 'sell'] as const).some(side => {
          const { sl, tp } = makeLevels(side)
          return stopSideValid(side, sl, tp)
        }) ? 'S/L and T/P must match the tick size and meet the minimum distance from Bid or Ask.'
        : nettingPosition ? 'This order can change the existing net position and its S/L or T/P.'
        : snapshot?.netting && limitSide && !original ? 'Strategy limit orders are available on hedging accounts.'
        : useStrategy && !limitSide && (strategy.stop.amount > 0 || strategy.target.amount > 0) ? 'Blank SL and TP fields use the strategy defaults. Enter 0 to override a level.'
        : stops.unit === 'cash' ? 'Cash estimates use MT5 tick values and exclude trading costs.' : null}
    </div>
    {review && <div className="mt5-trade-review" role="group"
      aria-label={original ? 'Confirm limit changes' : review.limit_price ? 'Confirm limit order' : 'Confirm market order'}>
      <span><strong>{review.limit_price ? limitLabel[review.side] : sideLabel[review.side]} {volume} lots · {review.symbol}</strong>
        {review.limit_price ? ` · ${review.limit_price.toFixed(digits)}` : ' · Market'}
        {original ? ` · #${original.ticket}` : review.limit_price && ` · ${quote?.limit_time === 'day' ? 'Day' : 'GTC'}`}
        {review.sl > 0 && ` · S/L ${review.sl}`}{review.tp > 0 && ` · T/P ${review.tp}`}
        {'comment' in review && review.comment && ` · “${review.comment}”`}
        {' · '}{review.server} #{review.login}
      </span>
      <button type="button" disabled={!submittable(review.side) || !stopSideValid(review.side, review.sl, review.tp)
        || snapshot?.login !== review.login || snapshot?.server !== review.server}
        onClick={() => { setReview(null); submit(review) }}>{original ? 'Save limit changes' : review.limit_price ? 'Send limit order' : 'Send market order'}</button>
      <button type="button" onClick={() => setReview(null)}>Cancel</button>
    </div>}
  </div>
}
