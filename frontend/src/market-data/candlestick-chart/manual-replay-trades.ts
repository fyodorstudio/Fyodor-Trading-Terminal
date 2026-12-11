import { activeTradeStop, advanceAtrTrail, type AtrTrailSettings, type TradeRisk } from '../../backtest/trade-risk'
import type { BacktestRun } from '../../backtest/backtest-run'
import type { OhlcBar } from '../contracts/OhlcBar'
import type { CandleFrame } from './replay-candle-frames'

export type ReplayTradeMoment = { time: number; price: number; frame: number }
export const completedCandle = Infinity

export type ManualReplayOrder = {
  id: number
  side: TradeRisk['side']
  entry: ReplayTradeMoment
  entryFrames?: CandleFrame[]
  stop: number
  lots: number
  usd?: BacktestRun['usd']
  settings: AtrTrailSettings
  manualExit?: ReplayTradeMoment & { bar?: OhlcBar }
}

export type ManualReplayTrade = TradeRisk & {
  id: number
  stop: number
  lots: number
  usd?: BacktestRun['usd']
  exit?: { time: number; price: number; reason: 'manual' | 'atr-stop' | 'atr-trail' }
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

function candleIndex(bars: readonly OhlcBar[], time: number) {
  let left = 0, right = bars.length
  while (left < right) {
    const middle = (left + right) >>> 1
    if (bars[middle].time < time) left = middle + 1
    else right = middle
  }
  return left
}

type PartialBar = { bar: OhlcBar; frame: number }

function openTrade({ id, side, entry, stop, lots, usd }: ManualReplayOrder): ManualReplayTrade {
  return { id, side, entry, stop, lots, usd, favorableR: 0 }
}

function applyBar(trade: ManualReplayTrade, order: ManualReplayOrder, bar: OhlcBar, frame: number) {
  const { side, entry, manualExit } = order
  const exit = manualExit?.time === bar.time && manualExit.frame <= frame ? manualExit : undefined
  const entryCandle = bar.time === entry.time
  if (!entryCandle || entry.frame !== completedCandle) {
    const range = entryCandle && order.entryFrames
      ? rangeAfterEntry(entry.price, order.entryFrames, entry.frame, exit?.frame ?? frame) : exit?.bar ?? bar
    const liveStop = activeTradeStop(trade) ?? trade.stop
    const gapThrough = side === 'long' ? range.open <= liveStop : range.open >= liveStop
    if (gapThrough || (side === 'long' ? range.low <= liveStop : range.high >= liveStop)) {
      trade.exit = { time: bar.time, price: gapThrough ? range.open : liveStop, reason: trade.stopSteps?.length ? 'atr-trail' : 'atr-stop' }
      return
    }
    if (!exit && frame === completedCandle) advanceAtrTrail(trade, side === 'long' ? range.high : range.low, bar.time, order.settings)
  }
  if (exit) trade.exit = { time: exit.time, price: exit.price, reason: 'manual' }
}

export function projectManualTick(order: ManualReplayOrder, partial: PartialBar, closedTrade?: ManualReplayTrade) {
  if (closedTrade?.exit) return closedTrade
  if (!closedTrade && (partial.bar.time !== order.entry.time || order.entry.frame > partial.frame)) return
  const trade = closedTrade ? { ...closedTrade } : openTrade(order)
  applyBar(trade, order, partial.bar, partial.frame)
  return trade
}

export function projectManualTrade(order: ManualReplayOrder, closed: readonly OhlcBar[], closedCount = closed.length) {
  const first = candleIndex(closed, order.entry.time)
  if (first >= closedCount || closed[first]?.time !== order.entry.time) return
  const trade = openTrade(order)
  for (let index = first; index < closedCount && !trade.exit; index++) applyBar(trade, order, closed[index], completedCandle)
  return trade
}
