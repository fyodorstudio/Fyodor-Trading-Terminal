import { activeTradeStop, tradePriceMove, type TradeRisk } from '../../backtest/trade-risk'
import type { BacktestRun } from '../../backtest/backtest-run'
import type { OhlcBar } from '../contracts/OhlcBar'
import type { PaperExperiment, PaperMaCrosses, PaperMaExit, PaperMaRule } from './paper-experiment-two'
import type { PaperMeasurement, PaperTrail, PaperTrailRepeat } from './paper-strategy'
import type { CandleFrame } from './replay-candle-frames'

export type ReplayTradeMoment = { time: number; price: number; frame: number }
export const completedCandle = Infinity
type PaperExit = { time: number; price: number; chartTime?: number;
  reason: 'manual' | 'stop-loss' | 'trailing-stop' | 'take-profit' | 'ma-crossover' | 'rollover' }
type TimedExit = Pick<PaperExit, 'time' | 'price'> & { reason: 'ma-crossover' | 'rollover'; range?: PaperMaExit['range'] }
export type PaperLevels = { sl?: number; tp?: number }
export type PaperLevelEdit = { time: number; levels: PaperLevels }

export type ManualReplayOrder = {
  id: number
  side: TradeRisk['side']
  entry: ReplayTradeMoment
  entryFrames?: CandleFrame[]
  kind?: 'market' | 'limit'
  comment?: string
  stop?: number
  takeProfit?: number
  trail?: PaperTrail
  experiment?: PaperExperiment
  crossover?: PaperMaRule
  closeBeforeRollover?: boolean
  lots: number
  usd?: BacktestRun['usd']
  measurement?: PaperMeasurement
  levelEdits?: PaperLevelEdit[]
  limitLevels?: PaperLevels
  manualExit?: ReplayTradeMoment & { bar?: OhlcBar; at?: number }
  observedExit?: PaperExit & { frame: number; at?: number }
  strategyUnavailable?: true
}

export type ManualReplayTrade = TradeRisk & {
  id: number
  takeProfit?: number
  favorableMove?: number
  lots: number
  usd?: BacktestRun['usd']
  measurement?: PaperMeasurement
  kind?: ManualReplayOrder['kind']
  comment?: string
  manualStop?: number
  manualStopTime?: number
  exit?: PaperExit
}

function rangeAfterEntry(price: number, frames: CandleFrame[], from: number, through: number) {
  let high = price, low = price
  for (let i = from; i < Math.min(frames.length, through); i++) {
    const previous = frames[i - 1]
    const [, top, bottom, close, , intervalHigh, intervalLow] = frames[i]
    high = Math.max(high, close, intervalHigh ?? (top > previous[1] ? top : close))
    low = Math.min(low, close, intervalLow ?? (bottom < previous[2] ? bottom : close))
  }
  return { open: price, high, low }
}

export function candleIndex(bars: readonly OhlcBar[], time: number) {
  let left = 0, right = bars.length
  while (left < right) {
    const middle = (left + right) >>> 1
    if (bars[middle].time < time) left = middle + 1
    else right = middle
  }
  return left
}

export type PaperPartialBar = {
  bar: OhlcBar; frame: number; frames?: CandleFrame[]; quote?: { time: number; bid: number; ask: number }
}

export function paperActiveStop(trade: ManualReplayTrade) {
  return trade.manualStop === undefined ? activeTradeStop(trade) : trade.manualStop || undefined
}

function openTrade({ id, side, entry, stop, takeProfit, lots, usd, measurement, kind, comment, limitLevels }: ManualReplayOrder): ManualReplayTrade {
  return { id, side, entry, stop, takeProfit, lots, usd, measurement, kind, comment, favorableR: 0,
    manualStop: limitLevels?.sl === 0 ? 0 : undefined }
}

function repeatedStopLock({ interval, move, lossMove }: PaperTrailRepeat, trigger: number, lock: number, best: number, epsilon: number) {
  const steps = Math.floor(Math.max(0, best - trigger + epsilon) / interval)
  if (lossMove !== undefined && lock < 0 && steps > 0) {
    // Count cash steps across breakeven before converting to a price offset.
    const fromEntry = lock / lossMove + steps
    lock = fromEntry * (fromEntry < 0 ? lossMove : move)
  } else lock += steps * move
  return Math.min(trigger + steps * interval, lock)
}

function milestoneStopLock(trail: Extract<PaperTrail, { kind: 'milestones' }>, initialLock: number | undefined,
  best: number, epsilon: number) {
  let lock = initialLock
  for (const level of trail.milestones) {
    if (level.trigger > best + epsilon) break
    lock = Math.max(lock ?? -Infinity, level.lock)
  }
  const last = trail.milestones.at(-1)
  if (trail.repeat && last && lock !== undefined && best - last.trigger + epsilon >= trail.repeat.interval)
    return repeatedStopLock(trail.repeat, last.trigger, lock, best, epsilon)
  return lock
}

