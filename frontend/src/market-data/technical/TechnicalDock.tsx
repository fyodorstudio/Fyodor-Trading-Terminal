import { memo, useEffect, useState } from 'react'
import { getPipMultiplier } from '../../entry-trade/contracts/entry-trade-types'
import { chartTimeframes, type ChartTimeframe } from '../contracts/ChartTimeframe'
import type { OhlcBar } from '../contracts/OhlcBar'
import type { SymbolQuote } from '../contracts/SymbolQuote'
import type { MaLine } from '../indicators/ma/ma-preferences'
import { calculateTechnicalReadings, technicalHistoryCount } from './technical-readings'
import { useTechnicalCandles } from './use-technical-candles'
import './technical-dock.css'

const storageKey = 'fyodor.technical-watchlist.v1'
const pipFormat = new Intl.NumberFormat('en', { maximumFractionDigits: 1, useGrouping: false })
const consolidationRule = 'At least three side changes in the last 12 completed candles, with price within 0.25 ATR(14) of the moving average.'
type Watchlist = { symbols: string[]; timeframes: ChartTimeframe[] }

function readWatchlist(symbol: string, timeframe: ChartTimeframe): Watchlist {
  const defaults = { symbols: symbol ? [symbol] : [], timeframes: [timeframe] }
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey) ?? 'null')
    if (!Array.isArray(saved?.symbols) || !Array.isArray(saved?.timeframes)) return defaults
    return {
      symbols: [...new Set<string>(saved.symbols.filter((value: unknown) =>
        typeof value === 'string' && /^[A-Za-z0-9._#-]{1,64}$/.test(value)))],
      timeframes: [...new Set<ChartTimeframe>(saved.timeframes.filter((value: ChartTimeframe) => chartTimeframes.includes(value)))],
    }
  } catch { return defaults }
}

function WatchlistEditor<T extends string>({ label, selected, options, onChange }: {
  label: 'Symbol' | 'Timeframe'; selected: T[]; options: readonly T[]; onChange: (values: T[]) => void
}) {
  const [pending, setPending] = useState('')
  const available = options.filter(option => !selected.includes(option))
  const selection = available.find(option => option === pending)
  return <fieldset className="technical-watchlist">
    <legend>{label}s</legend>
    <div className="technical-watchlist-controls">
      {selected.map(item => <button key={item} type="button" onClick={() => onChange(selected.filter(value => value !== item))}
        title={`Remove ${item}`} aria-label={`Remove ${label.toLowerCase()} ${item}`}>{item} ×</button>)}
      <select aria-label={`${label} to add`} value={selection ?? ''} onChange={event => setPending(event.currentTarget.value)}
        disabled={!available.length}>
        <option value="">{`Select ${label.toLowerCase()}`}</option>
        {available.map(item => <option key={item} value={item}>{item}</option>)}
      </select>
      <button type="button" disabled={!selection} aria-label={`Add ${label.toLowerCase()}`} onClick={() => {
        if (!selection) return
        onChange([...selected, selection])
        setPending('')
      }}>Add</button>
    </div>
  </fieldset>
}

const TechnicalRow = memo(function TechnicalRow({ symbol, timeframe, lines, precision, data, message }: {
  symbol: string; timeframe: ChartTimeframe; lines: readonly MaLine[]; precision?: number
  data: { bars: OhlcBar[]; closedCount: number } | null | undefined; message: string
}) {
  const readings = data && calculateTechnicalReadings(data.bars, data.closedCount, lines)
  const pipMultiplier = getPipMultiplier(symbol, precision ?? 5)
  return <tr>
    <th scope="row">{symbol}</th>
    <td>{timeframe}</td>
    {readings ? readings.map((reading, index) => {
      if (!reading) return <td key={lines[index].id}>Insufficient history</td>
      const { status, distance } = reading
      const pips = pipFormat.format(Math.abs(distance) * pipMultiplier)
      const consolidating = status === 'CONSOLIDATING'
      return <td key={lines[index].id} data-status={status} title={consolidating ? consolidationRule : 'Distance in pips'}>
        {consolidating ? status : `${status} (${pips === '0' && distance !== 0 ? '<0.1' : pips})`}
      </td>
    }) : <td colSpan={lines.length}>{message}</td>}
  </tr>
})

export function TechnicalDock({ symbol, timeframe, quotes, lines }: {
  symbol: string; timeframe: ChartTimeframe; quotes: SymbolQuote[]; lines: readonly MaLine[]
}) {
  const [watchlist, setWatchlist] = useState(() => readWatchlist(symbol, timeframe))
  const [editing, setEditing] = useState(false)
  const bySymbol = new Map(quotes.map(quote => [quote.symbol, quote]))
  const available = watchlist.symbols.filter(item => bySymbol.has(item)).join(' ')
  const { connected, rows } = useTechnicalCandles(available, watchlist.timeframes, lines.length ? technicalHistoryCount(lines) : 0)
  useEffect(() => {
    try { window.localStorage.setItem(storageKey, JSON.stringify(watchlist)) }
    catch { /* The watchlist still works for this session. */ }
  }, [watchlist])

  return <section className="technical-dock" aria-label="Technical">
    <header className="technical-dock-header">
      <h2>Technical</h2>
      <button type="button" aria-expanded={editing} onClick={() => setEditing(current => !current)}>{editing ? 'Done' : 'Edit'}</button>
    </header>
    <div className="technical-dock-body">
      {editing && <div className="technical-editor">
        <WatchlistEditor label="Symbol" selected={watchlist.symbols} options={[...bySymbol.keys()]}
          onChange={symbols => setWatchlist(current => ({ ...current, symbols }))} />
        <WatchlistEditor label="Timeframe" selected={watchlist.timeframes} options={chartTimeframes}
          onChange={timeframes => setWatchlist(current => ({ ...current, timeframes }))} />
      </div>}
      {!watchlist.symbols.length || !watchlist.timeframes.length ? <p>Add a symbol and timeframe in Edit.</p> :
        !lines.length ? <p>Add a moving average in the chart’s MA settings.</p> :
          <table aria-label="Moving-average status and distance in pips">
            <thead><tr>
              <th scope="col">Symbol</th>
              <th scope="col">TF</th>
              {lines.map(line => <th key={line.id} scope="col">{line.mode === 'exponential' ? 'EMA' : 'SMA'} {line.length}</th>)}
            </tr></thead>
            <tbody>
              {watchlist.symbols.flatMap(item => watchlist.timeframes.map(interval => {
                const key = `${item}:${interval}`
                const quote = bySymbol.get(item)
                const data = quote ? rows[key] : undefined
                const message = !connected ? 'Waiting for MT5…' : !quote ? 'Symbol unavailable' :
                  data === null ? 'Candle history unavailable' : 'Loading candles…'
                return <TechnicalRow key={key} symbol={item} timeframe={interval} lines={lines}
                  precision={quote?.precision} data={data} message={message} />
              }))}
            </tbody>
          </table>}
    </div>
  </section>
}
