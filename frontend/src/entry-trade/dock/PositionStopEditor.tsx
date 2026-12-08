import { useCallback, useLayoutEffect, useState, type ReactNode } from 'react'
import { getPipMultiplier, type TradeChartDraft, type TradePriceField, type TradePricePreview } from '../contracts/entry-trade-types'
import { StopFields } from './StopFields'
import { cashStopsAvailable, emptyStops, snapTradePrice, stopInput, stopPrice, type StopBasis, type StopField, type StopUnit } from './trade-stop-units'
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
  const { symbol, side, entry, ticket } = original
  const format = current ?? original
  const priceStep = format.price_step ?? 0
  const digits = format.digits
  const basis: StopBasis = { entry, volume: format.volume, symbol, side, format, allowSigned: true }
  const changed = current && (current.sl !== original.sl || current.tp !== original.tp || current.entry !== entry || current.side !== side)
  const disabled = blocked || !account?.can_trade || !current || !!changed
  const showLevels = symbol === chartSymbol && !!current && !changed && priceStep > 0
  const parseStop = (field: StopField, value: string) => stopPrice({ ...emptyStops, unit, [field]: value }, field, basis)
  const valid = Number.isFinite(parseStop('sl', inputs.sl ?? '')) && Number.isFinite(parseStop('tp', inputs.tp ?? ''))

  const moveLevel = useCallback((field: TradePriceField, price: number) => {
    if (field === 'entryPrice') return
    const key = field === 'slPrice' ? 'sl' : 'tp'
    setLevels(levels => ({ ...levels, [key]: price }))
    setInputs(values => ({ ...values, [key]: undefined }))
  }, [])

  useLayoutEffect(() => () => onChartDraft?.(null), [onChartDraft])
  useLayoutEffect(() => {
    onChartDraft?.(showLevels ? { symbol, side, ticket, slPrice: sl, tpPrice: tp, priceStep, precision: digits,
      draggable: !disabled, onPriceChange: moveLevel, onPreview: setPreview } : null)
  }, [onChartDraft, showLevels, symbol, side, ticket, sl, tp, priceStep, digits, disabled, moveLevel])

  function addStop(field: StopField) {
    if (!current || !priceStep || current.current <= 0) return
    const stopDistance = account?.symbol === symbol ? account.quote?.stop_distance ?? 0 : 0
    const distance = Math.max(stopDistance + priceStep, priceStep * 10, 1 / getPipMultiplier(symbol, digits))
    const raise = (side === 'buy') === (field === 'tp')
    const price = snapTradePrice(current.current + (raise ? distance : -distance), priceStep, digits)
    if (price > 0) moveLevel(chartFields[field], price)
  }

  const display = (field: StopField, price: number) => preview?.field === chartFields[field]
    ? stopInput(preview.price, unit, field, basis) : inputs[field] ?? stopInput(price, unit, field, basis)

  return <div className="mt5-trade-review" role="group" aria-label="Edit position stops">
    <strong>{symbol} #{ticket}</strong>
    <StopFields id="mt5-position" draft={{ unit, sl: display('sl', sl), tp: display('tp', tp) }} currency={account?.currency}
      cashAvailable={cashStopsAvailable(format)} step={priceStep} signedDistances disabled={disabled}
      addOnChart={showLevels && current.current > 0 ? addStop : undefined} update={(field, value) => {
        setInputs(values => ({ ...values, [field]: value }))
        const price = parseStop(field, value)
        if (Number.isFinite(price)) setLevels(levels => ({ ...levels, [field]: price }))
      }} changeUnit={next => { setUnit(next); setInputs({}) }} />
    <button type="button" disabled={disabled || !!preview || !valid || (sl === original.sl && tp === original.tp)}
      onClick={() => {
        if (!account) return
        submit({ request_id: crypto.randomUUID(), login: account.login, server: account.server, symbol,
          ticket, identifier: original.identifier, sl, tp, previous_sl: original.sl, previous_tp: original.tp })
      }}>Update stops</button>
    <button type="button" onClick={close}>Cancel</button>
    {!current ? <span role="status">Position unavailable.</span> : changed ? <span role="status">Position changed in MT5. Reopen to review.</span>
      : !account?.can_trade ? <span role="status">{account?.trade_block ?? 'Check the Algo Trading switch in the MT5 toolbar.'}</span>
      : <span>{showLevels ? 'Drag levels on the chart or clear a field to remove its level.' : 'Clear a field to remove its level.'}</span>}
    {accountControls}
  </div>
}
