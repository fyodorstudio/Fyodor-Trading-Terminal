import type { BacktestRun } from '../../backtest/backtest-run'
import type { TradeRisk } from '../../backtest/trade-risk'
import { timeframeToSeconds } from '../chart-drawings/position-drawing-geometry'
import type { ChartTimeframe } from '../contracts/ChartTimeframe'
import type { OhlcBar } from '../contracts/OhlcBar'
import { createMaCalculator } from '../indicators/ma/ma-calculation'
import type { MaLine } from '../indicators/ma/ma-preferences'
import { candleIndex } from './manual-replay-trades'
import { defaultPaperStrategy, resolvePaperStrategy } from './paper-strategy'

export type PaperExperiment = 1 | 2
type Unit = 'usd' | 'pips'
type Average = Pick<MaLine, 'mode' | 'length'>
export type PaperMaRule = { first: Average; second: Average; timeframe?: ChartTimeframe }
export type PaperMaExit = { time: number; price: number; direction: 'up' | 'down'; range?: Pick<OhlcBar, 'open' | 'high' | 'low'> }
export type PaperMaCrosses = ReadonlyMap<number, readonly PaperMaExit[]>

export type PaperExperimentTwo = {
  stop: { amount: number; unit: Unit }
  target: { amount: number; unit: Unit }
  trail: { enabled: boolean; trigger: number; lock: number; interval: number; move: number }
  maExit: PaperMaRule & { enabled: boolean; fixed: boolean }
}

export const defaultPaperExperimentTwo: PaperExperimentTwo = {
  stop: { amount: 0, unit: 'pips' },
  target: { amount: 0, unit: 'pips' },
  trail: { enabled: false, trigger: 0, lock: 0, interval: 0, move: 0 },
  maExit: { enabled: false, fixed: false, first: { mode: 'exponential', length: 75 }, second: { mode: 'simple', length: 200 } },
}

export function paperExperimentTwoUsesUsd({ stop, target, trail }: PaperExperimentTwo) {
  return (stop.unit === 'usd' && (stop.amount > 0 || (trail.enabled && trail.trigger > 0))) ||
    (target.unit === 'usd' && target.amount > 0)
}

const nonnegative = (value: number) => Number.isFinite(value) && value >= 0

export function paperExperimentTwoError({ stop, target, trail, maExit }: PaperExperimentTwo) {
  if (!nonnegative(stop.amount) || !nonnegative(target.amount)) return 'Enter a nonnegative SL and TP amount.'
  if (trail.enabled) {
    if (!nonnegative(trail.trigger)) return 'Enter a nonnegative profit trigger.'
    if (trail.trigger > 0) {
      if (!Number.isFinite(trail.lock)) return 'Enter a stop amount. Zero uses breakeven.'
      if (trail.lock > trail.trigger) return 'The first stop can lock in up to the profit trigger.'
      if (!nonnegative(trail.interval) || !nonnegative(trail.move)) return 'Enter nonnegative amounts for the repeat steps.'
    }
  }
  if (maExit.enabled && [maExit.first, maExit.second].some(({ length }) => !Number.isSafeInteger(length) || length < 1))
    return 'Enter a whole period of at least 1 for each average.'
  return ''
}

export function resolvePaperExperimentTwo(settings: PaperExperimentTwo, side: TradeRisk['side'], price: number, pip: number,
  lots: number, usd?: BacktestRun['usd']) {
  if (paperExperimentTwoError(settings)) return
  const { stop, target, trail, maExit } = settings
  const resolved = resolvePaperStrategy({
    ...defaultPaperStrategy, stop,
    target: { ...target, enabled: target.amount > 0 },
    trail: { ...defaultPaperStrategy.trail, ...trail, enabled: trail.enabled && trail.trigger > 0, unit: stop.unit,
      breakeven: trail.lock === 0, repeat: trail.interval > 0 && trail.move > 0 },
  }, side, price, pip, 0, lots, usd, true)
  if (!resolved || (resolved.stop !== undefined && resolved.stop <= 0) ||
    (resolved.takeProfit !== undefined && resolved.takeProfit <= 0)) return
  return { ...resolved, crossover: maExit.enabled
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
