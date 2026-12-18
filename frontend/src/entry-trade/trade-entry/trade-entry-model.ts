import type { StrategyUnit } from '../../market-data/candlestick-chart/paper-strategy'
import { accountUnitsPerUsd, isTradePriceAligned, strategyLevelFromAmount, type StopBasis, type StopField } from '../dock/trade-stop-units'
import type { ClosedTrade, EntryOrder, LimitRow, NetPositionBasis, Position, TradeReceipt, TradeSnapshot } from '../dock/use-mt5-trading'
import { draftRules, nativeUnit, parseRules, rulesForStrategy, validMaExit, validMaTouch, type EntryRules } from './trade-entry-rules'

export type Side = EntryOrder['side']
export type Protection = Record<StopField, number>
export type ProtectionUnits = Record<StopField, StrategyUnit>
export type ProtectionPreferences = ProtectionUnits & { side?: Side; offPrices?: Partial<Protection> }
export type ProtectionDefaults = Record<StopField, { unit: StrategyUnit; amount: number; enabled: boolean }>
export type EntryDefaults = ProtectionDefaults & { rules: EntryRules }
export type Quote = NonNullable<TradeSnapshot['quote']>
export type TradeRow = { kind: 'position'; trade: Position } | { kind: 'limit'; trade: LimitRow }
export type TradeEntryChartRow = TradeRow | { kind: 'closed'; trade: ClosedTrade }
export type TradeEntryChartRows = Pick<TradeSnapshot, 'login' | 'server'> & { rows: readonly TradeEntryChartRow[] }

export const stopFields = ['sl', 'tp'] as const
export const limitNames = { buy: 'Buy Limit', sell: 'Sell Limit' } as const
export const positionNames = { buy: 'Long', sell: 'Short' } as const
export const signedMove = (price: number, entry: number, side: Side) => (price - entry) * (side === 'buy' ? 1 : -1)
export const isEntryAccepted = (status?: TradeReceipt['status']) => status === 'done' || status === 'partial' || status === 'placed'

export function formatProtectionAmount(amount: number, unit: StrategyUnit, compact = false) {
  const fixed = unit === 'pips' ? String(amount) : amount.toFixed(unit === 'usd' ? 2 : 0)
  if (amount !== 0 && Number(fixed) === 0) return String(Number(amount.toPrecision(2)))
  return compact ? String(Number(fixed)) : fixed
}

export function netPositionBasis(position?: Position): NetPositionBasis | null {
  if (!position) return null
  const { ticket, identifier, side, entry, volume, sl, tp } = position
  return { ticket, identifier, side, entry, volume, sl, tp }
}

export function sameNetPosition(expected: NetPositionBasis | null, current: NetPositionBasis | null) {
  if (!expected || !current) return expected === current
  return expected.ticket === current.ticket && expected.identifier === current.identifier && expected.side === current.side &&
    expected.entry === current.entry && expected.volume === current.volume && expected.sl === current.sl && expected.tp === current.tp
}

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
export const defaultsKey = (account: TradeSnapshot) => 'fyodor.trade-entry.signed-defaults:' + accountKey(account)
export const oneClickKey = (account: TradeSnapshot) => 'fyodor.trade-entry.one-click:' + accountKey(account)
export const readOneClick = (account: TradeSnapshot) => readSetting<boolean>(oneClickKey(account), false) === true
export const tradeEntryAccountMetrics = [
  ['balance', 'Balance'], ['equity', 'Equity'], ['margin', 'Margin'], ['margin_free', 'Free margin'], ['margin_level', 'Margin level'],
] as const
export const tradeEntryHeaderFields = [...tradeEntryAccountMetrics, ['confirmation', 'Trade confirmations']] as const
export type TradeEntryHeaderField = (typeof tradeEntryHeaderFields)[number][0]
export const tradeEntryHeaderKey = 'fyodor.trade-entry.hidden-header-fields'
export function readHiddenTradeEntryHeader() {
  const stored = readSetting<unknown>(tradeEntryHeaderKey, null)
  return new Set(tradeEntryHeaderFields.map(([field]) => field).filter(field => Array.isArray(stored) && stored.includes(field)))
}

export function rowKey({ kind, trade }: TradeEntryChartRow) {
  if (kind === 'closed') return JSON.stringify([kind, trade.exit_deal])
  return JSON.stringify([kind, trade.symbol, trade.ticket, kind === 'position' ? trade.identifier : trade.time])
}

function validUnit(unit: unknown, currency: string) {
  return unit === 'pips' || ((unit === 'usd' || unit === 'cnt') && !!accountUnitsPerUsd(currency))
}

