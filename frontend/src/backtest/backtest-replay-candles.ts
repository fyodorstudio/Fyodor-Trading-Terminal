import type { OhlcBar } from '../market-data/contracts/OhlcBar'
import type { BacktestRun } from './backtest-run'

export type CandleFrame = [offsetMs: number, high: number, low: number, close: number, updates: number]
export type CandleReplay = { open?: number; frames: CandleFrame[] }

export function matchingCandleFrames(recorded: OhlcBar, sample: CandleReplay, precision: number): CandleFrame[] {
  const last = sample.frames.at(-1)
  if (!last || sample.open === undefined) return []
  const samePrice = (a: number, b: number) => Math.abs(a - b) <= 0.5 * 10 ** -precision
  return samePrice(recorded.open, sample.open) && samePrice(recorded.high, last[1]) &&
    samePrice(recorded.low, last[2]) && samePrice(recorded.close, last[3]) ? sample.frames : []
}

export function visibleBacktestResult(result: BacktestRun['result'], completedThrough: number, partial?: OhlcBar): BacktestRun['result'] {
  const latestTime = partial?.time ?? completedThrough
  const trades = result.trades.filter(trade => trade.entry.time <= latestTime).map(trade => {
    const { exit } = trade
    if (!exit || exit.time <= completedThrough) return trade
    if (partial && exit.time === partial.time && (exit.reason !== 'atr-stop' ||
      (trade.side === 'long' ? partial.low <= trade.stop : partial.high >= trade.stop))) return trade
    return { ...trade, exit: undefined }
  })
  return { trades }
}
