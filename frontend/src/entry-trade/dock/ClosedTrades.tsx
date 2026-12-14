import { useEffect, useState } from 'react'
import { useDisplayClock } from '../../appearance/time-display/useDisplayClock'
import { useTradeColumns } from '../../workspace-docking/bottom-dock/useTradeColumns'
import { readClosedTrades, tradeSource, type ClosedTrade } from './use-mt5-trading'

const fields = [
  ['symbol', 'Symbol'], ['ticket', 'Ticket'], ['source', 'Opened from'], ['side', 'Side'], ['volume', 'Lots'],
  ['entryTime', 'Opened'], ['entry', 'Entry'], ['exitTime', 'Closed'], ['exit', 'Exit'], ['profit', 'P/L'], ['reason', 'Exit reason'],
] as const

export function ClosedTrades({ login, server, currency, terminalId, refreshKey }: {
  login: string; server: string; currency: string; terminalId?: string | null; refreshKey: string
}) {
  const clock = useDisplayClock()
  const { columns, header, picker } = useTradeColumns(fields.map(([id, label]) =>
    [id, id === 'profit' ? `${label} ${currency}` : label] as const), 'fyodor.live-trade.closed-hidden-columns.v1')
  const [older, setOlder] = useState<{ before: number; refreshKey: string }>()
  const [retry, setRetry] = useState(0)
  const [state, setState] = useState<{ key?: string; rows: ClosedTrade[]; next?: number | null; error?: string }>({ rows: [] })
  const before = older?.refreshKey === refreshKey ? older.before : undefined
  const key = JSON.stringify([refreshKey, before, retry])
  const loading = state.key !== key
  useEffect(() => {
    const controller = new AbortController()
    void readClosedTrades({ login, server }, controller.signal, terminalId, before).then(page => {
      if (controller.signal.aborted || page.login !== login || page.server !== server) return
      setState(previous => {
        const retained = before === undefined ? previous.rows.filter(row => row.close_time < (page.next_before ?? 0)) : previous.rows
        const merged = new Map([...retained, ...page.rows].map(row => [row.exit_deal, row]))
        return { key, rows: [...merged.values()].sort((a, b) => b.close_time - a.close_time),
          next: before === undefined && previous.next !== undefined && (previous.next ?? 0) < (page.next_before ?? 0) ? previous.next : page.next_before }
      })
    }).catch(error => {
      if (!controller.signal.aborted) setState(previous => ({ ...previous, key, error: String(error instanceof Error ? error.message : error) }))
    })
    return () => controller.abort()
  }, [before, key, login, server, terminalId])

  return <section className="mt5-positions-scroll mt5-closed-trades" aria-label="Closed MT5 trades" tabIndex={0}>
    <table className="mt5-positions">
      {header()}
      <tbody>
        {state.rows.map(row => {
          const values: Record<typeof fields[number][0], string> = {
            symbol: row.symbol, ticket: row.ticket, source: tradeSource[row.opened_from ?? 'unknown'],
            side: row.side === 'buy' ? 'LONG' : 'SHORT', volume: String(Number(row.volume.toPrecision(8))),
            entryTime: clock.chart(row.time * 1000, 'date-time-seconds'), entry: row.entry.toFixed(row.digits),
            exitTime: clock.chart(row.close_time * 1000, 'date-time-seconds'), exit: row.exit.toFixed(row.digits),
            profit: row.profit.toFixed(2), reason: row.exit_reason ?? 'Unknown',
          }
          return <tr key={row.exit_deal}>{columns.map(([id]) => id === 'symbol' ? <th key={id} scope="row">{values[id]}</th>
            : <td key={id} className={id === 'profit' ? row.profit >= 0 ? 'mt5-positive' : 'mt5-negative' : undefined}>{values[id]}</td>)}</tr>
        })}
        {!loading && !state.rows.length && !state.error && <tr><td colSpan={columns.length}>No closed trades in the loaded history.</td></tr>}
      </tbody>
    </table>
    <div className="mt5-trade-feedback">
      {!loading && !state.error && <button type="button" onClick={() => {
        setOlder(undefined)
        setRetry(value => value + 1)
      }}>Refresh closed trades</button>}
      {loading ? <span role="status">Loading closed trades…</span> : state.error ? <>
        <span role="status">{state.error}</span><button type="button" onClick={() => setRetry(value => value + 1)}>Retry</button>
      </> : !!state.next && <button type="button" onClick={() => setOlder({ before: state.next!, refreshKey })}>Load older trades</button>}
    </div>
    {picker}
  </section>
}
