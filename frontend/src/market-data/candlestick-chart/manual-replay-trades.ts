import { activeTradeStop, tradePriceMove, type TradeRisk } from '../../backtest/trade-risk'
import type { BacktestRun } from '../../backtest/backtest-run'
import type { OhlcBar } from '../contracts/OhlcBar'
import type { PaperMaCrosses, PaperMaExit, PaperMaRule, PaperMeasurement, PaperTrail, PaperTrailRepeat } from './paper-strategy'
import type { CandleFrame } from './replay-candle-frames'
import type { TradeMilestone } from '../../entry-trade/contracts/entry-trade-types'

export type ReplayTradeMoment = { time: number; price: number; frame: number }
export const completedCandle = Infinity
type PaperExit = { time: number; price: number; chartTime?: number;
  reason: 'manual' | 'stop-loss' | 'trailing-stop' | 'take-profit' | 'ma-crossover' | 'rollover' }
type TimedExit = Pick<PaperExit, 'time' | 'price'> & { reason: 'ma-crossover' | 'rollover'; range?: PaperMaExit['range'] }
export type PaperLevels = { sl?: number; tp?: number }
export type PaperTrailStep = { kind: 'milestone'; index: number } | { kind: 'repeat'; count: number }
export type PaperLadderField = 'max-stop' | 'max-target' | PaperTrailStep
export type PaperLevelUnits = Pick<PaperMeasurement, 'stopUnit' | 'targetUnit'>
export type PaperLevelEdit = { time: number; frame?: number; frames?: CandleFrame[]; levels: PaperLevels; units?: PaperLevelUnits;
  strategy?: { maxStop?: number; activeStop?: number; trail?: PaperTrail; mark: number } }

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

export type ManualReplayTrade = Omit<TradeRisk, 'stopSteps'> & {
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
  maxStop?: number
  trail?: PaperTrail
  stopSteps?: (NonNullable<TradeRisk['stopSteps']>[number] & { rule?: PaperTrailStep; base?: true })[]
  lockedStop?: { price: number; rule: PaperTrailStep }
  trailAfter?: number
  pendingMilestones?: TradeMilestone[]
  exit?: PaperExit
}

