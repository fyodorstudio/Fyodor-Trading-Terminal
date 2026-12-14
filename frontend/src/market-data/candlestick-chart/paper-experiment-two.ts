import type { BacktestRun } from '../../backtest/backtest-run'
import type { TradeRisk } from '../../backtest/trade-risk'
import { timeframeToSeconds } from '../chart-drawings/position-drawing-geometry'
import type { ChartTimeframe } from '../contracts/ChartTimeframe'
import type { OhlcBar } from '../contracts/OhlcBar'
import { createMaCalculator } from '../indicators/ma/ma-calculation'
import type { MaLine } from '../indicators/ma/ma-preferences'
import { candleIndex } from './manual-replay-trades'
import { defaultPaperStrategy, paperPriceDistance, resolvePaperStrategy, type PaperTrailMilestone } from './paper-strategy'

export type PaperExperiment = 1 | 2
type Unit = 'usd' | 'cnt' | 'pips'
type Average = Pick<MaLine, 'mode' | 'length'>
export type PaperMaRule = { first: Average; second: Average; timeframe?: ChartTimeframe }
export type PaperMaExit = { time: number; price: number; direction: 'up' | 'down'; range?: Pick<OhlcBar, 'open' | 'high' | 'low'> }
export type PaperMaCrosses = ReadonlyMap<number, readonly PaperMaExit[]>

export type PaperExperimentTwo<Units extends Unit = Unit> = {
  stop: { amount: number; unit: Units }
  target: { amount: number; unit: Units }
  trail: {
    milestones: { enabled: boolean; levels: PaperTrailMilestone[] }
    repeat: { enabled: boolean; interval: number; move: number }
  }
  maExit: PaperMaRule & { enabled: boolean; fixed: boolean }
  closeBeforeRollover?: boolean
}

export type LiveStrategySettings = PaperExperimentTwo<'usd' | 'pips'>

export function isLiveStrategySettings(settings: PaperExperimentTwo): settings is LiveStrategySettings {
  return settings.stop.unit !== 'cnt' && settings.target.unit !== 'cnt'
}

export const defaultPaperExperimentTwo: LiveStrategySettings = {
  stop: { amount: 0, unit: 'pips' },
  target: { amount: 0, unit: 'pips' },
  trail: {
    milestones: { enabled: false, levels: [{ trigger: 0, lock: 0 }] },
    repeat: { enabled: false, interval: 0, move: 0 },
  },
  maExit: { enabled: false, fixed: false, first: { mode: 'exponential', length: 75 }, second: { mode: 'simple', length: 200 } },
  closeBeforeRollover: true,
}

export function hasPaperMilestones({ enabled, levels }: PaperExperimentTwo['trail']['milestones']) {
  return enabled && levels.some(level => level.trigger > 0)
}

export function paperExperimentTwoUsesCash({ stop, target, trail: { milestones } }: PaperExperimentTwo) {
  return (stop.unit !== 'pips' && (stop.amount > 0 || hasPaperMilestones(milestones))) ||
    (target.unit !== 'pips' && target.amount > 0)
}

const nonnegative = (value: number) => Number.isFinite(value) && value >= 0

export function paperExperimentTwoError({ stop, target, trail: { milestones, repeat }, maExit }: PaperExperimentTwo) {
  if (![stop.unit, target.unit].every(unit => unit === 'usd' || unit === 'cnt' || unit === 'pips')) return 'Choose valid SL and TP units.'
  if (!nonnegative(stop.amount) || !nonnegative(target.amount)) return 'Enter a nonnegative SL and TP amount.'
  if (milestones.enabled) {
    for (const [index, { trigger, lock }] of milestones.levels.entries()) {
      if (!nonnegative(trigger)) return `Enter a nonnegative profit trigger for milestone ${index + 1}.`
      if (trigger === 0) continue
      if (!Number.isFinite(lock)) return `Enter a stop amount for milestone ${index + 1}. Zero uses breakeven.`
      if (lock > trigger) return `Milestone ${index + 1} can lock in up to its profit trigger.`
    }
  }
  if (hasPaperMilestones(milestones) && repeat.enabled && (!nonnegative(repeat.interval) || !nonnegative(repeat.move)))
    return 'Enter nonnegative amounts for the repeating trail.'
  if (maExit.enabled && [maExit.first, maExit.second].some(({ length }) => !Number.isSafeInteger(length) || length < 1))
    return 'Enter a whole period of at least 1 for each average.'
  return ''
}

