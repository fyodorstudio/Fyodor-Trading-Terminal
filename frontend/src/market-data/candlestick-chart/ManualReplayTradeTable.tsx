import { Fragment, useId, type ReactNode } from 'react'
import { useTradeColumns } from '../../workspace-docking/bottom-dock/useTradeColumns'
import { backtestProfitUsd, backtestUsdFormatter } from '../../backtest/backtest-run'
import { tradePriceMove } from '../../backtest/trade-risk'
import { paperActiveStop, type ManualReplayTrade } from './manual-replay-trades'
import { formatPaperCents } from './paper-chart-measurements'
import type { WorkingPaperLimit } from './paper-limit-orders'
import type { useManualReplayTrades } from './use-manual-replay-trades'
import type { StopField } from '../../entry-trade/dock/trade-stop-units'

const exitLabel = { manual: 'Manual exit', 'stop-loss': 'Stop loss', 'trailing-stop': 'Trailing stop', 'take-profit': 'Take profit',
  'ma-crossover': 'MA crossover', rollover: 'Scheduled close' }
const tradeColumns = [
  ['side', 'Side'], ['profitUsd', 'P/L USD'], ['profitCnt', 'P/L CNT'], ['r', 'R'], ['lots', 'Lots'], ['entryPrice', 'Entry price'],
  ['stop', 'Stop'], ['target', 'Target'], ['status', 'Exit / status'], ['orderType', 'Order type'],
  ['entryFill', 'Entry fill'], ['exitFill', 'Exit fill'], ['exitPrice', 'Exit price'], ['exitReason', 'Exit reason'], ['comment', 'Comment'],
] as const
type Column = typeof tradeColumns[number][0]

