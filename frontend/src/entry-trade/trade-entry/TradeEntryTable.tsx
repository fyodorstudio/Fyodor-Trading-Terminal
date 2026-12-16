import { useEffect, useState, type ReactNode } from 'react'
import { readClosedTrades, type ClosedTrade, type TradeSnapshot } from '../dock/use-mt5-trading'
import { limitNames, rowKey, writeSetting, type TradeRow } from './trade-entry-model'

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

type TableRow = { id: string; cells: Partial<Record<Column, string>>; actions?: ReactNode }
const price = (value: number, digits: number) => value > 0 ? value.toFixed(digits) : '—'

export function TradeEntryTable({ account, rows, closed, terminalId, actions }: {
  account: TradeSnapshot; rows: TradeRow[]; closed: boolean; terminalId?: string | null
  actions: (row: TradeRow) => ReactNode
}) {
  const [hidden, setHidden] = useState(readHiddenColumns)
  const [history, setHistory] = useState<{ before?: number; rows: ClosedTrade[]; next?: number | null; error?: string }>()
  const [before, setBefore] = useState<number>()
  const [retry, setRetry] = useState(0)
  const { login, server, currency } = account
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
    id: row.exit_deal, cells: { symbol: row.symbol, ticket: row.ticket, side: row.side === 'buy' ? 'Long' : 'Short',
      volume: String(row.volume), entry: price(row.entry, row.digits), exit: price(row.exit, row.digits), profit: row.profit.toFixed(2) },
  })) : rows.map(row => {
    const { trade } = row
    return { id: rowKey(row), cells: { symbol: trade.symbol, ticket: trade.ticket, volume: String(trade.volume),
      side: row.kind === 'limit' ? limitNames[trade.side] : trade.side === 'buy' ? 'Long' : 'Short',
      entry: price(trade.entry, trade.digits), sl: price(trade.sl, trade.digits), tp: price(trade.tp, trade.digits),
      profit: row.kind === 'position' ? row.trade.profit.toFixed(2) : '—' }, actions: actions(row) }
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
          ? <th key={id} scope="row">{row.cells[id]}</th> : <td key={id}>{row.cells[id]}</td>)}
          {!closed && <td>{row.actions}</td>}</tr>)}
          {!tableRows.length && <tr><td colSpan={visible.length + (closed ? 0 : 1)}>
            {closed ? current?.error ?? (current ? 'No closed trades on this page.' : 'Loading closed trades…') : 'No open positions or working limits.'}
          </td></tr>}</tbody>
      </table>
    </div>
    {closed && <div className="trade-entry-toolbar">
      {before !== undefined && <button type="button" onClick={() => setBefore(undefined)}>Latest</button>}
      {!!current?.next && <button type="button" onClick={() => setBefore(current.next ?? undefined)}>Older</button>}
      {current?.error && <button type="button" onClick={() => { setHistory(undefined); setRetry(value => value + 1) }}>Retry</button>}
    </div>}
  </>
}
