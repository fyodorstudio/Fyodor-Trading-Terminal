import type { ChartTimeframe } from '../../market-data/contracts/ChartTimeframe'
import { defaultPaperStrategy, type PaperTrailMilestone, type StrategyUnit } from '../../market-data/candlestick-chart/paper-strategy'
import type { TradeMilestoneLadder } from '../contracts/entry-trade-types'
import { accountUnitsPerUsd, strategyLevelFromAmount, type StopBasis } from '../dock/trade-stop-units'
import type { LiveStrategy } from '../dock/use-mt5-trading'

export const fixedStrategy = { ...defaultPaperStrategy, closeBeforeRollover: false }
export function nativeUnit(currency: string): StrategyUnit {
  const scale = accountUnitsPerUsd(currency)
  return scale === 100 ? 'cnt' : scale === 1 ? 'usd' : 'pips'
}

export type EntryRules = { enabled: boolean; unit: StrategyUnit; levels: PaperTrailMilestone[]; closeBeforeRollover: boolean }
export type EntryRulesDraft = Omit<EntryRules, 'levels'> & { levels: { trigger: string; lock: string }[] }

export function rulesForStrategy(currency: string, strategy?: LiveStrategy): EntryRules {
  const closeBeforeRollover = strategy?.settings.closeBeforeRollover ?? false
  if (!strategy?.independentSl) return { enabled: false, unit: nativeUnit(currency), levels: [], closeBeforeRollover }
  const { stop, trail } = strategy.settings
  return { ...trail.milestones, unit: stop.unit, closeBeforeRollover }
}

export function draftRules(rules: EntryRules): EntryRulesDraft {
  return { ...rules, levels: rules.levels.map(level => ({ trigger: String(level.trigger), lock: String(level.lock) })) }
}

export function parseRules(draft: EntryRulesDraft): EntryRules | undefined {
  const rows = draft.enabled ? draft.levels : draft.levels.filter(level => level.trigger !== '' || level.lock !== '0')
  const levels = rows.map(level => ({
    trigger: level.trigger.trim() ? Number(level.trigger) : NaN,
    lock: level.lock.trim() ? Number(level.lock) : NaN,
  }))
  if ((draft.enabled && !levels.length) ||
      levels.some(({ trigger, lock }) => !Number.isFinite(trigger) || !Number.isFinite(lock) || trigger <= 0 || lock >= trigger) ||
      new Set(levels.map(level => level.trigger)).size !== levels.length) return
  return { ...draft, levels }
}

export function sameMilestones(a: EntryRules, b: EntryRules) {
  return a.enabled === b.enabled && a.unit === b.unit && a.levels.length === b.levels.length &&
    a.levels.every((level, index) => level.trigger === b.levels[index].trigger && level.lock === b.levels[index].lock)
}

export function strategyWithRules(rules: EntryRules, timeframe: ChartTimeframe, original?: LiveStrategy): LiveStrategy {
  const settings = original?.settings ?? fixedStrategy
  return { independentSl: true, slPaused: false, chartTimeframe: original?.chartTimeframe ?? timeframe, settings: {
    ...settings, stop: { amount: 0, unit: rules.unit }, closeBeforeRollover: rules.closeBeforeRollover,
    trail: { milestones: { enabled: rules.enabled, levels: rules.levels }, repeat: fixedStrategy.trail.repeat },
  } }
}

export function milestoneLadder(rules: EntryRules | undefined, basis: StopBasis, currency: string, time: number,
  armedStop?: number | null): TradeMilestoneLadder | undefined {
  if (!rules?.enabled) return
  const triggers = rules.levels.map(level => level.trigger).sort((a, b) => a - b).map(amount =>
    strategyLevelFromAmount(amount, rules.unit, basis, accountUnitsPerUsd(currency), false))
  const prices = [basis.entry, ...triggers.filter(price => Number.isFinite(price))]
  return { time, bands: prices.slice(1).map((end, index) => ({ start: prices[index], end })), armedStop }
}
