import type { ChartClockScope } from '../appearance/time-display/chart-clock'
import type { ChartTimeframe } from '../market-data/contracts/ChartTimeframe'
import { marketStructureSignalOptions } from '../market-data/indicators/market-structure/market-structure-preferences'
import { backtestProfitR, defaultBacktestSettings, type BacktestSettings, type BacktestTrade,
  type InternalBreakAction, type runMarketStructureBacktest } from './market-structure-backtest'
import { tradePriceMove, type TradeRisk } from './trade-risk'

export const backtestRuleLabels = {
  enterBreakout: 'Entry at confirmed breakout',
  useEfficiencyFilter: 'Efficiency Ratio filter',
  enterSweep: 'Entry at sweep',
  sweepSafeguard: 'Safeguard',
  enterRejection: 'Entry at rejection',
  exitOppositeBreakout: 'Exit on opposite confirmed breakout',
  exitFailedBreakouts: 'Exit after failed breaks',
  useAtrStop: 'Exit at ATR stop',
  useTakeProfit: 'Take profit at R',
  useAtrStepTrail: 'ATR step trailing stop',
} as const

export const internalBreakActionLabels = {
  enter: 'Enter immediately',
  ignore: 'Ignore',
  wait: 'Wait for older break',
} satisfies Record<InternalBreakAction, string>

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
export const backtestUsdFormatter = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

export function readBacktestRuns(): BacktestRun[] {
  try {
    const runs: BacktestRun[] = []
    const storage = window.localStorage
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index)
      if (!key?.startsWith(storagePrefix)) continue
      try {
        const run = JSON.parse(storage.getItem(key) ?? 'null') as
          (Omit<BacktestRun, 'settings'> & { settings: Partial<BacktestSettings> & { ignoreInternalBreaks?: boolean } }) | null
        if (run?.id && run.settings && run.clock && Array.isArray(run.result?.trades)) {
          // Older runs used single prices and three closes by default.
          const signalOptions = marketStructureSignalOptions({ ...run.settings,
            rejectionMode: run.settings.rejectionMode ?? ((run.settings.rejectionWindow ?? 0) > 0 ? 'atr' : 'off'),
          })
          const { ignoreInternalBreaks, internalBreakAction, ...settings } = run.settings
          const action = internalBreakAction === 'enter' || internalBreakAction === 'ignore' || internalBreakAction === 'wait'
            ? internalBreakAction : ignoreInternalBreaks === true ? 'ignore' : defaultBacktestSettings.internalBreakAction
          runs.push({ ...run, settings: { ...defaultBacktestSettings, confirmationCloses: 3, zoneTolerancePercent: 0,
            ...settings, ...signalOptions, internalBreakAction: action } })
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

export function clearBacktestRuns() {
  const storage = window.localStorage
  for (let index = storage.length - 1; index >= 0; index--) {
    const key = storage.key(index)
    if (key?.startsWith(storagePrefix)) storage.removeItem(key)
  }
}

export function backtestProfitUsd(run: Pick<BacktestRun, 'usd' | 'lots'>, trade: TradeRisk & { exit?: { price: number } }, markPrice?: number) {
  const price = trade.exit?.price ?? markPrice
  if (!run.usd || !run.lots || price === undefined) return undefined
  const move = tradePriceMove(trade, price)
  const result = move / run.usd.step * (move >= 0 ? run.usd.profit : run.usd.loss) * run.lots
  return Number.isFinite(result) ? result : undefined
}

export function realizedBacktestR(trade: BacktestTrade) {
  if (!trade.exit) return undefined
  const { price, profitR } = trade.exit
  return profitR !== undefined && Number.isFinite(profitR) ? profitR : backtestProfitR(trade, price)
}

export function summarizeBacktest(run: Pick<BacktestRun, 'usd' | 'lots'>, trades: BacktestTrade[]) {
  let wins = 0, losses = 0, flat = 0, open = 0
  let totalR: number | undefined = 0
  let totalUsd: number | undefined = 0
  for (const trade of trades) {
    if (!trade.exit) {
      open++
      continue
    }
    const move = tradePriceMove(trade, trade.exit.price)
    if (move > 0) wins++
    else if (move < 0) losses++
    else flat++
    const realizedR = realizedBacktestR(trade)
    const realizedUsd = backtestProfitUsd(run, trade)
    totalR = totalR !== undefined && realizedR !== undefined ? totalR + realizedR : undefined
    totalUsd = totalUsd !== undefined && realizedUsd !== undefined ? totalUsd + realizedUsd : undefined
  }
  const closed = wins + losses + flat
  return { wins, losses, flat, closed, open, totalR, totalUsd, winRate: closed ? wins / closed : undefined }
}
