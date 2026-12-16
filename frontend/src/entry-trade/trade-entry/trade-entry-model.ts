import { defaultPaperStrategy, type StrategyUnit } from '../../market-data/candlestick-chart/paper-strategy'
import { accountUnitsPerUsd, isTradePriceAligned, strategyLevelFromAmount, type StopBasis, type StopField } from '../dock/trade-stop-units'
import type { EntryOrder, LimitRow, Position, TradeSnapshot } from '../dock/use-mt5-trading'

export type Side = EntryOrder['side']
export type Protection = Record<StopField, number>
export type ProtectionUnits = Record<StopField, StrategyUnit>
export type ProtectionDefaults = Record<StopField, { unit: StrategyUnit; amount: number }>
export type Quote = NonNullable<TradeSnapshot['quote']>
export type TradeRow = { kind: 'position'; trade: Position } | { kind: 'limit'; trade: LimitRow }

export const stopFields = ['sl', 'tp'] as const
export const limitNames = { buy: 'Buy Limit', sell: 'Sell Limit' } as const

function readSetting<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key)
    return value === null ? fallback : JSON.parse(value)
  } catch {
    return fallback
  }
}

export function writeSetting(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

export const accountKey = (account: TradeSnapshot) => JSON.stringify([account.server, account.login, account.currency])
export const defaultsKey = (account: TradeSnapshot) => 'fyodor.trade-entry.defaults:' + accountKey(account)
export const oneClickKey = (account: TradeSnapshot) => 'fyodor.trade-entry.one-click:' + accountKey(account)
export const readOneClick = (account: TradeSnapshot) => readSetting<boolean>(oneClickKey(account), false) === true
export const rowKey = ({ kind, trade }: TradeRow) => JSON.stringify([kind, trade.symbol, trade.ticket,
  kind === 'position' ? trade.identifier : trade.time])

export function nativeUnit(currency: string): StrategyUnit {
  const scale = accountUnitsPerUsd(currency)
  return scale === 100 ? 'cnt' : scale === 1 ? 'usd' : 'pips'
}

function validUnit(unit: unknown, currency: string) {
  return unit === 'pips' || ((unit === 'usd' || unit === 'cnt') && !!accountUnitsPerUsd(currency))
}

export function readDefaults(account: TradeSnapshot): ProtectionDefaults {
  const unit = nativeUnit(account.currency)
  const fallback = { sl: { unit, amount: 0 }, tp: { unit, amount: 0 } }
  const saved = readSetting<ProtectionDefaults | null>(defaultsKey(account), null)
  if (!saved || !stopFields.every(field => {
    const value = saved[field]
    return value && validUnit(value.unit, account.currency) && Number.isFinite(value.amount) && value.amount >= 0
  })) return fallback
  return saved
}

export const rowUnitsKey = (account: TradeSnapshot, row: TradeRow) => 'fyodor.trade-entry.units:' + accountKey(account) + rowKey(row)

export function readRowUnits(account: TradeSnapshot, row: TradeRow): ProtectionUnits {
  const native = nativeUnit(account.currency)
  const fallback = { sl: native, tp: native }
  const saved = readSetting<ProtectionUnits | null>(rowUnitsKey(account, row), null)
  return saved && stopFields.every(field => validUnit(saved[field], account.currency)) ? saved : fallback
}

export function sameRowTerms(a: TradeRow, b: TradeRow) {
  return a.trade.entry === b.trade.entry && a.trade.volume === b.trade.volume && a.trade.side === b.trade.side &&
    a.trade.sl === b.trade.sl && a.trade.tp === b.trade.tp &&
    (a.kind !== 'position' || b.kind !== 'position' || (a.trade.strategy_revision ?? 0) === (b.trade.strategy_revision ?? 0))
}

export const fixedStrategy = { ...defaultPaperStrategy, closeBeforeRollover: false }

export function defaultPrices(values: ProtectionDefaults, basis: StopBasis, unitsPerUsd?: number): Protection {
  const price = (field: StopField) => {
    const { unit, amount } = values[field]
    return amount === 0 ? 0 : strategyLevelFromAmount((field === 'sl' ? -1 : 1) * amount, unit, basis, unitsPerUsd)
  }
  return { sl: price('sl'), tp: price('tp') }
}

export function sideAtLimit(price: number, quote: Quote): Side | null {
  if (!Number.isFinite(price) || price <= 0) return null
  if (price < quote.bid) return 'buy'
  if (price > quote.ask) return 'sell'
  return null
}

export function volumeIsValid(volume: number, quote: Quote) {
  return volume >= quote.volume_min && volume <= quote.volume_max &&
    Math.abs((volume - quote.volume_min) / quote.volume_step - Math.round((volume - quote.volume_min) / quote.volume_step)) < 0.000001
}

export function protectionError(levels: Protection, side: Side, reference: number, quote: Quote, original?: Protection) {
  const minimum = quote.stop_distance ?? 0
  const freeze = original ? quote.freeze_distance ?? 0 : 0
  const tolerance = 10 ** -quote.digits / 1000
  for (const field of stopFields) {
    const level = levels[field]
    if (level === 0 || level === original?.[field]) continue
    const direction = (side === 'buy') === (field === 'tp') ? 1 : -1
    const gap = direction * (level - reference)
    const label = field.toUpperCase()
    if (!Number.isFinite(level) || level < 0) return `Check the ${label} amount.`
    if (!isTradePriceAligned(level, quote.price_step)) return `${label} must match the broker’s price tick size.`
    if (gap <= 0 || gap + tolerance < minimum) return `Move ${label} to the correct side of the reference price and outside the broker’s minimum distance.`
    if (freeze && gap - tolerance <= freeze) return `${label} is inside the broker’s freeze distance.`
  }
}

export function limitError(entry: number, side: Side, levels: Protection, quote: Quote, netting: boolean, isNew: boolean) {
  const gap = side === 'buy' ? quote.ask - entry : entry - quote.bid
  if (!isTradePriceAligned(entry, quote.price_step) || entry <= 0 || gap <= 0 || gap + 10 ** -quote.digits / 1000 < (quote.stop_distance ?? 0))
    return 'Place the entry on a valid tick outside the broker’s minimum distance.'
  if (isNew && (!quote[side] || sideAtLimit(entry, quote) !== side))
    return 'Move the entry below Bid for a Buy Limit or above Ask for a Sell Limit.'
  if (netting && (!levels.sl || !levels.tp)) return 'Set both SL and TP for this netting limit order.'
  return protectionError(levels, side, entry, quote)
}