export function resolvePaperExperimentTwo(settings: PaperExperimentTwo, side: TradeRisk['side'], price: number, pip: number,
  lots: number, usd?: BacktestRun['usd']) {
  if (paperExperimentTwoError(settings)) return
  const { stop, target, trail: { milestones, repeat }, maExit, closeBeforeRollover } = settings
  const toUsd = (unit: Unit, amount: number) => unit === 'cnt' ? amount / 100 : amount
  const priceUnit = (unit: Unit) => unit === 'cnt' ? 'usd' : unit
  const resolved = resolvePaperStrategy({
    ...defaultPaperStrategy,
    stop: { unit: priceUnit(stop.unit), amount: toUsd(stop.unit, stop.amount) },
    target: { unit: priceUnit(target.unit), amount: toUsd(target.unit, target.amount), enabled: target.amount > 0 },
    trail: { ...defaultPaperStrategy.trail, enabled: false },
  }, side, price, pip, 0, lots, usd, true)
  if (!resolved || (resolved.stop !== undefined && resolved.stop <= 0) ||
    (resolved.takeProfit !== undefined && resolved.takeProfit <= 0)) return
  const distance = (amount: number, profit = amount >= 0) =>
    paperPriceDistance(priceUnit(stop.unit), toUsd(stop.unit, amount), pip, 0, lots, usd, profit)
  const levels = milestones.enabled ? milestones.levels.filter(level => level.trigger > 0)
    .map(({ trigger, lock }) => ({ trigger: distance(trigger), lock: lock === 0 ? 0 : distance(lock) }))
    .sort((a, b) => a.trigger - b.trigger) : []
  const steps = levels.length > 0 && repeat.enabled && repeat.interval > 0 && repeat.move > 0
    ? { interval: distance(repeat.interval), move: distance(repeat.move),
    lossMove: distance(repeat.move, false) } : undefined
  const positive = (value: number) => Number.isFinite(value) && value > 0
  if (levels.some(({ trigger, lock }) => !positive(trigger) || !Number.isFinite(lock)) ||
    (steps && (!positive(steps.interval) || !positive(steps.move) || !positive(steps.lossMove)))) return
  return { ...resolved, trail: levels.length ? { kind: 'milestones' as const, milestones: levels, repeat: steps } : undefined,
    closeBeforeRollover,
    measurement: { ...resolved.measurement, stopUnit: stop.unit, targetUnit: target.unit },
    crossover: maExit.enabled
    ? { first: maExit.first, second: maExit.second, timeframe: maExit.fixed ? maExit.timeframe : undefined } : undefined }
}

/** A tie keeps the last side so touching and separating on the same side never exits. */
export function paperMaCrosses(bars: OhlcBar[], rule: PaperMaRule) {
  const first = createMaCalculator().sync(bars, rule.first, '').points
  const second = createMaCalculator().sync(bars, rule.second, '').points
  const crosses = new Map<number, 'up' | 'down'>()
  let previous = 0
  for (let index = 0; index < bars.length; index++) {
    const a = first[index], b = second[index]
    if (!('value' in a) || !('value' in b)) continue
    const direction = Math.sign(a.value - b.value)
    if (!direction) continue
    if (previous && direction !== previous && !bars[index].closeOnly)
      crosses.set(bars[index].time, direction > 0 ? 'up' : 'down')
    previous = direction
  }
  return crosses
}

/** Group confirmed source exits by the chart candle used to simulate SL and TP. */
export function alignPaperMaCrosses(crosses: ReadonlyMap<number, 'up' | 'down'>, source: readonly OhlcBar[],
  sourceFrame: ChartTimeframe, chart: readonly OhlcBar[], chartFrame: ChartTimeframe, through: number): PaperMaCrosses {
  const sourceStep = timeframeToSeconds(sourceFrame), chartStep = timeframeToSeconds(chartFrame)
  const aligned = new Map<number, PaperMaExit[]>()
  let index = 0
  for (const [start, direction] of crosses) {
    const confirmed = start + sourceStep
    if (confirmed > through) break
    while (index < chart.length && chart[index].time + chartStep < confirmed) index++
    if (index === chart.length) break
    const bar = chart[index]
    if (bar.closeOnly || confirmed <= bar.time) continue
    const exits = aligned.get(bar.time) ?? []
    const last = candleIndex(source, start)
    const price = source[last].close
    let range: PaperMaExit['range']
    if (sourceStep < chartStep && confirmed < bar.time + chartStep) {
      const first = candleIndex(source, bar.time)
      range = { open: first <= last ? source[first].open : bar.open, high: price, low: price }
      for (let i = first; i <= last; i++) {
        range.high = Math.max(range.high, source[i].high)
        range.low = Math.min(range.low, source[i].low)
      }
    }
    exits.push({ time: confirmed, price, direction, range })
    aligned.set(bar.time, exits)
  }
  return aligned
}
