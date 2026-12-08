import type { OhlcBar } from '../market-data/contracts/OhlcBar'
import type { BacktestRun } from './backtest-run'
import { activeBacktestStop, backtestTakeProfitReached } from './market-structure-backtest'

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
    const lastStep = trade.stopSteps?.at(-1)
    const stopSteps = lastStep && lastStep.time > completedThrough
      ? trade.stopSteps?.filter(step => step.time <= completedThrough) : trade.stopSteps
    const stop = activeBacktestStop({ stop: trade.stop, stopSteps })
    const hitStop = partial && stop !== undefined && (trade.side === 'long' ? partial.low <= stop : partial.high >= stop)
    const hitTarget = partial && backtestTakeProfitReached(trade, trade.side === 'long' ? partial.high : partial.low)
    const visibleExit = exit && (exit.time <= completedThrough ||
      (exit.time === partial?.time && (exit.reason === 'atr-stop' ? hitStop : exit.reason === 'take-profit' ? hitTarget : true))) ? exit : undefined
    const favorableR = visibleExit ? trade.favorableR : undefined
    return stopSteps === trade.stopSteps && visibleExit === exit && favorableR === trade.favorableR
      ? trade : { ...trade, stopSteps, exit: visibleExit, favorableR }
  })
  return { trades }
}
