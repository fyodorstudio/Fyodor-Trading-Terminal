import { getPipMultiplier, type TradeCash } from '../contracts/entry-trade-types'
import type { PriceFormat } from './use-mt5-trading'
import type { StrategyUnit } from '../../market-data/candlestick-chart/paper-strategy'

export type StopUnit = 'price' | 'pips' | 'cash'
export type StopField = 'sl' | 'tp'
export type StopsDraft = Record<StopField, string> & { unit: StopUnit }
export type StopBasis = { entry: number; volume: number; symbol: string; side: 'buy' | 'sell'; format: PriceFormat; allowSigned?: boolean }

export const emptyStops: StopsDraft = { unit: 'price', sl: '', tp: '' }
export const liveStopLabels = { sl: 'Maximum Loss (SL)', tp: 'Maximum Profit (TP)' } as const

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

export function cashStopsAvailable(format?: PriceFormat | null) {
  return !!format?.price_step && !!format.tick_profit && format.tick_profit > 0 && !!format.tick_loss && format.tick_loss > 0
}

export function accountUnitsPerUsd(currency?: string) {
  const code = currency?.toUpperCase()
  return code === 'USD' ? 1 : code === 'CNT' ? 100 : undefined
}

export function strategyCashScale(unit: StrategyUnit, unitsPerUsd?: number) {
  return (unitsPerUsd ?? NaN) / (unit === 'cnt' ? 100 : 1)
}

export function strategyLevelAmount(price: number, unit: StrategyUnit, basis: StopBasis, unitsPerUsd?: number) {
  if (!price) return ''
  const signed = { ...basis, allowSigned: true }
  const amount = stopInput(price, unit === 'pips' ? unit : 'cash', 'tp', signed)
  return amount && unit !== 'pips' ? String(Number((Number(amount) / strategyCashScale(unit, unitsPerUsd)).toPrecision(10))) : amount
}

export function strategyLevelFromAmount(amount: number, unit: StrategyUnit, basis: StopBasis, unitsPerUsd?: number, snap = true) {
  const distanceUnit = unit === 'pips' ? unit : 'cash'
  const scaled = unit === 'pips' ? amount : amount * strategyCashScale(unit, unitsPerUsd)
  if (!basis.format.price_step || !Number.isFinite(scaled)) return NaN
  const raw = basis.entry + direction(basis, 'tp') * scaled * distancePerUnit(distanceUnit, basis, 'tp', scaled)
  const price = snap ? snapTradePrice(raw, basis.format.price_step, basis.format.digits) : raw
  return price > 0 && Number.isFinite(price) ? price : NaN
}

export function convertStrategyAmount(amount: number, from: StrategyUnit, to: StrategyUnit, basis: StopBasis, unitsPerUsd?: number) {
  if (amount === 0 || from === to) return amount
  const distance = (unit: StrategyUnit) => unit === 'pips' ? distancePerUnit(unit, basis, 'tp', amount)
    : distancePerUnit('cash', basis, 'tp', amount) * strategyCashScale(unit, unitsPerUsd)
  return Number((amount * distance(from) / distance(to)).toPrecision(12))
}

export function tradeCash(currency: string | undefined, entry: number, volume: number, format: PriceFormat): TradeCash | undefined {
  const { tick_profit: profit, tick_loss: loss } = format
  if (!currency || !profit || !loss || !cashStopsAvailable(format) || entry <= 0 || volume <= 0) return
  return { currency, entry, volume, profit, loss }
}

export function stopCashLabel(price: number, side: 'buy' | 'sell', step: number, cash?: TradeCash) {
  if (!cash || !Number.isFinite(price) || price <= 0 || step <= 0) return
  const move = (price - cash.entry) * (side === 'buy' ? 1 : -1)
  const amount = move / step * cash.volume * (move < 0 ? cash.loss : cash.profit)
  if (!Number.isFinite(amount)) return
  try {
    const format = (value: number, currency: string) => new Intl.NumberFormat('en', { style: 'currency', currency,
      signDisplay: 'exceptZero', minimumFractionDigits: 2, maximumFractionDigits: 2 })
      .format(Math.abs(value) < .005 ? 0 : value).replace('-', '−')
    const units = accountUnitsPerUsd(cash.currency)
    return units === 100 ? `${format(amount / units, 'USD')} (${format(amount, 'CNT')})` : format(amount, cash.currency)
  } catch { return undefined }
}

export function seedTradeStop(field: StopField, side: 'buy' | 'sell', reference: number, symbol: string,
  step: number, digits: number, distance: number) {
  if (!Number.isFinite(reference) || reference <= 0 || step <= 0) return 0
  const offset = Math.max(distance + step, step * 10, 1 / getPipMultiplier(symbol, digits))
  const direction = (side === 'buy') === (field === 'tp') ? 1 : -1
  return Math.max(0, snapTradePrice(reference + direction * offset, step, digits))
}
