import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { changeStrategyStopUnit, paperStrategyUsesCash, type PaperStrategy, type StrategyUnit } from '../../market-data/candlestick-chart/paper-strategy'
import { StrategyUnitSelect } from '../../market-data/candlestick-chart/PaperStrategyForm'
import { ReplayPopover } from '../../market-data/candlestick-chart/ReplayPopover'
import type { ChartTimeframe } from '../../market-data/contracts/ChartTimeframe'
import { getPipMultiplier, type TradeChartDraft, type TradePriceField, type TradePricePreview } from '../contracts/entry-trade-types'
import { accountUnitsPerUsd, cashStopsAvailable, convertStrategyAmount, emptyStops, isTradePriceAligned, liveStopLabels,
  seedTradeStop, snapTradePrice, stopPrice, strategyCashScale, strategyLevelAmount, strategyLevelFromAmount,
  tradeCash, type StopBasis, type StopField } from './trade-stop-units'
import type { EntryOrder, LimitRow, TradeSnapshot, WorkingLimitEdit } from './use-mt5-trading'

type TicketRequest = EntryOrder | WorkingLimitEdit
const limitLabel = { buy: 'Buy Limit', sell: 'Sell Limit' } as const
const sideLabel = { buy: 'LONG', sell: 'SHORT' } as const
const strategyField = { sl: 'stop', tp: 'target' } as const
const chartField = { sl: 'slPrice', tp: 'tpPrice' } as const

function protectionAmount(field: StopField, price: number, unit: StrategyUnit, basis: StopBasis, unitsPerUsd?: number) {
  if (price === 0) return 0
  const amount = strategyLevelAmount(price, unit, basis, unitsPerUsd)
  return amount === '' ? NaN : Number(amount) * (field === 'sl' ? -1 : 1)
}

function sideAtLimit(price: number, quote: TradeSnapshot['quote']): EntryOrder['side'] | null {
  if (!quote?.fresh || !Number.isFinite(price) || price <= 0) return null
  if (price < quote.bid) return 'buy'
  if (price > quote.ask) return 'sell'
  return null
}

