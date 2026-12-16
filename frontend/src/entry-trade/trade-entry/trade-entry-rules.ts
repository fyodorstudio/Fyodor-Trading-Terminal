import { chartTimeframes, type ChartTimeframe } from '../../market-data/contracts/ChartTimeframe'
import { defaultPaperStrategy, type PaperStrategy, type PaperTrailMilestone, type StrategyUnit } from '../../market-data/candlestick-chart/paper-strategy'
import type { TradeMilestoneLadder, TradeMilestoneStep } from '../contracts/entry-trade-types'
import { accountUnitsPerUsd, strategyLevelFromAmount, type StopBasis } from '../dock/trade-stop-units'
import type { LiveStrategy } from '../dock/use-mt5-trading'

export const fixedStrategy = { ...defaultPaperStrategy, closeBeforeRollover: false }
export function nativeUnit(currency: string): StrategyUnit {
  const scale = accountUnitsPerUsd(currency)
  return scale === 100 ? 'cnt' : scale === 1 ? 'usd' : 'pips'
}

export type MaExit = PaperStrategy['maExit']
export type EntryRules = { enabled: boolean; unit: StrategyUnit; levels: PaperTrailMilestone[]; closeBeforeRollover: boolean; maExit: MaExit }
export type EntryRulesDraft = Omit<EntryRules, 'levels'> & { levels: { trigger: string; lock: string }[] }

export function rulesForStrategy(currency: string, strategy?: LiveStrategy): EntryRules {
  const { closeBeforeRollover = false, maExit = fixedStrategy.maExit } = strategy?.settings ?? fixedStrategy
  if (!strategy?.independentSl) return { enabled: false, unit: nativeUnit(currency), levels: [], closeBeforeRollover, maExit }
  const { stop, trail } = strategy.settings
  return { ...trail.milestones, unit: stop.unit, closeBeforeRollover, maExit }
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
  if (!validMaExit(draft.maExit) || (draft.enabled && !levels.length) ||
      levels.some(({ trigger, lock }) => !Number.isFinite(trigger) || !Number.isFinite(lock) || trigger <= 0 || lock >= trigger) ||
      new Set(levels.map(level => level.trigger)).size !== levels.length) return
  return { ...draft, levels }
}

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
    ...settings, stop: { amount: 0, unit: rules.unit }, closeBeforeRollover: rules.closeBeforeRollover, maExit: rules.maExit,
    trail: { milestones: { enabled: rules.enabled, levels: rules.levels }, repeat: fixedStrategy.trail.repeat },
  } }
}

export function milestoneLadder(rules: EntryRules | undefined, basis: StopBasis, currency: string, time: number,
  armedStop?: number | null, steps?: readonly TradeMilestoneStep[]): TradeMilestoneLadder | undefined {
  if (!rules?.enabled) return
  const bands: TradeMilestoneLadder['bands'] = []
  let start = basis.entry
  for (const amount of rules.levels.map(level => level.trigger).sort((a, b) => a - b)) {
    const end = strategyLevelFromAmount(amount, rules.unit, basis, accountUnitsPerUsd(currency), false)
    if (!Number.isFinite(end) || end === start) continue
    const label = rules.unit === 'usd' ? `+$${amount}` : `+${amount} ${rules.unit === 'cnt' ? 'CNT' : 'pips'}`
    bands.push({ start, end, label })
    start = end
  }
  return { time, bands, armedStop, steps }
}
