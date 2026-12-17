import type { BacktestRun } from '../../backtest/backtest-run'
import type { TradeRisk } from '../../backtest/trade-risk'
import { timeframeToSeconds } from '../chart-drawings/position-drawing-geometry'
import type { ChartTimeframe } from '../contracts/ChartTimeframe'
import type { OhlcBar } from '../contracts/OhlcBar'
import { createMaCalculator } from '../indicators/ma/ma-calculation'
import type { MaLine } from '../indicators/ma/ma-preferences'
import { candleIndex } from '../mt5-feed/market-snapshots'

export type StrategyUnit = 'usd' | 'cnt' | 'pips'

export function cashUnitFactor(from: StrategyUnit, to: StrategyUnit) {
  if (from === 'usd' && to === 'cnt') return 100
  if (from === 'cnt' && to === 'usd') return 1 / 100
  return 1
}
type Average = Pick<MaLine, 'mode' | 'length'>
export type PaperTrailMilestone = { trigger: number; lock: number }
export type PaperTrailRepeat = { interval: number; move: number; lossMove: number }
export type PaperTrail = { milestones: PaperTrailMilestone[]; repeat?: PaperTrailRepeat }
export type PaperMeasurement = { stopUnit: StrategyUnit; targetUnit: StrategyUnit; pip: number }
export type PaperMaRule = { first: Average; second: Average; timeframe?: ChartTimeframe }
export type PaperMaExit = { time: number; price: number; direction: 'up' | 'down'; range?: Pick<OhlcBar, 'open' | 'high' | 'low'> }
export type PaperMaCrosses = ReadonlyMap<number, readonly PaperMaExit[]>

export type PaperStrategy = {
  stop: { amount: number; unit: StrategyUnit }
  target: { amount: number; unit: StrategyUnit }
  trail: {
    milestones: { enabled: boolean; levels: PaperTrailMilestone[] }
    repeat: { enabled: boolean; interval: number; move: number }
  }
  maExit: PaperMaRule & { enabled: boolean; fixed: boolean }
  closeBeforeRollover?: boolean
}

export const defaultPaperStrategy: PaperStrategy = {
  stop: { amount: 0, unit: 'pips' },
  target: { amount: 0, unit: 'pips' },
  trail: {
    milestones: { enabled: false, levels: [{ trigger: 0, lock: 0 }] },
    repeat: { enabled: false, interval: 0, move: 0 },
  },
  maExit: { enabled: false, fixed: false, first: { mode: 'exponential', length: 75 }, second: { mode: 'simple', length: 200 } },
  closeBeforeRollover: true,
}

export function changeStrategyStopUnit(settings: PaperStrategy, unit: StrategyUnit,
  convert = (amount: number) => amount * cashUnitFactor(settings.stop.unit, unit)): PaperStrategy {
  const { milestones, repeat } = settings.trail
  return { ...settings, stop: { unit, amount: convert(settings.stop.amount) }, trail: {
    milestones: { ...milestones, levels: milestones.levels.map(({ trigger, lock }) => ({ trigger: convert(trigger), lock: convert(lock) })) },
    repeat: { ...repeat, interval: convert(repeat.interval), move: convert(repeat.move) },
  } }
}

export function hasPaperMilestones({ enabled, levels }: PaperStrategy['trail']['milestones']) {
  return enabled && levels.some(level => level.trigger > 0)
}

export function paperStrategyUsesCash({ stop, target, trail: { milestones } }: PaperStrategy) {
  return (stop.unit !== 'pips' && (stop.amount > 0 || hasPaperMilestones(milestones))) ||
    (target.unit !== 'pips' && target.amount > 0)
}

const nonnegative = (value: number) => Number.isFinite(value) && value >= 0
const positive = (value: number) => Number.isFinite(value) && value > 0

export function paperStrategyError({ stop, target, trail: { milestones, repeat }, maExit }: PaperStrategy) {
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

export function resolvePaperStrategy(settings: PaperStrategy, side: TradeRisk['side'], price: number, pip: number,
  lots: number, usd?: BacktestRun['usd']) {
  if (paperStrategyError(settings)) return
  const { stop, target, trail: { milestones, repeat }, maExit, closeBeforeRollover } = settings
  const direction = side === 'long' ? 1 : -1
  function priceDistance(unit: StrategyUnit, amount: number, profit: boolean) {
    if (unit === 'pips') return amount * pip
    const dollars = unit === 'cnt' ? amount / 100 : amount
    return usd ? dollars * usd.step / (lots * (profit ? usd.profit : usd.loss)) : NaN
  }
  const stopDistance = priceDistance(stop.unit, stop.amount, false)
  const targetDistance = priceDistance(target.unit, target.amount, true)
  const stopPrice = stop.amount > 0 ? price - direction * stopDistance : undefined
  const takeProfit = target.amount > 0 ? price + direction * targetDistance : undefined
  if ((stopPrice !== undefined && (!positive(stopDistance) || !positive(stopPrice) || stopPrice === price)) ||
    (takeProfit !== undefined && (!positive(targetDistance) || !positive(takeProfit) || takeProfit === price))) return
  const distance = (amount: number, profit = amount >= 0) => priceDistance(stop.unit, amount, profit)
  const levels = milestones.enabled ? milestones.levels.filter(level => level.trigger > 0)
    .map(({ trigger, lock }) => ({ trigger: distance(trigger), lock: lock === 0 ? 0 : distance(lock) }))
    .sort((a, b) => a.trigger - b.trigger) : []
  const steps = levels.length > 0 && repeat.enabled && repeat.interval > 0 && repeat.move > 0
    ? { interval: distance(repeat.interval), move: distance(repeat.move),
    lossMove: distance(repeat.move, false) } : undefined
  if (levels.some(({ trigger, lock }) => !positive(trigger) || !Number.isFinite(lock)) ||
    (steps && (!positive(steps.interval) || !positive(steps.move) || !positive(steps.lossMove)))) return
  const trail: PaperTrail | undefined = levels.length ? { milestones: levels, repeat: steps } : undefined
  return { stop: stopPrice, takeProfit, trail,
    closeBeforeRollover,
    measurement: { stopUnit: stop.unit, targetUnit: target.unit, pip },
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