export function OrderTicket({ symbol, snapshot, synthetic, oneClick, blocked, submit, onChartDraft, headerStrategy, accountControls, edit,
  strategy, timeframe }: {
  symbol: string; snapshot: TradeSnapshot | null; synthetic: boolean; oneClick: boolean; blocked: boolean
  submit: (order: TicketRequest) => void; onChartDraft?: (draft: TradeChartDraft | null) => void; headerStrategy: ReactNode; accountControls: ReactNode
  edit?: { original: LimitRow; current: LimitRow | undefined; close: () => void; seed?: { field: StopField } }
  strategy: PaperStrategy; timeframe: ChartTimeframe
}) {
  const original = edit?.original
  const quote = !synthetic && snapshot?.symbol === symbol ? snapshot.quote : null
  const [limitOpen, setLimitOpen] = useState(!!original)
  const [limitSide, setLimitSide] = useState<EntryOrder['side'] | null>(original?.side ?? null)
  const [entry, setEntry] = useState(original ? String(original.entry) : '')
  const [limitLevels, setLimitLevels] = useState({ sl: original?.sl ?? 0, tp: original?.tp ?? 0 })
  const [limitStrategy, setLimitStrategy] = useState<PaperStrategy | null>(original ? strategy : null)
  const [limitStrategyOpen, setLimitStrategyOpen] = useState(false)
  const [preview, setPreview] = useState<TradePricePreview | null>(null)
  const [reveal, setReveal] = useState(0)
  const [seeded, setSeeded] = useState<{ field: StopField }>()
  const [volumeDraft, setVolume] = useState<string | null>(null)
  const [review, setReview] = useState<TicketRequest | null>(null)
  const [previousOneClick, setPreviousOneClick] = useState(oneClick)
  if (previousOneClick !== oneClick) {
    setPreviousOneClick(oneClick)
    setReview(null)
  }
  if (limitStrategyOpen && !onChartDraft) setLimitStrategyOpen(false)

  const volumeText = original ? String(edit?.current?.volume ?? original.volume) : volumeDraft ?? (quote ? String(quote.volume_min) : '')
  const volume = Number(volumeText)
  const volumeSteps = quote ? (volume - quote.volume_min) / quote.volume_step : NaN
  const validVolume = !!original || (!!quote && volume >= quote.volume_min && volume <= quote.volume_max
    && Math.abs(volumeSteps - Math.round(volumeSteps)) < 0.000001)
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
  const useStrategy = !original && (!nettingPosition || limitOpen)
  const orderStrategy = limitStrategy ?? strategy
  const unitsPerUsd = accountUnitsPerUsd(snapshot?.currency)
  const cashAvailable = !!unitsPerUsd && cashStopsAvailable(quote)
  const missingStrategyUsd = useStrategy && paperStrategyUsesCash(orderStrategy) && !cashAvailable
  const chartEntry = limitOpen && quote && Number.isFinite(entryPrice) && entryPrice > 0 ? entryPrice : null
  const currency = snapshot?.currency, tick_profit = quote?.tick_profit, tick_loss = quote?.tick_loss
  const cash = useMemo(() => tradeCash(currency, chartEntry ?? 0, volume, { digits, price_step: priceStep, tick_profit, tick_loss }),
    [currency, chartEntry, volume, digits, priceStep, tick_profit, tick_loss])

  const basisAt = (price: number, side: EntryOrder['side']): StopBasis | undefined =>
    quote && price > 0 ? { entry: price, volume, symbol, side, format: quote } : undefined
  function strategyLevel(field: StopField, basis: StopBasis | undefined) {
    const { amount, unit } = orderStrategy[strategyField[field]]
    if (!useStrategy || !basis || amount === 0) return 0
    if (!Number.isFinite(amount) || amount < 0) return NaN
    const value = unit === 'pips' ? amount : amount * strategyCashScale(unit, unitsPerUsd)
    return stopPrice({ ...emptyStops, [field]: String(value), unit: unit === 'pips' ? unit : 'cash' }, field, basis)
  }
  const limitBasis = limitSide && chartEntry ? basisAt(chartEntry, limitSide) : undefined
  const limitStop = (field: StopField) => original ? limitLevels[field] : strategyLevel(field, limitBasis)
  const slPrice = limitStop('sl'), tpPrice = limitStop('tp')
  const displayedEntry = preview?.field === 'entryPrice' ? String(preview.price) : entry
  const displayedSide = !original && preview?.field === 'entryPrice' ? sideAtLimit(preview.price, quote) : limitSide
  const pricing = useRef({ quote, limitBasis, unitsPerUsd })
  useLayoutEffect(() => { pricing.current = { quote, limitBasis, unitsPerUsd } }, [quote, limitBasis, unitsPerUsd])
  const moveLevel = useCallback((field: TradePriceField, price: number) => {
    if (field === 'entryPrice') {
      setEntry(String(price))
      if (!original) setLimitSide(sideAtLimit(price, pricing.current.quote))
    } else {
      const key = field === 'slPrice' ? 'sl' : 'tp'
      if (original) {
        setLimitLevels(levels => ({ ...levels, [key]: price }))
        return
      }
      const { limitBasis, unitsPerUsd } = pricing.current
      if (!limitBasis) return
      setLimitStrategy(current => {
        if (!current) return current
        const setting = strategyField[key]
        const unit = current[setting].unit
        const amount = protectionAmount(key, price, unit, limitBasis, unitsPerUsd)
        if (price !== 0 && !(amount > 0)) return current
        return { ...current, [setting]: { unit, amount } }
      })
    }
  }, [original])
  const draggable = !disabled && !!snapshot?.can_trade
  const chartTicket = original?.ticket
  useLayoutEffect(() => () => onChartDraft?.(null), [onChartDraft])
  useLayoutEffect(() => {
    onChartDraft?.(chartEntry && !editUnavailable ? { symbol, side: limitSide ?? 'buy', ticket: chartTicket,
      entryLabel: limitSide ? undefined : 'LIMIT DRAFT',
      entryPrice: chartEntry, slPrice, tpPrice, stopLabels: liveStopLabels, precision: digits, priceStep, cash, draggable, reveal,
      onPriceChange: moveLevel, onPreview: setPreview } : null)
  }, [onChartDraft, chartEntry, slPrice, tpPrice, moveLevel, digits, draggable, reveal, limitSide, priceStep, symbol, chartTicket, editUnavailable, cash])

  function toggleLimit() {
    if (limitOpen) {
      setLimitOpen(false)
      setLimitSide(null)
      setEntry('')
      setLimitStrategy(null)
      setLimitStrategyOpen(false)
      return
    }
    if (!quote?.fresh || !priceStep || !quote.limit_time || !(quote.buy || quote.sell)) return
    const distance = Math.max(1 / getPipMultiplier(symbol, digits), stopDistance + priceStep)
    const seeded = quote.buy && quote.bid > distance ? quote.bid - distance : quote.ask + distance
    setLimitStrategy(strategy)
    setLimitOpen(true)
    moveLevel('entryPrice', snapTradePrice(seeded, priceStep, digits))
    setReveal(value => value + 1)
  }

  function changeLimitUnit(field: StopField, unit: StrategyUnit) {
    if (!limitBasis) return
    const key = strategyField[field]
    setLimitStrategy(current => {
      if (!current || unit === current[key].unit) return current
      if (original) return { ...current, [key]: { ...current[key], unit } }
      const price = field === 'sl' ? slPrice : tpPrice
      const amount = Number.isFinite(price) ? protectionAmount(field, price, unit, limitBasis, unitsPerUsd) : current[key].amount
      if (field === 'tp') return { ...current, target: { unit, amount } }
      const converted = changeStrategyStopUnit(current, unit, value => convertStrategyAmount(value, current.stop.unit, unit, limitBasis, unitsPerUsd))
      return { ...converted, stop: { unit, amount } }
    })
  }

  const seed = edit?.seed
  if (seed && seeded !== seed && ready && chartEntry && limitSide) {
    setSeeded(seed)
    if (seed.field === 'sl' ? !slPrice : !tpPrice) {
      const price = seedTradeStop(seed.field, limitSide, chartEntry, symbol, priceStep, digits, stopDistance)
      if (price > 0) setLimitLevels({ ...limitLevels, [seed.field]: price })
    }
  }

  function makeLevels(side: EntryOrder['side']) {
    if (limitOpen) return { sl: slPrice, tp: tpPrice }
    const basis = basisAt(side === 'buy' ? quote?.ask ?? 0 : quote?.bid ?? 0, side)
    return { sl: strategyLevel('sl', basis), tp: strategyLevel('tp', basis) }
  }

  function stopSideValid(side: EntryOrder['side'], sl: number, tp: number) {
    if (!Number.isFinite(sl) || !Number.isFinite(tp)) return false
    const reference = limitOpen ? entryPrice : side === 'buy' ? quote?.bid : quote?.ask
    if (!reference) return false
    const sign = side === 'buy' ? 1 : -1
    const validGap = (gap: number) => gap > 0 && gap + 10 ** -digits / 1000 >= stopDistance
    return (!sl || (isTradePriceAligned(sl, priceStep) && validGap((reference - sl) * sign)))
      && (!tp || (isTradePriceAligned(tp, priceStep) && validGap((tp - reference) * sign)))
  }

  const limitGap = limitSide === 'buy' ? (quote?.ask ?? 0) - entryPrice : entryPrice - (quote?.bid ?? 0)
  const validLimit = !limitOpen || (!!limitBasis && (!!original || (!!quote?.limit_time && sideAtLimit(entryPrice, quote) === limitSide)) && isTradePriceAligned(entryPrice, priceStep)
    && limitGap > 0 && limitGap + 10 ** -digits / 1000 >= stopDistance)
  const nettingNeedsLevels = !!snapshot?.netting && limitOpen && !(slPrice > 0 && tpPrice > 0)
  const changed = !original || original.entry !== entryPrice || original.sl !== slPrice || original.tp !== tpPrice
  const submittable = (side: EntryOrder['side']) => {
    const { sl, tp } = makeLevels(side)
    return ready && !missingStrategyUsd && !nettingNeedsLevels && !preview && validVolume && validLimit && changed && (!!original || quote?.[side]) && stopSideValid(side, sl, tp)
  }

  function prepare(side: EntryOrder['side']) {
    if (!snapshot || !submittable(side)) return
    const { sl, tp } = makeLevels(side)
    const request = { request_id: crypto.randomUUID(), login: snapshot.login, server: snapshot.server, symbol, side, sl, tp }
    if (original) {
      setLimitStrategyOpen(false)
      setReview({ ...request, order_ticket: original.ticket, limit_price: entryPrice,
        previous_price: original.entry, previous_sl: original.sl, previous_tp: original.tp })
      return
    }
    const order: EntryOrder = { ...request, volume, comment: '', ...(limitSide ? { limit_price: entryPrice } : {}),
      ...(useStrategy && !(snapshot.netting && limitOpen) ? { strategy: { settings: orderStrategy, chartTimeframe: timeframe, slPaused: false } } : {}) }
    if (oneClick && !limitOpen) submit(order)
    else {
      setLimitStrategyOpen(false)
      setReview(order)
    }
  }

  const quoteLabel = (side: EntryOrder['side']) => quote?.fresh ? (side === 'buy' ? quote.ask : quote.bid).toFixed(digits) : '—'
  return <div className="mt5-ticket">
    <div className="mt5-ticket-primary">
      <strong className="mt5-ticket-symbol" title={symbol}>{symbol || 'Select a symbol'}</strong>
      <label htmlFor="mt5-volume">Lots <input id="mt5-volume" type="number" value={volumeText}
        min={quote?.volume_min} max={quote?.volume_max} step={quote?.volume_step ?? 'any'}
        aria-invalid={!!quote && !validVolume} disabled={disabled || !!original}
        onChange={event => setVolume(event.target.value)} /></label>
      <button type="button" className="mt5-buy" disabled={limitOpen || !submittable('buy') || !!review}
        onClick={() => prepare('buy')}>LONG · ASK {quoteLabel('buy')}</button>
      <button type="button" className="mt5-sell" disabled={limitOpen || !submittable('sell') || !!review}
        onClick={() => prepare('sell')}>SHORT · BID {quoteLabel('sell')}</button>
      {original ? <span>{limitLabel[original.side]} #{original.ticket}</span> :
        <button type="button" aria-label="Limit order" title="Limit order" aria-pressed={limitOpen}
          disabled={!!review || blocked || (!limitOpen && (!ready || !quote?.limit_time || !(quote.buy || quote.sell)))}
          onClick={toggleLimit}><span aria-hidden="true">◷</span></button>}
      {limitOpen ? <ReplayPopover label={original ? `Strategy for limit order #${original.ticket}` : 'Strategy for limit draft'}
        buttonText="Strategy" width={470} movable keepOpen
        expanded={limitStrategyOpen} onOpenChange={open => setLimitStrategyOpen(open && !!onChartDraft)}>{close => <div className="replay-strategy">
          <strong>{original ? `${limitLabel[original.side]} #${original.ticket}` : limitSide ? `${limitLabel[limitSide]} draft` : 'Limit draft'}</strong>
          <fieldset className="replay-strategy-columns paper-strategy-form-fields" disabled={disabled || !limitBasis || !!preview}>
            {(['sl', 'tp'] as const).map(field => {
              const key = strategyField[field]
              const { unit } = orderStrategy[key]
              const price = field === 'sl' ? slPrice : tpPrice
              const amount = original && limitBasis ? protectionAmount(field, price, unit, limitBasis, unitsPerUsd) : orderStrategy[key].amount
              const shownAmount = limitBasis && preview?.field === chartField[field]
                ? protectionAmount(field, preview.price, unit, limitBasis, unitsPerUsd) : amount
              const sign = field === 'sl' ? -1 : 1
              const shown = shownAmount * sign
              const name = field === 'sl' ? 'SL' : 'TP'
              return <div className="replay-strategy-group" key={field}>
                <label>{liveStopLabels[field]}<input type="number" step="any" value={Number.isFinite(shown) ? shown : ''}
                  aria-invalid={!Number.isFinite(amount) || undefined} data-popover-focus={field === 'sl' || undefined}
                  disabled={unit !== 'pips' && !cashAvailable}
                  onChange={event => {
                    const value = event.currentTarget.valueAsNumber
                    if (original && limitBasis) {
                      moveLevel(chartField[field], value === 0 ? 0 : strategyLevelFromAmount(value, unit, limitBasis, unitsPerUsd))
                    } else {
                      setLimitStrategy(current => current && { ...current, [key]: { unit, amount: value * sign } })
                    }
                  }}
                  onBlur={() => {
                    if (!original && price > 0) moveLevel(chartField[field], price)
                  }} /></label>
                <StrategyUnitSelect label={field === 'tp' ? 'TP units' : original ? 'SL units' : 'SL and SL+ units'} unit={unit} cashAvailable={cashAvailable}
                  change={next => changeLimitUnit(field, next)} />
                <button type="button" disabled={price === 0 && unit !== 'pips' && !cashAvailable} onClick={() => {
                  const seeded = price === 0 && limitSide && chartEntry
                    ? seedTradeStop(field, limitSide, chartEntry, symbol, priceStep, digits, stopDistance) : 0
                  moveLevel(chartField[field], seeded)
                }}>{price === 0 ? `Add ${name}` : `Remove ${name}`}</button>
              </div>
            })}
          </fieldset>
          {!limitBasis && <small role="status">Move the entry outside the spread to set SL and TP.</small>}
          <footer><button type="button" onClick={close}>Done</button></footer>
        </div>}</ReplayPopover> : headerStrategy}
      {accountControls}
    </div>
    {limitOpen && <div className="mt5-ticket-limit">
        <label htmlFor="mt5-limit-entry">Entry <input id="mt5-limit-entry" type="number" min="0" step={priceStep || 'any'}
          value={displayedEntry} disabled={disabled} aria-invalid={!!entry && !validLimit}
          onChange={event => {
            setEntry(event.target.value)
            if (!original) setLimitSide(sideAtLimit(Number(event.target.value), quote))
          }} /></label>
        <button type="button" className={displayedSide ? displayedSide === 'buy' ? 'mt5-buy' : 'mt5-sell' : undefined}
          disabled={!limitSide || !submittable(limitSide) || !!review} onClick={() => { if (limitSide) prepare(limitSide) }}>
          {original ? 'Review changes' : displayedSide ? 'Review ' + limitLabel[displayedSide] : 'Review limit'}</button>
        {chartEntry && !editUnavailable && <button type="button" onClick={() => setReveal(value => value + 1)}>Fit draft levels</button>}
        {edit && <button type="button" onClick={edit.close}>Cancel edit</button>}
    </div>}
    <div className="mt5-ticket-status" role="status">
      {editChanged ? 'This order changed in MT5. Select its row again to review the latest levels.'
        : edit && snapshot && !current ? 'This limit order is unavailable or no longer working.'
        : synthetic ? 'Synthetic symbols are unavailable for trading.'
        : snapshot && !snapshot.can_trade ? (snapshot.trade_block ?? 'Check the Algo Trading switch in the MT5 toolbar.')
        : snapshot && !quote ? 'This symbol is unavailable for trading.'
        : quote && !quote.fresh ? 'Waiting for a fresh MT5 quote.'
        : quote && !validVolume ? `Volume ${quote.volume_min}–${quote.volume_max} lots, step ${quote.volume_step}.`
        : missingStrategyUsd ? 'Dollar settings need a USD or CNT account with live tick values.'
        : limitOpen && !validLimit ? 'Set the entry below Bid for a Buy Limit or above Ask for a Sell Limit, outside the broker’s minimum distance.'
        : nettingNeedsLevels ? `${original ? 'Set both SL and TP on the order' : 'Set both SL and TP in Strategy'}. A netting limit fill can replace the position’s levels.`
        : limitSide && !stopSideValid(limitSide, slPrice, tpPrice) ? 'S/L and T/P must match the tick size and meet the minimum distance on the correct sides of the entry.'
        : !limitOpen && useStrategy && (strategy.stop.amount || strategy.target.amount) && !(['buy', 'sell'] as const).some(side => {
          const { sl, tp } = makeLevels(side)
          return stopSideValid(side, sl, tp)
        }) ? 'S/L and T/P must match the tick size and meet the minimum distance from Bid or Ask.'
        : nettingPosition ? 'This order can change the existing net position and its S/L or T/P.'
        : snapshot?.netting && limitOpen && !original ? 'The limit uses fixed SL and TP. Automated exits require a hedging account.' : null}
    </div>
    {review && <div className="mt5-trade-review" role="group"
      aria-label={original ? 'Confirm limit changes' : review.limit_price ? 'Confirm limit order' : 'Confirm market order'}>
      <span><strong>{review.limit_price ? limitLabel[review.side] : sideLabel[review.side]} {volume} lots · {review.symbol}</strong>
        {review.limit_price ? ` · ${review.limit_price.toFixed(digits)}` : ' · Market'}
        {original ? ` · #${original.ticket}` : review.limit_price && ` · ${quote?.limit_time === 'day' ? 'Day' : 'GTC'}`}
        {review.sl > 0 && ` · S/L ${review.sl}`}{review.tp > 0 && ` · T/P ${review.tp}`}
        {' · '}{review.server} #{review.login}
      </span>
      <button type="button" disabled={!submittable(review.side) || !stopSideValid(review.side, review.sl, review.tp)
        || (limitOpen && (review.side !== limitSide || review.sl !== slPrice || review.tp !== tpPrice))
        || snapshot?.login !== review.login || snapshot?.server !== review.server}
        onClick={() => { setReview(null); if (limitOpen && !original) toggleLimit(); submit(review) }}>{original ? 'Save limit changes' : review.limit_price ? 'Send limit order' : 'Send market order'}</button>
      <button type="button" onClick={() => setReview(null)}>Cancel</button>
    </div>}
  </div>
}