function rangeAfterEntry(price: number, frames: CandleFrame[], from: number, through: number) {
  let high = price, low = price
  for (let i = from; i < Math.min(frames.length, through); i++) {
    const previous = frames[i - 1]
    const [, top, bottom, close, , intervalHigh, intervalLow] = frames[i]
    high = Math.max(high, close, intervalHigh ?? (top > (previous?.[1] ?? price) ? top : close))
    low = Math.min(low, close, intervalLow ?? (bottom < (previous?.[2] ?? price) ? bottom : close))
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

export function paperMilestoneGuides(trade: ManualReplayTrade): TradeMilestone[] {
  if (trade.exit || !trade.trail) return []
  const direction = trade.side === 'long' ? 1 : -1
  let start = trade.entry.price
  return trade.trail.milestones.map((rule, index) => {
    const trigger = trade.entry.price + direction * rule.trigger
    const stop = trade.entry.price + direction * rule.lock
    const guide = { index: index + 1, trigger, stop, start,
      pending: rule.trigger > (trade.favorableMove ?? 0) + Math.abs(trade.entry.price) * 2e-15 }
    start = trigger
    return guide
  }).filter(level => level.trigger > 0 && level.stop > 0)
}

function openTrade({ id, side, entry, stop, takeProfit, lots, usd, measurement, kind, comment, limitLevels, trail }: ManualReplayOrder): ManualReplayTrade {
  return { id, side, entry, stop, maxStop: stop, takeProfit, lots, usd, measurement, kind, comment, trail, favorableR: 0,
    manualStop: limitLevels?.sl === 0 ? 0 : undefined }
}

function repeatedStopLock({ interval, move, lossMove }: PaperTrailRepeat, trigger: number, lock: number, steps: number) {
  if (lock < 0 && steps > 0) {
    // Count cash steps across breakeven before converting to a price offset.
    const fromEntry = lock / lossMove + steps
    lock = fromEntry * (fromEntry < 0 ? lossMove : move)
  } else lock += steps * move
  return Math.min(trigger + steps * interval, lock)
}

function milestoneStopLock(trail: PaperTrail, initialLock: number, best: number, epsilon: number, after = -Infinity) {
  let lock = initialLock, rule: PaperTrailStep | undefined
  for (const [index, level] of trail.milestones.entries()) {
    if (level.trigger > best + epsilon) break
    if (level.trigger > after + epsilon && level.lock > lock) {
      lock = level.lock
      rule = { kind: 'milestone', index }
    }
  }
  const last = trail.milestones.at(-1)
  if (trail.repeat && last && best - last.trigger + epsilon >= trail.repeat.interval) {
    const count = Math.floor((best - last.trigger + epsilon) / trail.repeat.interval)
    if (last.trigger + count * trail.repeat.interval > after + epsilon) {
      // Preserve the configured repeat progression even if a manual stop supersedes earlier steps.
      const repeatBase = after === -Infinity ? lock : milestoneStopLock({ milestones: trail.milestones }, -Infinity, last.trigger, epsilon).lock
      const repeatLock = repeatedStopLock(trail.repeat, last.trigger, repeatBase, count)
      if (repeatLock > lock) return { lock: repeatLock, rule: { kind: 'repeat', count } as const }
    }
  }
  return { lock, rule }
}

function appendStop(trade: ManualReplayTrade, step: NonNullable<ManualReplayTrade['stopSteps']>[number]) {
  const steps = trade.stopSteps ?? []
  trade.stopSteps = [...(steps.at(-1)?.time === step.time ? steps.slice(0, -1) : steps), step]
  if (step.rule) trade.lockedStop = { price: step.price, rule: step.rule }
}

function trailCandidate(trade: ManualReplayTrade, best: number, epsilon: number) {
  if (!trade.trail || trade.manualStop !== undefined) return
  const { entry, side, maxStop } = trade
  const baseline = maxStop === undefined ? -Infinity : tradePriceMove(trade, maxStop)
  const { lock, rule } = milestoneStopLock(trade.trail, baseline, best, epsilon, trade.trailAfter)
  const price = entry.price + (side === 'long' ? lock : -lock)
  const previous = paperActiveStop(trade)
  if (Number.isFinite(price) && price > 0 && (previous === undefined || lock > tradePriceMove(trade, previous) + epsilon))
    return { price, rule }
}

function advanceTrail(trade: ManualReplayTrade, favorable: number, time: number) {
  const risk = trade.stop === undefined ? 0 : Math.abs(trade.entry.price - trade.stop)
  const epsilon = Number.EPSILON * Math.max(Math.abs(trade.entry.price), Math.abs(favorable)) * 8
  const best = Math.max(trade.favorableMove ?? 0, tradePriceMove(trade, favorable))
  trade.favorableMove = best
  trade.favorableR = risk ? best / risk : undefined
  const step = trailCandidate(trade, best, epsilon)
  if (step) appendStop(trade, { time, ...step })
}

export function applyPaperLevelEdit(trade: ManualReplayTrade, { time, levels, strategy, units }: PaperLevelEdit) {
  if (units && trade.measurement) trade.measurement = { ...trade.measurement, ...units }
  if (levels.sl !== undefined) {
    trade.manualStop = levels.sl
    trade.manualStopTime = time
  }
  if (levels.tp !== undefined) trade.takeProfit = levels.tp || undefined
  if (!strategy) return
  if (strategy.activeStop !== undefined) {
    trade.maxStop = strategy.activeStop
    trade.manualStop = undefined
    trade.manualStopTime = undefined
    trade.lockedStop = undefined
    trade.trailAfter = trade.favorableMove ?? 0
    appendStop(trade, { time, price: strategy.activeStop, base: true })
  }
  if (strategy.maxStop !== undefined) {
    const previous = activeTradeStop(trade)
    trade.maxStop = strategy.maxStop
    const locked = trade.lockedStop
    const stop = locked && tradePriceMove(trade, locked.price) > tradePriceMove(trade, strategy.maxStop)
      ? locked : { price: strategy.maxStop, base: true as const }
    if (stop.price !== previous) appendStop(trade, { time, ...stop })
  }
  if (strategy.trail) trade.trail = strategy.trail
  const stop = trailCandidate(trade, trade.favorableMove ?? 0, 0)
  if (stop && tradePriceMove(trade, stop.price) < tradePriceMove(trade, strategy.mark)) appendStop(trade, { time, ...stop })
}

export function paperLadderEdit(trade: ManualReplayTrade, field: PaperLadderField, price: number,
  mark: number, time: number, frame: number): PaperLevelEdit | undefined {
  if (trade.exit || !Number.isFinite(price) || price <= 0) return
  const move = tradePriceMove(trade, price)
  const markMove = tradePriceMove(trade, mark)
  const tolerance = Number.EPSILON * Math.max(price, trade.entry.price) * 8
  const edit: PaperLevelEdit = { time, frame, levels: {} }
  if (field === 'max-target') return move > markMove ? { ...edit, levels: { tp: price } } : undefined
  if (field === 'max-stop') return move < markMove ? { ...edit, strategy: { activeStop: price, mark } } : undefined
  const trail = trade.trail
  if (!trail) return
  if (field.kind === 'milestone') {
    const milestone = trail.milestones[field.index]
    if (!milestone || move > milestone.trigger + tolerance) return
    const milestones = trail.milestones.map((level, i) => i === field.index ? { ...level, lock: Math.min(move, level.trigger) } : level)
    return { ...edit, strategy: { mark, trail: { ...trail, milestones } } }
  }
  const { repeat } = trail
  const last = trail.milestones.at(-1)
  if (!repeat || !last || move > last.trigger + field.count * repeat.interval + tolerance) return
  const start = milestoneStopLock({ milestones: trail.milestones },
    trade.maxStop === undefined ? -Infinity : tradePriceMove(trade, trade.maxStop), last.trigger, 0).lock
  const ratio = repeat.lossMove / repeat.move
  const toGainDistance = (distance: number) => distance < 0 ? distance / ratio : distance
  const step = (toGainDistance(move) - toGainDistance(start)) / field.count
  if (!(step > 0)) return
  return { ...edit, strategy: { mark, trail: { ...trail, repeat: { ...repeat, move: step, lossMove: step * ratio } } } }
}

function checkLevels(trade: ManualReplayTrade, range: Pick<OhlcBar, 'open' | 'high' | 'low'>, time: number) {
  const { side, takeProfit } = trade
  const liveStop = paperActiveStop(trade)
  const direction = side === 'long' ? 1 : -1
  const favorable = side === 'long' ? range.high : range.low
  const adverse = side === 'long' ? range.low : range.high
  const epsilon = Number.EPSILON * Math.max(Math.abs(trade.entry.price), Math.abs(range.open)) * 8
  const stopped = (price: number) => liveStop !== undefined && (price - liveStop) * direction <= epsilon
  const targeted = (price: number) => takeProfit !== undefined && (price - takeProfit) * direction >= -epsilon
  const stopAt = (price: number): PaperExit => ({ time, price,
    reason: trade.manualStop === undefined && trade.stopSteps?.at(-1)?.rule ? 'trailing-stop' : 'stop-loss' })
  if (stopped(range.open)) trade.exit = stopAt(range.open)
  else if (targeted(range.open)) trade.exit = { time, price: range.open, reason: 'take-profit' }
  // Completed OHLC cannot disambiguate which intrabar level was reached first.
  else if (liveStop !== undefined && stopped(adverse)) trade.exit = stopAt(liveStop)
  else if (takeProfit !== undefined && targeted(favorable)) trade.exit = { time, price: takeProfit, reason: 'take-profit' }
  return favorable
}

function applyBar(trade: ManualReplayTrade, order: ManualReplayOrder, bar: OhlcBar, frame: number, timedExit?: TimedExit) {
  const { entry, manualExit, observedExit } = order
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
    const favorable = checkLevels(trade, range, bar.time)
    if (trade.exit) return
    if (!exit && !timedExit && frame === completedCandle) {
      advanceTrail(trade, favorable, bar.time)
      return
    }
  }
  if (exit) trade.exit = { time: exit.time, price: exit.price, reason: 'manual' }
  else if (timedExit) trade.exit = { time: timedExit.time, price: timedExit.price, chartTime: bar.time, reason: timedExit.reason }
}

function projectEditedTicks(trade: ManualReplayTrade, order: ManualReplayOrder, { bar, frame }: PaperPartialBar,
  frames: CandleFrame[], edits: PaperLevelEdit[], timedExit?: TimedExit) {
  const { entry, manualExit, observedExit } = order
  const entering = entry.time === bar.time
  const startFrame = entering ? entry.frame + Number(order.kind === 'limit') : 0
  const startPrice = entering ? entry.price : bar.open
  const manual = manualExit?.time === bar.time && manualExit.frame <= frame &&
    (!timedExit || manualExit.at === undefined || manualExit.at <= timedExit.time) ? manualExit : undefined
  const observed = observedExit && (observedExit.chartTime ?? observedExit.time) === bar.time && observedExit.frame <= (manual?.frame ?? frame) &&
    (!timedExit || observedExit.at === undefined || observedExit.at <= timedExit.time || observedExit.reason === timedExit.reason)
    ? observedExit : undefined
  const signalIndex = timedExit ? frames.findIndex(([offset]) => {
    const at = bar.time + offset / 1000
    return timedExit.reason === 'rollover' ? at >= timedExit.time : at > timedExit.time
  }) : -1
  const end = Math.min(frame, frames.length, observed?.frame ?? manual?.frame ?? Infinity, signalIndex < 0 ? Infinity : signalIndex)
  let from = startFrame, open = startPrice
  for (const edit of edits) {
    const at = edit.frame ?? frame
    if (!edit.frames || at > end) continue
    if (from < at) checkLevels(trade, rangeAfterEntry(open, frames, from, at), bar.time)
    if (trade.exit) return
    if (at === end && (observed || manual || timedExit)) break
    from = Math.max(from, at)
    open = frames[from - 1]?.[3] ?? startPrice
    applyPaperLevelEdit(trade, edit)
  }
  if (observed) {
    const { time, price, reason, chartTime } = observed
    trade.exit = { time, price, reason, chartTime }
  } else {
    // The shared candle ranges can straddle the edit. Only feed later frames to the new levels.
    if (from < end) checkLevels(trade, rangeAfterEntry(open, frames, from, end), bar.time)
    if (trade.exit) return
    if (manual) trade.exit = { time: manual.time, price: manual.price, reason: 'manual' }
    else if (timedExit) trade.exit = { time: timedExit.time, price: timedExit.price, chartTime: bar.time, reason: timedExit.reason }
    else if (frame === completedCandle) {
      const range = rangeAfterEntry(startPrice, frames, startFrame, end)
      advanceTrail(trade, order.side === 'long' ? range.high : range.low, bar.time)
    }
  }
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

function projectBar(trade: ManualReplayTrade, order: ManualReplayOrder, partial: PaperPartialBar,
  crosses?: PaperMaCrosses, cutoff?: number) {
  const { bar, frame } = partial
  const ma = maExitFor(order, bar.time, crosses)
  const edits = order.levelEdits?.filter(edit => edit.time === bar.time && (edit.frame ?? 0) <= frame) ?? []
  const editedFrames = edits.find(edit => edit.frames)?.frames
  const rollover = rolloverExit(editedFrames ? { ...partial, frames: editedFrames } : partial, order.side, cutoff)
  const timedExit = ma && (!rollover || ma.time < rollover.time) ? { ...ma, reason: 'ma-crossover' as const } : rollover
  if (editedFrames) projectEditedTicks(trade, order, partial, editedFrames, edits, timedExit)
  else applyBar(trade, order, bar, frame, timedExit)
  if (trade.exit) return
  // An edit takes effect after the candle it was made on. Its earlier range
  // cannot be used to fill the new stop or target.
  for (const edit of edits) if (!edit.frames) applyPaperLevelEdit(trade, edit)
}

export function projectManualTick(order: ManualReplayOrder, partial: PaperPartialBar, closedTrade?: ManualReplayTrade, crosses?: PaperMaCrosses,
  cutoff?: number) {
  if (closedTrade?.exit) return closedTrade
  if (!closedTrade && (partial.bar.time !== order.entry.time || order.entry.frame > partial.frame)) return
  const trade = closedTrade ? { ...closedTrade } : openTrade(order)
  projectBar(trade, order, partial, crosses, cutoff)
  return trade
}

export function projectManualTrade(order: ManualReplayOrder, closed: readonly OhlcBar[], closedCount = closed.length,
  crosses?: PaperMaCrosses, cutoff?: number) {
  const first = candleIndex(closed, order.entry.time)
  if (first >= closedCount || closed[first]?.time !== order.entry.time) return
  const trade = openTrade(order)
  for (let index = first; index < closedCount && !trade.exit; index++)
    projectBar(trade, order, { bar: closed[index], frame: completedCandle }, crosses, cutoff)
  return trade
}
