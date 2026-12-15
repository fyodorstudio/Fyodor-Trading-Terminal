import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import type { TradeChartDraft, TradePriceField, TradePricePreview } from '../../entry-trade/contracts/entry-trade-types'
import { StopFields } from '../../entry-trade/dock/StopFields'
import { emptyStops, snapTradePrice, stopInput, stopPrice, type StopBasis, type StopField, type StopUnit } from '../../entry-trade/dock/trade-stop-units'
import type { BacktestRun } from '../../backtest/backtest-run'
import type { ManualReplayTrade, PaperLevels } from './manual-replay-trades'

export type PaperOrderPrices = PaperLevels & { entryPrice?: number }
const fields = { sl: 'slPrice', tp: 'tpPrice' } as const

export function PaperOrderEditor({ symbol, side, ticket, initial, limit, unavailable = false, precision, priceStep, reference, oneClick,
  basePrice, lots, usd, onChartDraft, close, validate, submit }: {
  symbol: string; side: ManualReplayTrade['side']; ticket?: number; initial: PaperOrderPrices; limit: boolean
  unavailable?: boolean; precision: number; priceStep: number; reference?: number; oneClick: boolean
  basePrice?: number; lots: number; usd?: BacktestRun['usd']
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
  const entry = limit ? preview?.field === 'entryPrice' ? preview.price : prices.entryPrice : basePrice
  const basis: StopBasis | undefined = entry && entry > 0 ? { entry, volume: lots, symbol, side: side === 'long' ? 'buy' : 'sell',
    allowSigned: !limit, format: { digits: precision, price_step: priceStep, tick_profit: usd?.profit, tick_loss: usd?.loss } } : undefined
  const changedSl = prices.sl === initial.sl ? undefined : prices.sl ?? 0
  const changedTp = prices.tp === initial.tp ? undefined : prices.tp ?? 0
  const changes = limit ? prices : { sl: changedSl, tp: changedTp }
  const changed = !ticket || changedSl !== undefined || changedTp !== undefined || prices.entryPrice !== initial.entryPrice
  const valid = validate(changes)
  const draggable = !unavailable && !review
  const amountField = (field: StopField) => !limit && unit !== 'price' && field === 'sl' ? 'tp' : field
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
      entryPrice: limit && prices.entryPrice && prices.entryPrice > 0 ? prices.entryPrice : undefined,
      slPrice: prices.sl ?? 0, tpPrice: prices.tp ?? 0, priceStep, precision, draggable, reveal,
      onPriceChange: movePrice, onPreview: setPreview,
    })
  }, [onChartDraft, unavailable, symbol, side, ticket, limit, prices, priceStep, precision, draggable, reveal, movePrice])

  function display(field: StopField) {
    const value = preview?.field === fields[field] ? preview.price : prices[field]
    if (!preview && inputs[field] !== undefined) return inputs[field]
    if (value === 0 && limit) return '0'
    if (value === undefined || !Number.isFinite(value)) return ''
    return unit === 'price' ? String(value) : basis ? stopInput(value, unit, amountField(field), basis) : ''
  }
  const add = (field: 'sl' | 'tp') => {
    const anchor = limit ? prices.entryPrice : reference
    if (!anchor) return
    const upward = (side === 'long') === (field === 'tp')
    const candidate = snapTradePrice(anchor + (upward ? 10 : -10) * priceStep, priceStep, precision)
    if (candidate > 0) {
      movePrice(fields[field], candidate)
      setReveal(value => value + 1)
    }
  }

  return <div className="paper-order-editor" role="group" aria-label={limit ? 'Paper limit order' : 'Edit paper stops'}
    ref={panel} tabIndex={ticket === undefined ? undefined : -1}>
    {ticket !== undefined && <strong>{limit ? 'Edit limit order #' : 'Edit stops for trade #'}{ticket}</strong>}
    <div className="paper-editor-fields">
      {limit && <label>Limit entry <input type="number" min="0" step={priceStep} disabled={!draggable}
        value={entry ?? ''} onChange={event => {
          const next = event.target.value
          setPrices(current => ({ ...current, entryPrice: next ? Number(next) : undefined }))
          setInputs({})
        }} /></label>}
      <StopFields id="paper-editor" draft={{ unit, sl: display('sl'), tp: display('tp') }} currency="USD"
        step={priceStep} cashAvailable={!!usd} signedDistances={!limit} disabled={!draggable} addOnChart={add}
        changeUnit={next => {
          setUnit(next)
          setInputs({})
          setPrices(current => ({ ...current, sl: Number.isNaN(current.sl) ? initial.sl : current.sl,
            tp: Number.isNaN(current.tp) ? initial.tp : current.tp }))
        }} update={(field, value) => {
          setInputs(current => ({ ...current, [field]: value }))
          const priceField = amountField(field)
          const price = value === '' ? undefined : limit && Number(value) === 0 ? 0
            : stopPrice({ ...emptyStops, unit, [priceField]: value }, priceField, basis)
          setPrices(current => ({ ...current, [field]: price }))
        }} />
    </div>
    <div className="paper-editor-footer">
      <div className="paper-editor-tools">
        {!unavailable && <button type="button" onClick={() => setReveal(value => value + 1)}>Show levels</button>}
        <small role="status" data-invalid={!unavailable && !valid || undefined}>{unavailable ? 'Paper orders are unavailable here.'
          : !valid ? 'Check the price increments and the side of the entry or current price.'
            : review ? 'Review the simulated limit order before confirming.'
              : limit ? 'Blank levels use Strategy. Enter 0 to remove a level.' : 'Clear a field to remove the level.'}</small>
      </div>
      <div className="paper-editor-actions">
        {review ? <button type="button" onClick={() => setReview(false)}>Cancel review</button>
          : close && <button type="button" onClick={close}>Cancel edit</button>}
        <button className="paper-primary" type="button" disabled={unavailable || !changed || !valid || !!preview}
          onClick={() => {
            if (limit && !review && (ticket !== undefined || !oneClick)) setReview(true)
            else if (submit(changes)) setReview(false)
          }}>{review ? (ticket ? 'Save limit changes' : 'Confirm limit order') : limit ? (ticket ? 'Review changes' : 'Place limit') : 'Update stops'}</button>
      </div>
    </div>
  </div>
}
