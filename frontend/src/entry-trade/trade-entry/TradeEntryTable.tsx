import { useEffect, useState, type ReactNode } from 'react'
import { useDisplayClock } from '../../appearance/time-display/useDisplayClock'
import { useTradeColumns } from '../../workspace-docking/bottom-dock/useTradeColumns'
import { readClosedTrades, tradeSource, type ClosedTrade, type TradeSnapshot } from '../dock/use-mt5-trading'
import { accountUnitsPerUsd, stopInput, type StopBasis } from '../dock/trade-stop-units'
import { formatProtectionAmount, limitNames, positionNames, rowKey, type Side, type TradeRow } from './trade-entry-model'

const openColumns = [
  ['symbol', 'Symbol'], ['ticket', 'Ticket'], ['time', 'Time'], ['side', 'Side'], ['volume', 'Lots'],
  ['entry', 'Entry'], ['sl', 'S/L'], ['riskReward', 'R:R'], ['tp', 'T/P'], ['current', 'Current'], ['profit', 'P/L'],
  ['source', 'Opened from'], ['comment', 'Comment'], ['strategy', 'Strategy'],
] as const
const closedColumns = [
  ['symbol', 'Symbol'], ['ticket', 'Ticket'], ['time', 'Opened'], ['side', 'Side'], ['volume', 'Lots'],
  ['entry', 'Entry'], ['closeTime', 'Closed'], ['exit', 'Exit'], ['profit', 'P/L'],
  ['source', 'Opened from'], ['reason', 'Exit reason'],
] as const
type Column = (typeof openColumns | typeof closedColumns)[number][0]
const columnsKey = 'fyodor.trade-entry.hidden-columns'

type TableRow = { id: string; side: Side; profit?: number; cells: Partial<Record<Column, ReactNode>>; actions: (fallbackStrategy: boolean) => ReactNode }
const price = (value: number, digits: number) => value > 0 ? value.toFixed(digits) : '—'
const formatProfit = (value?: number) => value !== undefined && Number.isFinite(value) ? value.toFixed(2) : '—'
const sideClass = { buy: 'trade-entry-long', sell: 'trade-entry-short' } as const

function protectionCells(trade: TradeRow['trade'], unitsPerUsd?: number) {
  const basis: StopBasis = { ...trade, allowSigned: true, format: { ...trade, price_step: trade.price_step ?? null } }
  const unit = unitsPerUsd === 100 ? 'cnt' : 'usd'
  function amountAt(level: number) {
    if (!(level > 0)) return undefined
    if (level === trade.entry) return 0
    const amount = stopInput(level, 'cash', 'tp', basis)
    return amount === '' ? undefined : Number(amount)
  }
  function cell(level: number, amount?: number) {
    const quoted = price(level, trade.digits)
    if (!unitsPerUsd || amount === undefined) return quoted
    const displayed = formatProtectionAmount(Number(amount.toPrecision(10)), unit, true)
    return `${quoted} (${displayed}${unit === 'usd' ? '$' : ' CNT'})`
  }
  const stop = amountAt(trade.sl), target = amountAt(trade.tp)
  const ratio = stop !== undefined && stop < 0 && target !== undefined && target > 0 ? target / -stop : NaN
  return {
    sl: cell(trade.sl, stop),
    riskReward: Number.isFinite(ratio) ? `1:${ratio.toFixed(2)}` : '—',
    tp: cell(trade.tp, target),
  }
}

