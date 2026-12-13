import { useCallback, useLayoutEffect, useState, type ReactNode } from 'react'
import { getPipMultiplier, type TradeChartDraft, type TradePriceField, type TradePricePreview } from '../contracts/entry-trade-types'
import { StopFields } from './StopFields'
import { cashStopsAvailable, emptyStops, isTradePriceAligned, snapTradePrice, stopInput, stopPrice, type StopBasis, type StopField, type StopUnit } from './trade-stop-units'
import type { Position, PositionStops, TradeSnapshot } from './use-mt5-trading'

const chartFields = { sl: 'slPrice', tp: 'tpPrice' } as const

export function PositionStopEditor({ original, current, account, chartSymbol, blocked, close, submit, accountControls, onChartDraft }: {
  original: Position; current: Position | undefined; account: TradeSnapshot | null; chartSymbol: string; blocked: boolean
  close: () => void; submit: (request: PositionStops) => void; accountControls: ReactNode
  onChartDraft?: (draft: TradeChartDraft | null) => void
}) {
  const [unit, setUnit] = useState<StopUnit>('price')
  const [{ sl, tp }, setLevels] = useState({ sl: original.sl, tp: original.tp })
  const [inputs, setInputs] = useState<Partial<Record<StopField, string>>>({})
  const [preview, setPreview] = useState<TradePricePreview | null>(null)
  const [reveal, setReveal] = useState(1)
  const { symbol, side, entry, ticket } = original
  const format = current ?? original
  const quote = account?.symbol === symbol ? account.quote : null
  const priceStep = format.price_step ?? 0
  const digits = format.digits
  const basis: StopBasis = { entry, volume: format.volume, symbol, side, format, allowSigned: true }
  const changed = current && (current.sl !== original.sl || current.tp !== original.tp || current.entry !== entry || current.side !== side)
  const disabled = blocked || !account?.can_trade || !current || !!changed
  const showLevels = symbol === chartSymbol && !!current && !changed
  const canDrag = showLevels && priceStep > 0 && !disabled
  const parseStop = (field: StopField, value: string) => stopPrice({ ...emptyStops, unit, [field]: value }, field, basis)
  const reference = side === 'buy' ? quote?.bid : quote?.ask
  const distance = quote?.stop_distance ?? 0
  const stopValid = (field: StopField, price: number) => {
    if (!Number.isFinite(parseStop(field, inputs[field] ?? ''))) return false
    if (!price || price === original[field]) return true
    const direction = (side === 'buy') === (field === 'tp') ? 1 : -1
    const gap = (price - (reference ?? 0)) * direction
    return isTradePriceAligned(price, priceStep) && gap > 0 && gap + 10 ** -digits / 1000 >= distance
  }
  const valid = stopValid('sl', sl) && stopValid('tp', tp)

  const moveLevel = useCallback((field: TradePriceField, price: number) => {
    if (field === 'entryPrice') return
    const key = field === 'slPrice' ? 'sl' : 'tp'
    setLevels(levels => ({ ...levels, [key]: price }))
    setInputs(values => ({ ...values, [key]: undefined }))
  }, [])

  useLayoutEffect(() => () => onChartDraft?.(null), [onChartDraft])
  useLayoutEffect(() => {
    onChartDraft?.(showLevels ? { symbol, side, ticket, slPrice: sl, tpPrice: tp, priceStep, precision: digits,
      draggable: canDrag, reveal, onPriceChange: moveLevel, onPreview: setPreview } : null)
  }, [onChartDraft, showLevels, symbol, side, ticket, sl, tp, priceStep, digits, canDrag, reveal, moveLevel])

  function addStop(field: StopField) {
    if (!current || !priceStep || current.current <= 0) return
    const offset = Math.max(distance + priceStep, priceStep * 10, 1 / getPipMultiplier(symbol, digits))
    const raise = (side === 'buy') === (field === 'tp')
    const price = snapTradePrice((reference || current.current) + (raise ? offset : -offset), priceStep, digits)
    if (price > 0) {
      moveLevel(chartFields[field], price)
      setReveal(value => value + 1)
    }
  }

  const display = (field: StopField, price: number) => preview?.field === chartFields[field]
    ? stopInput(preview.price, unit, field, basis) : inputs[field] ?? stopInput(price, unit, field, basis)

  return <div className="mt5-trade-review" role="group" aria-label="Edit position stops">
    <strong>{symbol} #{ticket}</strong>
    <StopFields id="mt5-position" draft={{ unit, sl: display('sl', sl), tp: display('tp', tp) }} currency={account?.currency}
      cashAvailable={cashStopsAvailable(format)} step={priceStep} signedDistances disabled={disabled}
      addOnChart={canDrag && current.current > 0 ? addStop : undefined} update={(field, value) => {
        setInputs(values => ({ ...values, [field]: value }))
        const price = parseStop(field, value)
        if (Number.isFinite(price)) setLevels(levels => ({ ...levels, [field]: price }))
      }} changeUnit={next => { setUnit(next); setInputs({}) }} />
    {showLevels && (sl > 0 || tp > 0) && <button type="button" onClick={() => setReveal(value => value + 1)}>Show levels</button>}
    <button type="button" disabled={disabled || !quote?.fresh || !!preview || !valid || (sl === original.sl && tp === original.tp)}
      onClick={() => {
        if (!account) return
        submit({ request_id: crypto.randomUUID(), login: account.login, server: account.server, symbol,
          ticket, identifier: original.identifier, sl, tp, previous_sl: original.sl, previous_tp: original.tp })
      }}>Update stops</button>
    <button type="button" onClick={close}>Cancel</button>
    {!current ? <span role="status">{account ? 'Position unavailable.' : 'Waiting for MT5 position data.'}</span> : changed ? <span role="status">Position changed in MT5. Reopen to review.</span>
      : !account?.can_trade ? <span role="status">{account?.trade_block ?? 'Check the Algo Trading switch in the MT5 toolbar.'}</span>
      : !quote?.fresh ? <span role="status">Waiting for a fresh MT5 quote.</span>
      : !valid ? <span role="status">Changed stops must match the price tick size and meet the minimum distance from {side === 'buy' ? 'Bid' : 'Ask'}.</span>
      : <span>{canDrag ? 'Drag levels on the chart or clear a field to remove its level.' : 'Clear a field to remove its level.'}</span>}
    {accountControls}
  </div>
}