function advanceTrail(trade: ManualReplayTrade, trail: PaperTrail | undefined, favorable: number, time: number, atr: number | undefined) {
  const risk = trade.stop === undefined ? 0 : Math.abs(trade.entry.price - trade.stop)
  const epsilon = Number.EPSILON * Math.max(Math.abs(trade.entry.price), Math.abs(favorable)) * 8
  const previousBest = trade.favorableMove ?? 0
  const best = Math.max(previousBest, tradePriceMove(trade, favorable))
  trade.favorableMove = best
  trade.favorableR = risk ? best / risk : undefined
  if (!trail || trade.manualStop !== undefined) return

  const previousStop = activeTradeStop(trade) ?? trade.stop
  let lock: number | undefined
  if (trail.kind === 'milestones') {
    lock = milestoneStopLock(trail, trade.stop === undefined ? undefined : tradePriceMove(trade, trade.stop), best, epsilon)
  } else {
    if (best + epsilon < trail.trigger) return
    lock = trail.lock
    if (trail.kind === 'step' && trail.repeat) lock = repeatedStopLock(trail.repeat, trail.trigger, lock, best, epsilon)
    else if (trail.kind === 'atr' && previousBest + epsilon >= trail.trigger && atr !== undefined)
      lock = Math.max(lock, best - atr * trail.multiplier)
  }
  if (lock === undefined) return
  const direction = trade.side === 'long' ? 1 : -1
  const stop = trade.entry.price + direction * lock
  if (Number.isFinite(stop) && (previousStop === undefined || (stop - previousStop) * direction > epsilon))
    (trade.stopSteps ??= []).push({ time, price: stop })
}

function applyBar(trade: ManualReplayTrade, order: ManualReplayOrder, bar: OhlcBar, frame: number, atr?: number, timedExit?: TimedExit) {
  const { side, entry, manualExit, observedExit } = order
  const { takeProfit } = trade
  const beforeSignal = (at: number | undefined) => !timedExit || at === undefined || at <= timedExit.time
  const exit = manualExit?.time === bar.time && manualExit.frame <= frame && beforeSignal(manualExit.at) ? manualExit : undefined
  if (observedExit && (observedExit.chartTime ?? observedExit.time) === bar.time &&
      observedExit.frame <= (exit?.frame ?? frame) && (beforeSignal(observedExit.at) ||
        (observedExit.reason === 'rollover' && timedExit?.reason === 'rollover'))) {
    const { time, price, reason, chartTime } = observedExit
    trade.exit = chartTime === undefined ? { time, price, reason } : { time, price, reason, chartTime }
    return
  }
  const entryCandle = bar.time === entry.time
  if (!entryCandle || entry.frame !== completedCandle) {
    const firstFrameAfterSignal = timedExit && entryCandle ? order.entryFrames?.findIndex(([offset]) => {
      const at = bar.time + offset / 1000
      return timedExit.reason === 'rollover' ? at >= timedExit.time : at > timedExit.time
    }) ?? -1 : -1
    const throughFrame = Math.min(exit?.frame ?? frame, firstFrameAfterSignal < 0 ? Infinity : firstFrameAfterSignal)
    const range = entryCandle && order.entryFrames
      ? rangeAfterEntry(entry.price, order.entryFrames, entry.frame + Number(order.kind === 'limit'), throughFrame)
      : exit?.bar ?? timedExit?.range ?? bar
    const liveStop = paperActiveStop(trade)
    const direction = side === 'long' ? 1 : -1
    const favorable = side === 'long' ? range.high : range.low
    const adverse = side === 'long' ? range.low : range.high
    const epsilon = Number.EPSILON * Math.max(Math.abs(entry.price), Math.abs(range.open)) * 8
    const stopped = (price: number) => liveStop !== undefined && (price - liveStop) * direction <= epsilon
    const targeted = (price: number) => takeProfit !== undefined && (price - takeProfit) * direction >= -epsilon
    const stopAt = (price: number): PaperExit => ({ time: bar.time, price,
      reason: trade.manualStop === undefined && trade.stopSteps?.length ? 'trailing-stop' : 'stop-loss' })
    if (stopped(range.open)) trade.exit = stopAt(range.open)
    else if (targeted(range.open)) trade.exit = { time: bar.time, price: range.open, reason: 'take-profit' }
    // Completed OHLC cannot disambiguate which intrabar level was reached first.
    else if (liveStop !== undefined && stopped(adverse)) trade.exit = stopAt(liveStop)
    else if (takeProfit !== undefined && targeted(favorable)) trade.exit = { time: bar.time, price: takeProfit, reason: 'take-profit' }
    if (trade.exit) return
    if (!exit && !timedExit && frame === completedCandle) {
      advanceTrail(trade, order.trail, favorable, bar.time, atr)
      return
    }
  }
  if (exit) trade.exit = { time: exit.time, price: exit.price, reason: 'manual' }
  else if (timedExit) trade.exit = { time: timedExit.time, price: timedExit.price, chartTime: bar.time, reason: timedExit.reason }
}

