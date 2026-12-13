import { getPipMultiplier } from '../contracts/entry-trade-types'
import type { PriceFormat } from './use-mt5-trading'

export type StopUnit = 'price' | 'pips' | 'cash'
export type StopField = 'sl' | 'tp'
export type StopsDraft = Record<StopField, string> & { unit: StopUnit }
export type StopBasis = { entry: number; volume: number; symbol: string; side: 'buy' | 'sell'; format: PriceFormat; allowSigned?: boolean }

export const emptyStops: StopsDraft = { unit: 'price', sl: '', tp: '' }

export function snapTradePrice(price: number, step: number, digits: number) {
  return Number((Math.round(price / step) * step).toFixed(digits))
}

export function isTradePriceAligned(price: number, step: number) {
  const ticks = price / step
  return step > 0 && Number.isFinite(ticks) && Math.abs(ticks - Math.round(ticks)) <= 0.000001
}

function distancePerUnit(unit: StopUnit, basis: StopBasis, field: StopField, sign: number) {
  if (unit === 'pips') return 1 / getPipMultiplier(basis.symbol, basis.format.digits)
  const tickValue = (field === 'sl') === (sign >= 0) ? basis.format.tick_loss : basis.format.tick_profit
  return tickValue && basis.volume > 0 && basis.format.price_step ? basis.format.price_step / (tickValue * basis.volume) : NaN
}

const direction = (basis: StopBasis, field: StopField) => (basis.side === 'buy' ? 1 : -1) * (field === 'tp' ? 1 : -1)

export function stopPrice(draft: StopsDraft, field: StopField, basis?: StopBasis) {
  const amount = Number(draft[field])
  if (!draft[field]) return 0
  if (!Number.isFinite(amount) || (amount < 0 && (draft.unit === 'price' || !basis?.allowSigned))) return NaN
  if (draft.unit === 'price') return amount
  if (!basis || !basis.format.price_step) return NaN
  if (amount === 0) return basis.allowSigned ? basis.entry : 0
  const raw = basis.entry + direction(basis, field) * amount * distancePerUnit(draft.unit, basis, field, amount)
  const result = snapTradePrice(raw, basis.format.price_step, basis.format.digits)
  return result > 0 && result !== basis.entry ? result : NaN
}

export function stopInput(price: number, unit: StopUnit, field: StopField, basis: StopBasis) {
  if (!price || !Number.isFinite(price)) return ''
  if (unit === 'price') return String(price)
  const distance = (price - basis.entry) * direction(basis, field)
  const amount = distance / distancePerUnit(unit, basis, field, distance)
  return Number.isFinite(amount) && (amount > 0 || basis.allowSigned) ? String(Number(amount.toPrecision(12))) : ''
}

export function changeStopUnit(draft: StopsDraft, unit: StopUnit, basis?: StopBasis): StopsDraft {
  if (!basis) return { ...emptyStops, unit }
  return { unit, sl: stopInput(stopPrice(draft, 'sl', basis), unit, 'sl', basis),
    tp: stopInput(stopPrice(draft, 'tp', basis), unit, 'tp', basis) }
}

export function cashStopsAvailable(format?: PriceFormat | null) {
  return !!format?.price_step && !!format.tick_profit && format.tick_profit > 0 && !!format.tick_loss && format.tick_loss > 0
}
