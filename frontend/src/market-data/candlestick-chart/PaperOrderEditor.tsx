import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { TradeChartDraft, TradePriceField, TradePricePreview } from '../../entry-trade/contracts/entry-trade-types'
import { StopFields } from '../../entry-trade/dock/StopFields'
import { emptyStops, snapTradePrice, stopInput, stopPrice, type StopBasis, type StopField, type StopUnit } from '../../entry-trade/dock/trade-stop-units'
import type { BacktestRun } from '../../backtest/backtest-run'
import type { ManualReplayTrade, PaperLevels } from './manual-replay-trades'

export type PaperOrderPrices = PaperLevels & { entryPrice?: number }
const fields = { sl: 'slPrice', tp: 'tpPrice' } as const

export function PaperOrderEditor({ symbol, side, ticket, initial, unavailable = false, precision, priceStep, oneClick,
  lots, usd, onChartDraft, close, validate, submit }: {
  symbol: string; side: ManualReplayTrade['side']; ticket?: number; initial: PaperOrderPrices
  unavailable?: boolean; precision: number; priceStep: number; oneClick: boolean
  lots: number; usd?: BacktestRun['usd']
  onChartDraft: (draft: TradeChartDraft | null) => void; close?: () => void
  validate: (prices: PaperOrderPrices) => boolean; submit: (prices: PaperOrderPrices) => boolean
}) {
  const [prices, setPrices] = useState(initial)
  const [preview, setPreview] = useState<TradePricePreview | null>(null)
  const [reveal, setReveal] = useState(1)
  const [review, setReview] = useState(false)
  const [unit, setUnit] = useState<StopUnit>('price')
  const [inputs, setInputs] = useState<Partial<Record<StopField, string>>>({})
  const panel = useRef<HTMLDivElement>(null)
  const entry = preview?.field === 'entryPrice' ? preview.price : prices.entryPrice
  const basis: StopBasis | undefined = entry && entry > 0 ? { entry, volume: lots, symbol, side: side === 'long' ? 'buy' : 'sell',
    format: { digits: precision, price_step: priceStep, tick_profit: usd?.profit, tick_loss: usd?.loss } } : undefined
  const changed = ticket === undefined || prices.sl !== initial.sl || prices.tp !== initial.tp || prices.entryPrice !== initial.entryPrice
  const valid = validate(prices)
  const draggable = !unavailable && !review
  const movePrice = useCallback((field: TradePriceField, price: number) => {
    const key = field === 'entryPrice' ? 'entryPrice' : field === 'slPrice' ? 'sl' : 'tp'
    setPrices(current => ({ ...current, [key]: price }))
    setInputs(current => key === 'entryPrice' ? {} : { ...current, [key]: undefined })
  }, [])

  useLayoutEffect(() => {
    if (ticket !== undefined) panel.current?.focus()
  }, [ticket])
  useLayoutEffect(() => () => onChartDraft(null), [onChartDraft])
  useLayoutEffect(() => {
    onChartDraft(unavailable ? null : {
      symbol, side: side === 'long' ? 'buy' : 'sell', ticket: ticket === undefined ? undefined : String(ticket),
      entryPrice: prices.entryPrice && prices.entryPrice > 0 ? prices.entryPrice : undefined,
      slPrice: prices.sl ?? 0, tpPrice: prices.tp ?? 0, priceStep, precision, draggable, reveal,
      onPriceChange: movePrice, onPreview: setPreview,
    })
  }, [onChartDraft, unavailable, symbol, side, ticket, prices, priceStep, precision, draggable, reveal, movePrice])

  function display(field: StopField) {
    const value = preview?.field === fields[field] ? preview.price : prices[field]
    if (!preview && inputs[field] !== undefined) return inputs[field]
    if (value === 0) return '0'
    if (value === undefined || !Number.isFinite(value)) return ''
    return unit === 'price' ? String(value) : basis ? stopInput(value, unit, field, basis) : ''
  }
  const add = (field: 'sl' | 'tp') => {
    const anchor = prices.entryPrice
    if (!anchor) return
    const upward = (side === 'long') === (field === 'tp')
    const candidate = snapTradePrice(anchor + (upward ? 10 : -10) * priceStep, priceStep, precision)
    if (candidate > 0) {
      movePrice(fields[field], candidate)
      setReveal(value => value + 1)
    }
  }

  return <div className="paper-order-editor" role="group" aria-label="Paper limit order"
    ref={panel} tabIndex={ticket === undefined ? undefined : -1}>
    {ticket !== undefined && <strong>Edit limit order #{ticket}</strong>}
    <div className="paper-editor-fields">
      <label>Limit entry <input type="number" min="0" step={priceStep} disabled={!draggable}
        value={entry ?? ''} onChange={event => {
          const next = event.target.value
          setPrices(current => ({ ...current, entryPrice: next ? Number(next) : undefined }))
          setInputs({})
        }} /></label>
      <StopFields id="paper-editor" draft={{ unit, sl: display('sl'), tp: display('tp') }} currency="USD"
        step={priceStep} cashAvailable={!!usd} disabled={!draggable} addOnChart={add}
        changeUnit={next => {
          setUnit(next)
          setInputs({})
          setPrices(current => ({ ...current, sl: Number.isNaN(current.sl) ? initial.sl : current.sl,
            tp: Number.isNaN(current.tp) ? initial.tp : current.tp }))
        }} update={(field, value) => {
          setInputs(current => ({ ...current, [field]: value }))
          const price = value === '' ? undefined : Number(value) === 0 ? 0 : stopPrice({ ...emptyStops, unit, [field]: value }, field, basis)
          setPrices(current => ({ ...current, [field]: price }))
        }} />
    </div>
    <div className="paper-editor-footer">
      <div className="paper-editor-tools">
        {!unavailable && <button type="button" onClick={() => setReveal(value => value + 1)}>Show levels</button>}
        <small role="status" data-invalid={!unavailable && !valid || undefined}>{unavailable ? 'Paper orders are unavailable here.'
          : !valid ? 'Check the price increments and the side of the entry or current price.'
            : review ? 'Review the simulated limit order before confirming.'
              : 'Blank levels use Strategy. Enter 0 to remove a level.'}</small>
      </div>
      <div className="paper-editor-actions">
        {review ? <button type="button" onClick={() => setReview(false)}>Cancel review</button>
          : close && <button type="button" onClick={close}>Cancel edit</button>}
        <button className="paper-primary" type="button" disabled={unavailable || !changed || !valid || !!preview}
          onClick={() => {
            if (!review && (ticket !== undefined || !oneClick)) setReview(true)
            else if (submit(prices)) setReview(false)
          }}>{review ? (ticket ? 'Save limit changes' : 'Confirm limit order') : ticket ? 'Review changes' : 'Place limit'}</button>
      </div>
    </div>
  </div>
}
