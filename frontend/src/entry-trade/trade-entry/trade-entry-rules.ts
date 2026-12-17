import { chartTimeframes, type ChartTimeframe } from '../../market-data/contracts/ChartTimeframe'
import { defaultPaperStrategy, type PaperStrategy, type PaperTrailMilestone, type StrategyUnit } from '../../market-data/candlestick-chart/paper-strategy'
import type { TradeMilestoneField, TradeMilestoneGuides, TradeMilestoneLadder, TradeMilestoneStep } from '../contracts/entry-trade-types'
import { accountUnitsPerUsd, cashStopsAvailable, snapTradePrice, strategyAmountAtPrice, strategyLevelFromAmount, type StopBasis } from '../dock/trade-stop-units'
import type { LiveStrategy, MaTouchLevel, MaTouchRule } from '../dock/use-mt5-trading'

export const fixedStrategy = { ...defaultPaperStrategy, closeBeforeRollover: false }
export function nativeUnit(currency: string): StrategyUnit {
  const scale = accountUnitsPerUsd(currency)
  return scale === 100 ? 'cnt' : scale === 1 ? 'usd' : 'pips'
}

export type MaExit = PaperStrategy['maExit']
const defaultMaTouch: MaTouchRule = { enabled: false, levels: [] }
export type EntryRules = { enabled: boolean; unit: StrategyUnit; levels: PaperTrailMilestone[]; closeBeforeRollover: boolean; maExit: MaExit; maTouch: MaTouchRule }
type MilestoneRowDraft = Record<TradeMilestoneField, string> & { id: string }
export type EntryRulesDraft = Omit<EntryRules, 'levels'> & { levels: MilestoneRowDraft[] }

export function rulesForStrategy(currency: string, strategy?: LiveStrategy): EntryRules {
  const { closeBeforeRollover = false, maExit = fixedStrategy.maExit, maTouch = defaultMaTouch } = strategy?.settings ?? {}
  if (!strategy?.independentSl) return { enabled: false, unit: nativeUnit(currency), levels: [], closeBeforeRollover, maExit, maTouch }
  const { stop, trail } = strategy.settings
  return { ...trail.milestones, unit: stop.unit, closeBeforeRollover, maExit, maTouch }
}

export function draftRules(rules: EntryRules): EntryRulesDraft {
  return { ...rules, maTouch: rules.maTouch ?? defaultMaTouch,
    levels: rules.levels.map((level, index) => ({ id: `saved-${index}`, trigger: String(level.trigger), lock: String(level.lock) })) }
}

const readAmount = (text: string) => text.trim() ? Number(text) : NaN

export function milestoneRows(draft: EntryRulesDraft) {
  const rows = draft.levels.map(({ id, trigger, lock }) => ({ id, trigger: readAmount(trigger), lock: readAmount(lock) }))
  const triggers = new Map<number, number>()
  for (const { trigger } of rows) triggers.set(trigger, (triggers.get(trigger) ?? 0) + 1)
  return rows.map(row => ({ ...row,
    invalidTrigger: !Number.isFinite(row.trigger) || row.trigger <= 0 || triggers.get(row.trigger) !== 1,
    invalidLock: !Number.isFinite(row.lock) || row.lock >= row.trigger,
  }))
}

export function parseRules(draft: EntryRulesDraft): EntryRules | undefined {
  const rows = milestoneRows(draft).filter((_, index) => draft.enabled || draft.levels[index].trigger !== '' || draft.levels[index].lock !== '0')
  if (!validMaExit(draft.maExit) || !validMaTouch(draft.maTouch) ||
    (draft.enabled && !rows.length) || rows.some(row => row.invalidTrigger || row.invalidLock)) return
  return { ...draft, levels: rows.map(({ trigger, lock }) => ({ trigger, lock })) }
}

export function validMaTouchLevel(level: MaTouchLevel) {
  return !!level && (level.mode === 'simple' || level.mode === 'exponential') && Number.isInteger(level.length) &&
    level.length >= 1 && level.length <= 4998 && chartTimeframes.includes(level.timeframe)
}