function maExitFor(order: ManualReplayOrder, barTime: number, crosses?: PaperMaCrosses) {
  const signals = crosses?.get(barTime)
  if (!signals || barTime < order.entry.time) return undefined
  const entryOffset = barTime === order.entry.time ? order.entryFrames?.[order.entry.frame - 1]?.[0] ?? Infinity : -Infinity
  const direction = order.side === 'long' ? 'down' : 'up'
  return signals.find(signal => signal.direction === direction && signal.time > barTime + entryOffset / 1000)
}

function rolloverExit({ bar, frame, frames, quote }: PaperPartialBar, side: TradeRisk['side'], cutoff?: number): TimedExit | undefined {
  if (cutoff === undefined || bar.closeOnly) return
  if (frames) {
    const index = frames.findIndex(([offset], index) => index < frame && bar.time + offset / 1000 >= cutoff)
    if (index < 0) return
    const [offset, , , price] = frames[index]
    const previous = frames[index - 1]
    return { time: bar.time + offset / 1000, price, reason: 'rollover',
      range: { open: bar.open, high: previous?.[1] ?? bar.open, low: previous?.[2] ?? bar.open } }
  }
  if (bar.time >= cutoff) return { time: bar.time, price: bar.open, reason: 'rollover',
    range: { open: bar.open, high: bar.open, low: bar.open } }
  if (quote && quote.time >= cutoff) return { time: quote.time, price: side === 'long' ? quote.bid : quote.ask, reason: 'rollover', range: bar }
}

function projectBar(trade: ManualReplayTrade, order: ManualReplayOrder, partial: PaperPartialBar, atr?: number,
  crosses?: PaperMaCrosses, cutoff?: number) {
  const { bar, frame } = partial
  const ma = maExitFor(order, bar.time, crosses)
  const rollover = rolloverExit(partial, order.side, cutoff)
  const timedExit = ma && (!rollover || ma.time < rollover.time) ? { ...ma, reason: 'ma-crossover' as const } : rollover
  applyBar(trade, order, bar, frame, atr, timedExit)
  if (trade.exit) return
  // An edit takes effect after the candle it was made on. Its earlier range
  // cannot be used to fill the new stop or target.
  for (const edit of order.levelEdits ?? []) {
    if (edit.time !== bar.time) continue
    if (edit.levels.sl !== undefined) {
      trade.manualStop = edit.levels.sl
      trade.manualStopTime = edit.time
    }
    if (edit.levels.tp !== undefined) trade.takeProfit = edit.levels.tp || undefined
  }
}

export function projectManualTick(order: ManualReplayOrder, partial: PaperPartialBar, closedTrade?: ManualReplayTrade, crosses?: PaperMaCrosses,
  cutoff?: number) {
  if (closedTrade?.exit) return closedTrade
  if (!closedTrade && (partial.bar.time !== order.entry.time || order.entry.frame > partial.frame)) return
  const trade = closedTrade ? { ...closedTrade } : openTrade(order)
  projectBar(trade, order, partial, undefined, crosses, cutoff)
  return trade
}

export function projectManualTrade(order: ManualReplayOrder, closed: readonly OhlcBar[], closedCount = closed.length,
  crosses?: PaperMaCrosses, cutoff?: number) {
  const first = candleIndex(closed, order.entry.time)
  if (first >= closedCount || closed[first]?.time !== order.entry.time) return
  const trade = openTrade(order)
  const trail = order.trail?.kind === 'atr' ? order.trail : undefined
  let atr = trail?.entryAtr
  for (let index = first; index < closedCount && !trade.exit; index++) {
    const bar = closed[index]
    if (trail && atr !== undefined && (index > first || order.entry.frame !== completedCandle)) {
      const previousClose = closed[index - 1]?.close ?? bar.open
      const range = Math.max(bar.high - bar.low, Math.abs(bar.high - previousClose), Math.abs(bar.low - previousClose))
      atr = (atr * (trail.period - 1) + range) / trail.period
    }
    projectBar(trade, order, { bar, frame: completedCandle }, atr, crosses, cutoff)
  }
  return trade
}
