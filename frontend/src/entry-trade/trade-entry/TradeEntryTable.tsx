import { useEffect, useState, type ReactNode } from 'react'
import { readClosedTrades, type ClosedTrade, type TradeSnapshot } from '../dock/use-mt5-trading'
import { accountUnitsPerUsd, strategyLevelAmount } from '../dock/trade-stop-units'
import { formatProtectionAmount, limitNames, positionNames, rowKey, writeSetting, type Side, type TradeRow } from './trade-entry-model'

const columns = {
  symbol: 'Symbol', ticket: 'Ticket', side: 'Side', volume: 'Lots', entry: 'Entry', sl: 'SL', tp: 'TP', exit: 'Exit', profit: 'P/L',
}
type Column = keyof typeof columns
const columnsKey = 'fyodor.trade-entry.hidden-columns'
const columnIds = Object.keys(columns) as Column[]

function readHiddenColumns(): Column[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(columnsKey) ?? '[]')
    return Array.isArray(saved) ? columnIds.filter(id => id !== 'symbol' && saved.includes(id)) : []
  } catch {
    return []
  }
}

type TableRow = { id: string; side: Side; profit?: number; cells: Partial<Record<Column, string>>; actions?: ReactNode }
const price = (value: number, digits: number) => value > 0 ? value.toFixed(digits) : '—'
const sideClass = { buy: 'trade-entry-long', sell: 'trade-entry-short' } as const

function protectionCell(level: number, trade: TradeRow['trade'], unitsPerUsd?: number) {
  const quoted = price(level, trade.digits)
  if (level <= 0 || !unitsPerUsd) return quoted
  const unit = unitsPerUsd === 100 ? 'cnt' : 'usd'
  const amount = level === trade.entry ? '0' : strategyLevelAmount(level, unit, {
    entry: trade.entry, side: trade.side, volume: trade.volume, symbol: trade.symbol,
    format: { ...trade, price_step: trade.price_step ?? null },
  }, unitsPerUsd)
  return amount === '' ? quoted : `${quoted} (${formatProtectionAmount(Number(amount), unit, true)}${unit === 'usd' ? '$' : ' CNT'})`
}

export function TradeEntryTable({ account, rows, closed, terminalId, actions }: {
  account: TradeSnapshot; rows: TradeRow[]; closed: boolean; terminalId?: string | null
  actions: (row: TradeRow) => ReactNode
}) {
  const [hidden, setHidden] = useState(readHiddenColumns)
  const [history, setHistory] = useState<{ before?: number; rows: ClosedTrade[]; next?: number | null; error?: string }>()
  const [before, setBefore] = useState<number>()
  const [retry, setRetry] = useState(0)
  const { login, server, currency } = account
  const unitsPerUsd = accountUnitsPerUsd(currency)
  const limitsUnavailable = account.limits === null
  const formatProfit = (value: number) => formatProtectionAmount(value, unitsPerUsd === 100 ? 'cnt' : 'usd')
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
  }, [before, closed, login, server, terminalId, retry])

  const options = columnIds.filter(id => closed ? id !== 'sl' && id !== 'tp' : id !== 'exit')
  const visible = options.filter(id => !hidden.includes(id))
  const current = history && history.before === before ? history : undefined
  const tableRows: TableRow[] = closed ? (current?.rows ?? []).map(row => ({
    id: row.exit_deal, side: row.side, profit: row.profit, cells: { symbol: row.symbol, ticket: row.ticket, side: positionNames[row.side],
      volume: String(row.volume), entry: price(row.entry, row.digits), exit: price(row.exit, row.digits), profit: formatProfit(row.profit) },
  })) : rows.map(row => {
    const { trade } = row
    const profit = row.kind === 'position' ? row.trade.profit : undefined
    return { id: rowKey(row), side: trade.side, profit, cells: { symbol: trade.symbol, ticket: trade.ticket, volume: String(trade.volume),
      side: row.kind === 'limit' ? limitNames[trade.side] : positionNames[trade.side],
      entry: price(trade.entry, trade.digits), sl: protectionCell(trade.sl, trade, unitsPerUsd), tp: protectionCell(trade.tp, trade, unitsPerUsd),
      profit: profit === undefined ? '—' : formatProfit(profit) }, actions: actions(row) }
  })

  return <>
    <details className="trade-entry-columns">
      <summary>Columns</summary>
      <div>{options.map(id => <label key={id}>
        <input type="checkbox" checked={!hidden.includes(id)} disabled={id === 'symbol'}
          onChange={event => {
            const next = event.currentTarget.checked ? hidden.filter(value => value !== id) : [...hidden, id]
            setHidden(next)
            writeSetting(columnsKey, next)
          }} /> {columns[id]}
      </label>)}</div>
    </details>
    <div className="trade-entry-table" tabIndex={0} role="region" aria-label={closed ? 'Closed trades' : 'Open trades'}>
      <table>
        <thead><tr>{visible.map(id => <th key={id} scope="col">{columns[id]}{id === 'profit' ? ` ${currency}` : ''}</th>)}
          {!closed && <th scope="col">Actions</th>}</tr></thead>
        <tbody>{tableRows.map(row => <tr key={row.id}>{visible.map(id => id === 'symbol'
          ? <th key={id} scope="row">{row.cells[id]}</th>
          : <td key={id} className={id === 'side' ? sideClass[row.side] : id === 'profit' && row.profit
            ? sideClass[row.profit > 0 ? 'buy' : 'sell'] : undefined}>{row.cells[id]}</td>)}
          {!closed && <td>{row.actions}</td>}</tr>)}
          {!tableRows.length && <tr><td colSpan={visible.length + (closed ? 0 : 1)}>
            {closed ? current?.error ?? (current ? 'No closed trades on this page.' : 'Loading closed trades…')
              : limitsUnavailable ? 'No open positions.' : 'No open positions or working limits.'}
          </td></tr>}
          {!closed && limitsUnavailable && <tr><td colSpan={visible.length + 1} role="status">Working limits are unavailable from MT5.</td></tr>}
        </tbody>
      </table>
    </div>
    {closed && <div className="trade-entry-toolbar">
      {before !== undefined && <button type="button" onClick={() => setBefore(undefined)}>Latest</button>}
      {!!current?.next && <button type="button" onClick={() => setBefore(current.next ?? undefined)}>Older</button>}
      {current?.error && <button type="button" onClick={() => { setHistory(undefined); setRetry(value => value + 1) }}>Retry</button>}
    </div>}
  </>
}