export function TradeEntryTable({ account, rows, closed, terminalId, actions, closedActions, strategy }: {
  account: TradeSnapshot; rows: TradeRow[]; closed: boolean; terminalId?: string | null
  actions: (row: TradeRow, fallbackStrategy: boolean) => ReactNode; strategy: (row: TradeRow) => ReactNode
  closedActions: (row: ClosedTrade) => ReactNode
}) {
  const clock = useDisplayClock()
  const [history, setHistory] = useState<{ before?: number; rows: ClosedTrade[]; next?: number | null; error?: string }>()
  const [before, setBefore] = useState<number>()
  const [retry, setRetry] = useState(0)
  const { login, server, currency } = account
  const lastExit = before === undefined ? account.strategy_exit?.time : undefined
  const unitsPerUsd = accountUnitsPerUsd(currency)
  const limitsUnavailable = account.limits === null
  useEffect(() => {
    if (!closed) return
    const controller = new AbortController()
    void readClosedTrades({ login, server }, controller.signal, terminalId, before).then(page => {
      if (!controller.signal.aborted && page.login === login && page.server === server)
        setHistory({ before, rows: page.rows, next: page.next_before })
    }).catch(error => {
      if (!controller.signal.aborted) setHistory({ before, rows: [], error: String(error instanceof Error ? error.message : error) })
    })
    return () => controller.abort()
  }, [before, closed, login, server, terminalId, retry, lastExit])

  const time = (stamp: number) => stamp > 0 ? clock.chart(stamp * 1000, 'date-time-seconds') : '—'
  const current = history && history.before === before ? history : undefined
  const tableRows: TableRow[] = closed ? (current?.rows ?? []).map(row => ({
    id: row.exit_deal, side: row.side, profit: row.profit, cells: { symbol: row.symbol, ticket: row.ticket, side: positionNames[row.side],
      volume: String(row.volume), entry: price(row.entry, row.digits), exit: price(row.exit, row.digits), profit: formatProfit(row.profit),
      time: time(row.time), closeTime: time(row.close_time), source: tradeSource[row.opened_from ?? 'unknown'], reason: row.exit_reason ?? 'Unknown' },
    actions: () => closedActions(row),
  })) : rows.map(row => {
    const { trade } = row
    const profit = row.kind === 'position' ? row.trade.profit : undefined
    return { id: rowKey(row), side: trade.side, profit, cells: { symbol: trade.symbol, ticket: trade.ticket, volume: String(trade.volume),
      side: row.kind === 'limit' ? limitNames[trade.side] : positionNames[trade.side],
      entry: price(trade.entry, trade.digits), ...protectionCells(trade, unitsPerUsd),
      profit: formatProfit(profit), time: time(trade.time), current: price(trade.current, trade.digits),
      source: tradeSource[trade.opened_from ?? 'unknown'], comment: trade.comment || '—', strategy: strategy(row) },
      actions: fallbackStrategy => actions(row, fallbackStrategy) }
  })

  return <>
    <TradeEntryGrid key={closed ? 'closed' : 'open'} closed={closed} currency={currency} rows={tableRows}
      limitsUnavailable={!closed && limitsUnavailable}
      empty={closed ? current?.error ?? (current ? 'No closed trades on this page.' : 'Loading closed trades…')
        : limitsUnavailable ? 'No open positions.' : 'No open positions or working limits.'} />
    {closed && <div className="trade-entry-toolbar">
      {before !== undefined && <button type="button" onClick={() => setBefore(undefined)}>Latest</button>}
      {!!current?.next && <button type="button" onClick={() => setBefore(current.next ?? undefined)}>Older</button>}
      <button type="button" disabled={!current} onClick={() => { setHistory(undefined); setRetry(value => value + 1) }}>
        {current?.error ? 'Retry' : 'Refresh closed trades'}
      </button>
    </div>}
  </>
}

function TradeEntryGrid({ closed, currency, rows, empty, limitsUnavailable }: {
  closed: boolean; currency: string; rows: TableRow[]; empty: string; limitsUnavailable: boolean
}) {
  const { columns, header, picker, hidden } = useTradeColumns<Column>(
    (closed ? closedColumns : openColumns).map(([id, label]) => [id, id === 'profit' ? `${label} ${currency}` : label]),
    closed ? `${columnsKey}.closed` : columnsKey, undefined, closed ? [] : ['entry', 'current'])
  const span = columns.length + 1
  return <>
    <div className="trade-entry-table" tabIndex={0} role="region" aria-label={closed ? 'Closed trades' : 'Open trades'}>
      <table>
        {header(<th scope="col">Actions</th>)}
        <tbody>{rows.map(row => <tr key={row.id}>{columns.map(([id]) => id === 'symbol'
          ? <th key={id} scope="row">{row.cells[id]}</th>
          : <td key={id} className={id === 'side' ? sideClass[row.side] : id === 'profit' && row.profit
            ? sideClass[row.profit > 0 ? 'buy' : 'sell'] : undefined}>{row.cells[id]}</td>)}
          <td>{row.actions(hidden.has('strategy'))}</td></tr>)}
          {!rows.length && <tr><td colSpan={span}>{empty}</td></tr>}
          {limitsUnavailable && <tr><td colSpan={span} role="status">Working limits are unavailable from MT5.</td></tr>}
        </tbody>
      </table>
    </div>
    {picker}
  </>
}
