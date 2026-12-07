import type { ChartClockScope } from '../appearance/time-display/chart-clock'
import type { ChartTimeframe } from '../market-data/contracts/ChartTimeframe'
import { defaultBacktestSettings, type BacktestSettings, type BacktestTrade, type runMarketStructureBacktest } from './market-structure-backtest'

export type BacktestInstrument = { symbol: string; timeframe: ChartTimeframe; precision: number; clock: ChartClockScope }
export type BacktestRun = BacktestInstrument & {
  id: string
  createdAt: number
  start: number
  end: number
  settings: BacktestSettings
  lots?: number
  lastPrice?: number
  usd?: { step: number; profit: number; loss: number }
  result: ReturnType<typeof runMarketStructureBacktest>
}

const storagePrefix = 'fyodor.backtest.ms.v1.'

export function readBacktestRuns(): BacktestRun[] {
  try {
    const runs: BacktestRun[] = []
    const storage = window.localStorage
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index)
      if (!key?.startsWith(storagePrefix)) continue
      try {
        const run = JSON.parse(storage.getItem(key) ?? 'null') as BacktestRun | null
        if (run?.id && run.settings && run.clock && Array.isArray(run.result?.trades)) {
          runs.push({ ...run, settings: { ...defaultBacktestSettings, ...run.settings } })
        }
      } catch {
        // A damaged record should not prevent loading other runs.
      }
    }
    return runs.sort((a, b) => b.createdAt - a.createdAt)
  } catch {
    return []
  }
}

export function saveBacktestRun(run: BacktestRun) {
  window.localStorage.setItem(`${storagePrefix}${run.id}`, JSON.stringify(run))
}

export function backtestProfitUsd(run: BacktestRun, trade: BacktestTrade, markPrice: number | undefined) {
  const price = trade.exit?.price ?? markPrice
  if (!run.usd || !run.lots || price === undefined) return undefined
  const move = (price - trade.entry.price) * (trade.side === 'long' ? 1 : -1)
  return move / run.usd.step * (move >= 0 ? run.usd.profit : run.usd.loss) * run.lots
}
