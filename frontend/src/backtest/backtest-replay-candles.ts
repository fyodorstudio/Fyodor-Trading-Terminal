import type { OhlcBar } from '../market-data/contracts/OhlcBar'
import type { BacktestRun } from './backtest-run'
import { backtestTakeProfitReached } from './market-structure-backtest'
import { activeTradeStop } from './trade-risk'

export function visibleBacktestResult(result: BacktestRun['result'], completedThrough: number, partial?: OhlcBar): BacktestRun['result'] {
  const latestTime = partial?.time ?? completedThrough
  const trades = result.trades.filter(trade => trade.entry.time <= latestTime).map(trade => {
    const { exit } = trade
    const lastStep = trade.stopSteps?.at(-1)
    const stopSteps = lastStep && lastStep.time > completedThrough
      ? trade.stopSteps?.filter(step => step.time <= completedThrough) : trade.stopSteps
    const stop = activeTradeStop({ stop: trade.stop, stopSteps })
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