export function validMaTouch(rule?: MaTouchRule): rule is MaTouchRule {
  return !!rule && typeof rule.enabled === 'boolean' && Array.isArray(rule.levels) &&
    (!rule.enabled || rule.levels.length > 0) && rule.levels.every(validMaTouchLevel)
}

export function sameMaTouch(first: MaTouchRule, second: MaTouchRule) {
  return first.enabled === second.enabled && first.levels.length === second.levels.length && first.levels.every((level, index) => {
    const other = second.levels[index]
    return level.mode === other.mode && level.length === other.length && level.timeframe === other.timeframe
  })
}

export const hasEntryRules = (rules: EntryRules) =>
  rules.enabled || rules.levels.length > 0 || rules.closeBeforeRollover || rules.maExit.enabled || rules.maTouch.enabled

export function validMaExit(rule?: MaExit) {
  return !!rule && typeof rule.enabled === 'boolean' && typeof rule.fixed === 'boolean' &&
    (!rule.fixed && rule.timeframe == null || chartTimeframes.some(frame => frame === rule.timeframe)) &&
    [rule.first, rule.second].every(average => average && (average.mode === 'simple' || average.mode === 'exponential') &&
      Number.isInteger(average.length) && average.length >= 1 && average.length <= 4998)
}

export function sameMaExit(a: MaExit, b: MaExit) {
  return a.enabled === b.enabled && a.fixed === b.fixed && a.timeframe === b.timeframe &&
    a.first.mode === b.first.mode && a.first.length === b.first.length &&
    a.second.mode === b.second.mode && a.second.length === b.second.length
}

export function maFrameForStrategy(rule: MaExit, timeframe: ChartTimeframe, original?: LiveStrategy) {
  return original?.settings.maExit?.enabled && rule.enabled ? original.chartTimeframe : timeframe
}

export function sameMilestones(a: EntryRules, b: EntryRules) {
  return a.enabled === b.enabled && a.unit === b.unit && a.levels.length === b.levels.length &&
    a.levels.every((level, index) => level.trigger === b.levels[index].trigger && level.lock === b.levels[index].lock)
}

export function strategyWithRules(rules: EntryRules, timeframe: ChartTimeframe, original?: LiveStrategy): LiveStrategy {
  const settings = original?.settings ?? fixedStrategy
  return { independentSl: true, slPaused: false, chartTimeframe: maFrameForStrategy(rules.maExit, timeframe, original), settings: {
    ...settings, stop: { amount: 0, unit: rules.unit }, closeBeforeRollover: rules.closeBeforeRollover, maExit: rules.maExit, maTouch: rules.maTouch,
    trail: { milestones: { enabled: rules.enabled, levels: rules.levels }, repeat: fixedStrategy.trail.repeat },
  } }
}

function milestonePrices(unit: StrategyUnit, row: Pick<PaperTrailMilestone, 'trigger' | 'lock'>, basis: StopBasis, units?: number) {
  const { price_step: step, digits } = basis.format
  if (!step || (unit !== 'pips' && !cashStopsAvailable(basis.format))) return { trigger: NaN, lock: NaN }
  const trigger = row.trigger > 0 ? strategyLevelFromAmount(row.trigger, unit, basis, units, false) : NaN
  let lock = row.lock === 0 ? basis.entry : strategyLevelFromAmount(row.lock, unit, basis, units)
  const direction = basis.side === 'buy' ? 1 : -1
  const epsilon = Math.max(Math.abs(basis.entry), Math.abs(trigger)) * 2e-15
  if (row.lock && row.lock < row.trigger && (lock - trigger) * direction >= -epsilon) {
    lock = snapTradePrice(lock - direction * step, step, digits)
  }
  return { trigger, lock: lock > 0 ? lock : NaN }
}

const amountLabel = (amount: string | number, unit: StrategyUnit) => {
  const sign = Number(amount) > 0 ? '+' : Number(amount) < 0 ? '−' : ''
  const magnitude = String(amount).replace(/^-/, '')
  return unit === 'usd' ? `${sign}$${magnitude}` : `${sign}${magnitude} ${unit === 'cnt' ? 'CNT' : 'pips'}`
}

