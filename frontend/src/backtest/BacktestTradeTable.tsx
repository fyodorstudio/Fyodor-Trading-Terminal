import type { ReactNode } from 'react'
import { useTradeColumns } from '../workspace-docking/bottom-dock/useTradeColumns'
import { backtestProfitUsd, backtestUsdFormatter, realizedBacktestR, type BacktestRun } from './backtest-run'
import type { BacktestTrade } from './market-structure-backtest'
import { activeTradeStop } from './trade-risk'

const tradeColumns = [
  ['side', 'Side'], ['entryReason', 'Entry reason'], ['entrySignal', 'Entry signal'], ['entryFill', 'Entry fill'],
  ['entryPrice', 'Entry price'], ['stop', 'Stop'], ['exitSignal', 'Exit signal'], ['exitFill', 'Exit fill'],
  ['exitPrice', 'Exit price'], ['exitReason', 'Exit reason'], ['r', 'R'], ['profitUsd', 'P/L USD'],
] as const
type Column = typeof tradeColumns[number][0]
export function BacktestTradeTable({ run, result, markPrice, formatTime, canJump, onJumpToEntry }: {
  run: BacktestRun; result: BacktestRun['result']; markPrice?: number; formatTime: (time: number) => string
  canJump: boolean; onJumpToEntry: (run: BacktestRun, entry: BacktestTrade['entry']) => void
}) {
  const { columns, hidden, header, picker } = useTradeColumns(tradeColumns, 'fyodor.backtest.hidden-columns.v1', {
    profitUsd: 'Gross estimate using saved broker USD tick values',
  })

  const price = (value: number) => value.toFixed(run.precision)
  const exitLabels = {
    'opposite-break': 'Opposite breakout',
    'safeguard-internal-break': 'Safeguard internal break',
    'three-failures': '3 failed breakouts',
    'failed-breakouts': `${run.settings.failedBreakoutLimit} failed ${run.settings.failedBreakoutLimit === 1 ? 'breakout' : 'breakouts'}`,
    'atr-stop': 'ATR stop',
    'take-profit': 'Take profit',
  }
  return <>
    <table aria-label="Backtest trades">
      {header()}
      <tbody>{result.trades.map(trade => {
        const { entry, side, exit } = trade
        const stop = activeTradeStop(trade)
        const pending = exit ? undefined : result.pendingExits ? result.pendingExits[entry.time] : result.pendingExit
        const exitSignal = exit?.signalTime ?? pending?.signalTime
        const steppedExit = exit?.reason === 'atr-stop' && Boolean(trade.stopSteps?.length)
        const profit = backtestProfitUsd(run, trade, markPrice)
        const jump = () => onJumpToEntry(run, entry)
        const keyboardRow = canJump && hidden.has('entryFill')
        const cells: Record<Column, ReactNode> = {
          side: side === 'long' ? 'Long' : 'Short',
          entryReason: entry.reason === 'sweep' ? 'Sweep' : entry.reason === 'rejection' ? 'Level rejection' : 'Confirmed breakout',
          entrySignal: formatTime(entry.signalTime),
          entryFill: <button type="button" className="backtest-entry-link" disabled={!canJump} title="Go to entry on chart"
            onClick={event => { event.stopPropagation(); jump() }}>{formatTime(entry.time)}</button>,
          entryPrice: price(entry.price),
          stop: stop === undefined ? '—' : price(stop),
          exitSignal: exitSignal === undefined ? '—' : formatTime(exitSignal),
          exitFill: exit ? formatTime(exit.time) : '—',
          exitPrice: exit ? price(exit.price) : '—',
          exitReason: exit ? steppedExit ? 'ATR step trail' : exitLabels[exit.reason] : pending ? `${exitLabels[pending.reason]} · awaiting next open` : 'Open',
          r: realizedBacktestR(trade)?.toFixed(2) ?? '—',
          profitUsd: <span className="backtest-profit" data-sign={profit === undefined ? undefined : Math.sign(profit)}>
            {profit === undefined ? '—' : backtestUsdFormatter.format(profit)}{profit !== undefined && !exit && <small> Unrealized</small>}
          </span>,
        }
        return <tr key={entry.time} data-jump={canJump || undefined} onClick={canJump ? jump : undefined}
          tabIndex={keyboardRow ? 0 : undefined} onKeyDown={keyboardRow ? event => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); jump() }
          } : undefined}>
          {columns.map(([id]) => <td key={id} title={id === 'stop' && trade.stopSteps?.length && trade.stop !== undefined
            ? `Initial stop ${price(trade.stop)}` : undefined}>{cells[id]}</td>)}
        </tr>
      })}</tbody>
    </table>
    {picker}
  </>
}