export function ManualReplayTradeTable({ mode, trades, workingLimits, markPrice, exit, deleteClosedTrade, cancelLimit,
  precision, formatTime, editor, onEditTrade, onEditLimit, onShowEntry, chartLevelsId, onChartLevels, onAddLevel }: Pick<ReturnType<typeof useManualReplayTrades>,
  'mode' | 'trades' | 'workingLimits' | 'markPrice' | 'exit' | 'deleteClosedTrade' | 'cancelLimit'> & {
  precision: number; formatTime: (time: number) => string; onShowEntry: (trade: ManualReplayTrade) => void
  editor?: { kind: 'position' | 'limit'; id: number; content: ReactNode }
  onEditTrade: (trade: ManualReplayTrade, trigger: HTMLButtonElement) => void
  onEditLimit: (limit: WorkingPaperLimit, trigger: HTMLButtonElement) => void
  chartLevelsId?: number
  onChartLevels: (trade: ManualReplayTrade) => void
  onAddLevel: (trade: ManualReplayTrade, field: StopField) => void
}) {
  const { columns, header, picker } = useTradeColumns(tradeColumns, 'fyodor.paper-trade.hidden-columns.v1', undefined,
    ['profitCnt', 'orderType', 'entryFill', 'exitFill', 'exitPrice', 'exitReason', 'comment'])
  const editorId = useId()
  const editorRow = editor && <tr id={editorId} className="paper-editor-row"><td colSpan={columns.length + 1}>{editor.content}</td></tr>
  const formatPrice = (price: number | undefined) => price && price.toFixed(precision) || '—'
  const renderCells = (side: ManualReplayTrade['side'], cells: Record<Column, ReactNode>) =>
    columns.map(([id]) => <td key={id} data-side={id === 'side' ? side : undefined}>{cells[id]}</td>)
  return <>{(trades.length > 0 || workingLimits.length > 0) && <div className="replay-trades-scroll">
    <table className="replay-trades" aria-label={mode === 'live' ? 'Live paper trades' : 'Manual replay trades'}>
      {header(<th scope="col">Actions</th>)}
      <tbody>{trades.map(trade => {
        const price = trade.exit?.price ?? markPrice
        const usd = backtestProfitUsd(trade, trade, markPrice)
        const risk = trade.stop === undefined ? 0 : Math.abs(trade.entry.price - trade.stop)
        const r = price === undefined || !risk ? undefined : tradePriceMove(trade, price) / risk
        const reason = trade.exit && exitLabel[trade.exit.reason]
        const cells = {
          side: trade.side === 'long' ? 'Long' : 'Short', profitUsd: usd === undefined ? '—' : backtestUsdFormatter.format(usd),
          profitCnt: usd === undefined ? '—' : formatPaperCents(usd),
          r: r?.toFixed(2) ?? '—', lots: trade.lots, entryPrice: formatPrice(trade.entry.price), stop: formatPrice(paperActiveStop(trade)),
          target: formatPrice(trade.takeProfit), status: trade.exit ? formatPrice(trade.exit.price) + ' · ' + reason : 'Open',
          orderType: trade.kind === 'limit' ? 'Limit' : 'Market', entryFill: formatTime(trade.entry.time),
          exitFill: trade.exit ? formatTime(trade.exit.time) : '—', exitPrice: formatPrice(trade.exit?.price), exitReason: reason ?? '—',
          comment: trade.comment || '—',
        }
        const expanded = editor?.kind === 'position' && editor.id === trade.id
        return <Fragment key={trade.id}>
          <tr data-editing={expanded || undefined}>
            {renderCells(trade.side, cells)}
            <td className="paper-row-actions">{trade.exit
              ? <button type="button" aria-label={'Delete closed trade ' + trade.id + ' (' + trade.side + ')'} onClick={() => deleteClosedTrade(trade.id)}>Delete</button>
              : <><button type="button" className="paper-destructive" aria-label={'Close position ' + trade.id + ' (' + trade.side + ')'}
                onClick={() => exit(trade.id)}>Close position</button>
                <button type="button" aria-label={'Chart levels for paper trade ' + trade.id} aria-pressed={chartLevelsId === trade.id}
                  onClick={() => onChartLevels(trade)}>Chart levels</button>
                {chartLevelsId === trade.id && !paperActiveStop(trade) && <button type="button" disabled={!markPrice}
                  onClick={() => onAddLevel(trade, 'sl')}>Add SL</button>}
                {chartLevelsId === trade.id && !trade.takeProfit && <button type="button" disabled={!markPrice}
                  onClick={() => onAddLevel(trade, 'tp')}>Add TP</button>}
                <button type="button" aria-label={'Edit stops for paper trade ' + trade.id} aria-expanded={expanded}
                  aria-controls={expanded ? editorId : undefined} onClick={event => onEditTrade(trade, event.currentTarget)}>Edit stops</button></>}
              <button type="button" aria-label={'Show entry for paper trade ' + trade.id} onClick={() => onShowEntry(trade)}>Show entry</button></td>
          </tr>
          {expanded && editorRow}
        </Fragment>
      })}{workingLimits.map(limit => {
        const cells = { side: limit.side === 'long' ? 'Buy' : 'Sell', profitUsd: '—', profitCnt: '—', r: '—', lots: limit.lots,
          entryPrice: formatPrice(limit.price), stop: limit.levels.sl === undefined ? 'Strategy' : formatPrice(limit.levels.sl),
          target: limit.levels.tp === undefined ? 'Strategy' : formatPrice(limit.levels.tp),
          status: 'Working', orderType: 'Limit', entryFill: '—', exitFill: '—', exitPrice: '—', exitReason: '—', comment: limit.comment || '—' }
        const expanded = editor?.kind === 'limit' && editor.id === limit.id
        return <Fragment key={limit.id}>
          <tr data-editing={expanded || undefined}>{renderCells(limit.side, cells)}
            <td className="paper-row-actions"><button type="button" aria-expanded={expanded} aria-controls={expanded ? editorId : undefined}
              onClick={event => onEditLimit(limit, event.currentTarget)}>Edit order</button>
              <button type="button" className="paper-destructive" onClick={() => cancelLimit(limit.id)}>Cancel order</button></td>
          </tr>
          {expanded && editorRow}
        </Fragment>
      })}</tbody>
    </table>
  </div>}{picker}</>
}