export function milestonePriceError(rules: EntryRules | undefined, basis: StopBasis, currency: string) {
  if (!rules?.enabled || !basis.format.price_step) return
  if (rules.unit !== 'pips' && !cashStopsAvailable(basis.format)) return 'MT5 cash tick values are unavailable for SL+.'
  const units = accountUnitsPerUsd(currency)
  for (const [index, row] of rules.levels.entries()) {
    const prices = milestonePrices(rules.unit, row, basis, units)
    if (!Number.isFinite(prices.trigger) || !Number.isFinite(prices.lock)) return `Milestone ${index + 1} needs a trigger and stop within the symbol’s price range.`
  }
}

export function milestoneLadder(draft: EntryRulesDraft, basis: StopBasis, currency: string, time: number,
  selectedId?: string, armedStop?: number | null, steps?: readonly TradeMilestoneStep[]) {
  const bands: TradeMilestoneLadder['bands'] = []
  if (!draft.enabled) return { ladder: armedStop || steps?.length ? { time, bands, armedStop, steps } : undefined }
  const units = accountUnitsPerUsd(currency)
  const rows = milestoneRows(draft)
  let start = basis.entry
  for (const row of rows.filter(row => !row.invalidTrigger && !row.invalidLock).sort((a, b) => a.trigger - b.trigger)) {
    const { trigger: end, lock } = milestonePrices(draft.unit, row, basis, units)
    if (!Number.isFinite(end) || !Number.isFinite(lock) || end === start) continue
    bands.push({ id: row.id, start, end, label: amountLabel(row.trigger, draft.unit) })
    start = end
  }
  const ladder: TradeMilestoneLadder = { time, bands, armedStop, steps }
  const index = rows.findIndex(row => row.id === selectedId)
  const row = rows[index]
  if (!row) return { ladder }
  const prices = milestonePrices(draft.unit, row, basis, units)
  const { trigger, lock } = draft.levels[index]
  const dragKey = JSON.stringify([row.id, draft.unit, trigger, lock, basis.side, basis.entry, basis.volume])
  const guides: TradeMilestoneGuides = { id: row.id, dragKey, levels: (['trigger', 'lock'] as const).flatMap(field => Number.isFinite(prices[field]) ? [{
    field, price: prices[field], label: `Milestone ${index + 1} ${field === 'trigger' ? 'trigger' : 'stop'}`,
    amount: amountLabel(row[field], draft.unit),
  }] : []), amountAt: (field, price) => {
    const amount = milestoneMoveAmount(draft, row.id, field, price, basis, units)
    return amount === undefined ? undefined : amountLabel(amount, draft.unit)
  } }
  return { ladder, guides }
}

function milestoneMoveAmount(draft: EntryRulesDraft, id: string, field: TradeMilestoneField, price: number, basis: StopBasis, units?: number) {
  const row = draft.levels.find(level => level.id === id)
  if (!row) return
  let amount = strategyAmountAtPrice(price, draft.unit, basis, units)
  if (!Number.isFinite(amount)) return
  // Keep the shortest amount that projects back to the chosen tick within floating-point error.
  const epsilon = Math.max(Math.abs(basis.entry), Math.abs(price)) * 2 * Number.EPSILON
  for (let digits = 1; digits <= 16; digits += 1) {
    const rounded = Number(amount.toPrecision(digits))
    const projected = strategyLevelFromAmount(rounded, draft.unit, basis, units, false)
    if (Math.abs(projected - price) <= epsilon) {
      amount = rounded
      break
    }
  }
  const trigger = field === 'trigger' ? amount : readAmount(row.trigger)
  const lock = field === 'lock' ? amount : readAmount(row.lock)
  if ((Number.isFinite(trigger) && (trigger <= 0 || lock >= trigger)) ||
      (field === 'trigger' && draft.levels.some(level => level.id !== id && readAmount(level.trigger) === trigger))) return
  return amount
}

export function moveMilestone(draft: EntryRulesDraft, id: string, field: TradeMilestoneField, price: number, basis: StopBasis, currency: string) {
  const amount = milestoneMoveAmount(draft, id, field, price, basis, accountUnitsPerUsd(currency))
  if (amount === undefined) return
  return { ...draft, levels: draft.levels.map(level => level.id === id ? { ...level, [field]: String(amount) } : level) }
}
