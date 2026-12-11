import { backtestProfitUsd, backtestUsdFormatter } from '../../backtest/backtest-run'
import { activeTradeStop, tradePriceMove } from '../../backtest/trade-risk'
import type { useManualReplayTrades } from './use-manual-replay-trades'

const exitLabel = { manual: 'Manual exit', 'stop-loss': 'Stop loss', 'trailing-stop': 'Trailing stop', 'take-profit': 'Take profit' }

export function ManualReplayTradeTable({ mode, trades, markPrice, exit, deleteClosedTrade, precision }: Pick<
  ReturnType<typeof useManualReplayTrades>, 'mode' | 'trades' | 'markPrice' | 'exit' | 'deleteClosedTrade'> & { precision: number }) {
  if (!trades.length) return null
  return <div className="replay-trades-scroll">
    <table className="replay-trades" aria-label={mode === 'live' ? 'Live paper trades' : 'Manual replay trades'}>
      <thead><tr>{['Side', 'P/L USD', 'R', 'Lots', 'Entry', 'Stop', 'Target', 'Exit / status', 'Actions'].map(name =>
        <th key={name} scope="col">{name}</th>)}</tr></thead>
      <tbody>{trades.map(trade => {
        const price = trade.exit?.price ?? markPrice
        const usd = backtestProfitUsd(trade, trade, markPrice)
        const r = price === undefined ? undefined : tradePriceMove(trade, price) / Math.abs(trade.entry.price - trade.stop)
        return <tr key={trade.id}>
          <td data-side={trade.side}>{trade.side === 'long' ? 'Long' : 'Short'}</td>
          <td title={usd === undefined ? 'USD tick value unavailable' : undefined}>{usd === undefined ? '—' : backtestUsdFormatter.format(usd)}</td>
          <td>{r?.toFixed(2) ?? '—'}</td>
          <td>{trade.lots}</td>
          <td>{trade.entry.price.toFixed(precision)}</td>
          <td>{activeTradeStop(trade)?.toFixed(precision)}</td>
          <td>{trade.takeProfit?.toFixed(precision) ?? '—'}</td>
          <td>{trade.exit ? `${trade.exit.price.toFixed(precision)} · ${exitLabel[trade.exit.reason]}` : 'Open'}</td>
          <td>{trade.exit
            ? <button type="button" aria-label={`Delete closed trade ${trade.id} (${trade.side})`} onClick={() => deleteClosedTrade(trade.id)}>Delete</button>
            : <button type="button" aria-label={`Close position ${trade.id} (${trade.side})`} onClick={() => exit(trade.id)}>Close position</button>}</td>
        </tr>
      })}</tbody>
    </table>
  </div>
}
