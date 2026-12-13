import type { BacktestRun } from '../../backtest/backtest-run'
import type { OhlcBar } from '../contracts/OhlcBar'
import type { PaperExperiment } from './paper-experiment-two'
import { candleIndex, completedCandle, type ManualReplayOrder, type PaperLevels, type PaperPartialBar, type ReplayTradeMoment } from './manual-replay-trades'
import type { CandleFrame } from './replay-candle-frames'

export type PaperLimitTerms = { time: number; price: number; levels: PaperLevels }
export type PaperLimit = {
  id: number
  side: ManualReplayOrder['side']
  lots: number
  usd?: BacktestRun['usd']
  comment: string
  experiment?: PaperExperiment
  terms: PaperLimitTerms[]
  cancelledAt?: number
  filled?: ManualReplayOrder
}

export type WorkingPaperLimit = Pick<PaperLimit, 'id' | 'side' | 'lots' | 'comment' | 'usd'> & PaperLimitTerms

export function limitTermsAt(limit: PaperLimit, time: number) {
  if (limit.cancelledAt !== undefined && time >= limit.cancelledAt) return undefined
  return limit.terms.findLast(terms => terms.time <= time)
}

export function findPaperLimitFill(limit: PaperLimit, closed: readonly OhlcBar[], count: number, partial?: PaperPartialBar) {
  const placed = limit.terms[0].time
  const touches = (price: number, low: number, high: number) => limit.side === 'long' ? low <= price : high >= price
  const fillAt = (terms: PaperLimitTerms, time: number, frame: number, frames?: CandleFrame[]) => {
    const entry: ReplayTradeMoment = { time, price: terms.price, frame }
    return { terms, entry, frames }
  }
  for (let index = candleIndex(closed, placed); index < count; index++) {
    const bar = closed[index]
    if (limit.cancelledAt !== undefined && bar.time >= limit.cancelledAt) return undefined
    // Submitted and amended after observing the current candle. A historical
    // high or low on that candle cannot execute the newly entered terms.
    const terms = limitTermsAt(limit, bar.time)
    if (terms && terms.time < bar.time && !bar.closeOnly && touches(terms.price, bar.low, bar.high)) return fillAt(terms, bar.time, completedCandle)
  }
  const frames = partial?.frames
  if (!partial || !frames) return undefined
  const terms = limitTermsAt(limit, partial.bar.time)
  if (!terms || terms.time === partial.bar.time || !touches(terms.price, partial.bar.low, partial.bar.high)) return undefined
  const index = frames.findIndex((frame, index) => index <= partial.frame && touches(terms.price, frame[2], frame[1]))
  return index < 0 ? undefined : fillAt(terms, partial.bar.time, index, frames)
}