export function readDefaults(account: TradeSnapshot): EntryDefaults {
  const unit = nativeUnit(account.currency)
  const rules = rulesForStrategy(account.currency)
  const fallback = { sl: { unit, amount: 0, enabled: false }, tp: { unit, amount: 0, enabled: false }, rules }
  type StoredDefaults = ProtectionDefaults & { rules?: EntryRules }
  const legacy = readSetting<StoredDefaults | null>('fyodor.trade-entry.defaults:' + accountKey(account), null)
  const saved = readSetting<StoredDefaults | null>(defaultsKey(account), null) ?? (legacy?.sl && {
    ...legacy, sl: { ...legacy.sl, amount: -legacy.sl.amount },
  })
  if (!saved || !stopFields.every(field => {
    const value = saved[field]
    return value && validUnit(value.unit, account.currency) && Number.isFinite(value.amount) &&
      (field === 'sl' ? value.amount <= 0 : value.amount >= 0)
  })) return fallback
  const stored = saved.rules
  const restored = stored && typeof stored.enabled === 'boolean' && typeof stored.closeBeforeRollover === 'boolean' &&
    Array.isArray(stored.levels) && stored.levels.every(level => level && Number.isFinite(level.trigger) && Number.isFinite(level.lock)) &&
    validUnit(stored.unit, account.currency)
    ? parseRules(draftRules({ ...stored, maExit: validMaExit(stored.maExit) ? stored.maExit : rules.maExit,
      maTouch: validMaTouch(stored.maTouch) ? stored.maTouch : rules.maTouch })) : undefined
  return {
    sl: { ...saved.sl, enabled: saved.sl.enabled ?? saved.sl.amount !== 0 },
    tp: { ...saved.tp, enabled: saved.tp.enabled ?? saved.tp.amount !== 0 },
    rules: restored ?? rules,
  }
}

export const rowUnitsKey = (account: TradeSnapshot, row: TradeRow) => 'fyodor.trade-entry.units:' + accountKey(account) + rowKey(row)
const orderUnitsKey = (account: string, symbol: string, ticket: string) =>
  'fyodor.trade-entry.order-units:' + account + JSON.stringify([symbol, ticket])
const pendingPreferencesKey = (requestId: string) => 'fyodor.trade-entry.pending-preferences:' + requestId

export function rememberEntryPreferences(account: TradeSnapshot, order: EntryOrder, preferences: ProtectionPreferences) {
  writeSetting(pendingPreferencesKey(order.request_id), {
    account: accountKey(account), symbol: order.symbol, preferences: { ...preferences, side: order.side },
  })
}

export function forgetEntryPreferences(requestId: string) {
  try { localStorage.removeItem(pendingPreferencesKey(requestId)) } catch { /* Browser storage may be blocked. */ }
}

export function settleEntryPreferences(receipt: TradeReceipt) {
  const pending = readSetting<{ account: string; symbol: string; preferences: ProtectionPreferences } | null>(pendingPreferencesKey(receipt.requestId), null)
  if (!pending) return
  if (receipt.order && isEntryAccepted(receipt.status))
    writeSetting(orderUnitsKey(pending.account, pending.symbol, receipt.order), pending.preferences)
  if (['done', 'partial', 'rejected'].includes(receipt.status)) forgetEntryPreferences(receipt.requestId)
}

export function readRowProtection(account: TradeSnapshot, row: TradeRow): ProtectionPreferences {
  const native = nativeUnit(account.currency)
  const fallback = { sl: native, tp: native }
  const saved = readSetting<ProtectionPreferences | null>(rowUnitsKey(account, row), null) ??
    readSetting<ProtectionPreferences | null>(orderUnitsKey(accountKey(account), row.trade.symbol, row.trade.ticket), null)
  if (!saved || !stopFields.every(field => validUnit(saved[field], account.currency))) return fallback
  const { sl, tp } = saved
  const offPrices = saved.side === row.trade.side ? saved.offPrices : undefined
  return { sl, tp, offPrices: {
    sl: offPrices?.sl && Number.isFinite(offPrices.sl) && offPrices.sl > 0 ? offPrices.sl : undefined,
    tp: offPrices?.tp && Number.isFinite(offPrices.tp) && offPrices.tp > 0 ? offPrices.tp : undefined,
  } }
}

export function sameRowTerms(a: TradeRow, b: TradeRow) {
  return a.trade.entry === b.trade.entry && a.trade.volume === b.trade.volume && a.trade.side === b.trade.side &&
    a.trade.sl === b.trade.sl && a.trade.tp === b.trade.tp &&
    (a.trade.strategy_revision ?? 0) === (b.trade.strategy_revision ?? 0)
}

export function defaultPrices(values: ProtectionDefaults, basis: StopBasis, unitsPerUsd?: number): Protection {
  const price = (field: StopField) => {
    const { unit, amount, enabled } = values[field]
    if (!enabled) return 0
    if (amount === 0) return basis.entry
    const level = strategyLevelFromAmount(amount, unit, basis, unitsPerUsd)
    return level === basis.entry ? NaN : level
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
  if (isNew && (!quote[side] || sideAtLimit(entry, quote) !== side))
    return 'Move the entry below Bid for a Buy Limit or above Ask for a Sell Limit.'
  const gap = side === 'buy' ? quote.ask - entry : entry - quote.bid
  if (!isTradePriceAligned(entry, quote.price_step) || entry <= 0 || gap <= 0 || gap + 10 ** -quote.digits / 1000 < (quote.stop_distance ?? 0))
    return 'Place the entry on a valid tick outside the broker’s minimum distance.'
  if (netting && (!levels.sl || !levels.tp)) return 'Set both SL and TP for this netting limit order.'
  if (levels.sl === entry || levels.tp === entry) return 'MT5 requires limit protection away from entry. Set a nonzero amount or turn that level off.'
  return protectionError(levels, side, entry, quote)
}
