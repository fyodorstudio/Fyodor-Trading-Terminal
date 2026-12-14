import { backtestProfitUsd, backtestUsdFormatter } from '../../backtest/backtest-run'
import { tradePriceMove } from '../../backtest/trade-risk'
import type { ManualReplayTrade } from './manual-replay-trades'

const decimal = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, signDisplay: 'exceptZero' })

export const formatPaperCents = (usd: number) => `${decimal.format(usd * 100)} CNT`

export function formatPaperChartMove(trade: ManualReplayTrade, price: number, field: 'stop' | 'target' | 'rung') {
  const { measurement } = trade
  if (!measurement) return ''
  const unit = field === 'target' ? measurement.targetUnit : measurement.stopUnit
  if (unit === 'usd' || unit === 'cnt') {
    // Use the estimate at this level even when the trade has already exited.
    const cash = backtestProfitUsd(trade, { entry: trade.entry, side: trade.side }, price)
    if (cash === undefined) return `${unit.toUpperCase()} unavailable`
    if (unit === 'cnt') return formatPaperCents(cash)
    return `${cash > 0 ? '+' : ''}${backtestUsdFormatter.format(cash)}`
  }
  const divisor = unit === 'atr' ? measurement.atr : measurement.pip
  if (divisor <= 0) return ''
  return `${decimal.format(tradePriceMove(trade, price) / divisor)} ${unit === 'atr' ? '× ATR' : 'pips'}`
}
