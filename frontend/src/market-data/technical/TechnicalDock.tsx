import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { getPipMultiplier } from '../../entry-trade/contracts/entry-trade-types'
import { chartTimeframes, type ChartTimeframe } from '../contracts/ChartTimeframe'
import type { OhlcBar } from '../contracts/OhlcBar'
import type { SymbolQuote } from '../contracts/SymbolQuote'
import { createMaLine, type MaLine } from '../indicators/ma/ma-preferences'
import { calculateTechnicalReadings, technicalHistoryCount } from './technical-readings'
import { useTechnicalCandles } from './use-technical-candles'
import './technical-dock.css'

const storageKey = 'fyodor.technical-watchlist.v1'
const pipFormat = new Intl.NumberFormat('en', { maximumFractionDigits: 1, useGrouping: false })
const consolidationRule = 'At least three side changes in the last 12 completed candles, with price within 0.25 ATR(14) of the moving average.'
type Watchlist = { symbols: string[]; timeframes: ChartTimeframe[] }
type UpdateLines = (update: (current: MaLine[]) => MaLine[]) => void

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

function SymbolSearch({ quotes, selected, onAdd }: {
  quotes: SymbolQuote[]; selected: string[]; onAdd: (symbol: string) => void
}) {
  const [query, setQuery] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const term = query.trim().toUpperCase()
  const matches = term ? quotes.filter(quote => !selected.includes(quote.symbol)
    && (quote.symbol.toUpperCase().includes(term) || quote.description.toUpperCase().includes(term))) : []
  const exact = matches.find(quote => quote.symbol.toUpperCase() === term)
  const suggestions = exact ? [exact, ...matches.filter(quote => quote !== exact)] : matches
  function add(symbol: string) {
    onAdd(symbol)
    setQuery('')
    input.current?.focus()
  }
  return <fieldset className="technical-watchlist">
    <legend>Add symbol</legend>
    <input ref={input} autoFocus type="search" aria-label="Search symbols to add" placeholder="Search symbols…"
      value={query} onChange={event => setQuery(event.currentTarget.value)} onKeyDown={event => {
        const match = exact ?? (matches.length === 1 ? matches[0] : undefined)
        if (event.key === 'Enter' && match) {
          event.preventDefault()
          add(match.symbol)
        }
      }} />
    {term && <div className="technical-symbol-results" role="group" aria-label="Matching symbols">
      {suggestions.slice(0, 10).map(quote => <button key={quote.symbol} type="button" onClick={() => add(quote.symbol)}
        aria-label={`Add symbol ${quote.symbol}`}>
        <strong>{quote.symbol}</strong><span>{quote.description}</span>
      </button>)}
      {!matches.length && <p role="status">{quotes.length ? 'No matching symbols to add.' : 'Waiting for MT5 symbols.'}</p>}
      {matches.length > 10 && <p>Type more to narrow the results.</p>}
    </div>}
  </fieldset>
}

function TimeframeEditor({ selected, onChange }: {
  selected: ChartTimeframe[]; onChange: (values: ChartTimeframe[]) => void
}) {
  const [pending, setPending] = useState('')
  const available = chartTimeframes.filter(option => !selected.includes(option))
  const selection = available.find(option => option === pending)
  return <fieldset className="technical-watchlist">
    <legend>Timeframes</legend>
    <div className="technical-watchlist-controls">
      {selected.map(item => <button key={item} type="button" onClick={() => onChange(selected.filter(value => value !== item))}
        title={`Remove ${item}`} aria-label={`Remove timeframe ${item}`}>{item} ×</button>)}
      <select aria-label="Timeframe to add" value={selection ?? ''} onChange={event => setPending(event.currentTarget.value)}
        disabled={!available.length}>
        <option value="">Select timeframe</option>
        {available.map(item => <option key={item} value={item}>{item}</option>)}
      </select>
      <button type="button" disabled={!selection} aria-label="Add timeframe" onClick={() => {
        if (!selection) return
        onChange([...selected, selection])
        setPending('')
      }}>Add</button>
    </div>
  </fieldset>
}

function AddMovingAverage({ onChangeLines }: { onChangeLines: UpdateLines }) {
  const [mode, setMode] = useState<MaLine['mode']>('exponential')
  const [period, setPeriod] = useState('')
  const length = Number(period)
  const valid = Number.isSafeInteger(length) && length > 0
  return <form onSubmit={event => {
    event.preventDefault()
    if (!valid) return
    onChangeLines(current => [...current, { ...createMaLine(current), mode, length }])
    setPeriod('')
  }}>
    <fieldset className="technical-watchlist">
      <legend>Add moving average</legend>
      <div className="technical-watchlist-controls">
        <select value={mode} aria-label="Moving average type"
          onChange={event => setMode(event.currentTarget.value as MaLine['mode'])}>
          <option value="exponential">EMA</option>
          <option value="simple">SMA</option>
        </select>
        <input type="number" aria-label="Moving average period" placeholder="Period"
          min={1} max={Number.MAX_SAFE_INTEGER} step={1} required
          value={period} onChange={event => setPeriod(event.currentTarget.value)} />
        <button type="submit" disabled={!valid}>Add {mode === 'exponential' ? 'EMA' : 'SMA'}</button>
      </div>
    </fieldset>
  </form>
}

const TechnicalRow = memo(function TechnicalRow({ symbol, timeframe, lines, precision, data, message, onRemoveSymbol }: {
  symbol: string; timeframe: ChartTimeframe | null; lines: readonly MaLine[]; precision?: number
  data: { bars: OhlcBar[]; closedCount: number } | null | undefined; message: string
  onRemoveSymbol?: (symbol: string) => void
}) {
  const readings = data && calculateTechnicalReadings(data.bars, data.closedCount, lines)
  const pipMultiplier = getPipMultiplier(symbol, precision ?? 5)
  return <tr>
    <th scope="row"><span className="technical-symbol-cell">
      {symbol}
      {onRemoveSymbol && <button type="button" aria-label={`Remove symbol ${symbol}`}
        title={`Remove ${symbol} across all timeframes`} onClick={() => onRemoveSymbol(symbol)}>×</button>}
    </span></th>
    <td>{timeframe ?? '—'}</td>
    {readings ? readings.map((reading, index) => {
      if (!reading) return <td key={lines[index].id}>Insufficient history</td>
      const { status, distance } = reading
      const pips = pipFormat.format(Math.abs(distance) * pipMultiplier)
      const consolidating = status === 'CONSOLIDATING'
      return <td key={lines[index].id} data-status={status} title={consolidating ? consolidationRule : 'Distance in pips'}>
        {consolidating ? status : `${status} (${pips === '0' && distance !== 0 ? '<0.1' : pips})`}
      </td>
    }) : lines.length > 0 && <td colSpan={lines.length}>{message}</td>}
  </tr>
})

export function TechnicalDock({ symbol, timeframe, quotes, lines, onChangeLines }: {
  symbol: string; timeframe: ChartTimeframe; quotes: SymbolQuote[]; lines: readonly MaLine[]; onChangeLines: UpdateLines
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
  const removeSymbol = useCallback((symbol: string) => setWatchlist(current =>
    ({ ...current, symbols: current.symbols.filter(item => item !== symbol) })), [])
  function moveLine(id: number, step: -1 | 1) {
    onChangeLines(current => {
      const from = current.findIndex(line => line.id === id)
      const to = from + step
      if (from < 0 || to < 0 || to >= current.length) return current
      const next = [...current]
      next[from] = current[to]
      next[to] = current[from]
      return next
    })
  }
  const hasTimeframes = watchlist.timeframes.length > 0
  const intervals = hasTimeframes ? watchlist.timeframes : [null]
  const showTable = editing || (watchlist.symbols.length > 0 && hasTimeframes)

  return <section className="technical-dock" aria-label="Technical">
    <header className="technical-dock-header">
      <h2>Technical</h2>
      <button type="button" aria-expanded={editing} onClick={() => setEditing(current => !current)}>{editing ? 'Done' : 'Edit'}</button>
    </header>
    <div className="technical-dock-body">
      {editing && <div className="technical-editor">
        <SymbolSearch quotes={quotes} selected={watchlist.symbols} onAdd={symbol => setWatchlist(current =>
          current.symbols.includes(symbol) ? current : { ...current, symbols: [...current.symbols, symbol] })} />
        <TimeframeEditor selected={watchlist.timeframes}
          onChange={timeframes => setWatchlist(current => ({ ...current, timeframes }))} />
        <AddMovingAverage onChangeLines={onChangeLines} />
      </div>}
      {(!watchlist.symbols.length || !hasTimeframes) && <p>Add a symbol and timeframe in Edit.</p>}
      {showTable && <>
          {!lines.length && <p>Add a moving average in Edit.</p>}
          <table aria-label="Moving-average status and distance in pips">
            <thead><tr>
              <th scope="col">Symbol</th>
              <th scope="col">TF</th>
              {lines.map((line, index) => {
                const name = `${line.mode === 'exponential' ? 'EMA' : 'SMA'} ${line.length}`
                return <th key={line.id} scope="col">
                  {name}
                  {editing && <span className="technical-column-actions">
                    <button type="button" disabled={index === 0} aria-label={`Move ${name} left`} title={`Move ${name} left`}
                      onClick={() => moveLine(line.id, -1)}>←</button>
                    <button type="button" disabled={index === lines.length - 1} aria-label={`Move ${name} right`} title={`Move ${name} right`}
                      onClick={() => moveLine(line.id, 1)}>→</button>
                  </span>}
                </th>
              })}
            </tr></thead>
            <tbody>
              {watchlist.symbols.flatMap(item => intervals.map((interval, index) => {
                const key = `${item}:${interval}`
                const quote = bySymbol.get(item)
                const data = quote ? rows[key] : undefined
                const message = !interval ? 'No timeframe selected' : !connected ? 'Waiting for MT5…' : !quote ? 'Symbol unavailable' :
                  data === null ? 'Candle history unavailable' : 'Loading candles…'
                return <TechnicalRow key={key} symbol={item} timeframe={interval} lines={lines}
                  precision={quote?.precision} data={data} message={message}
                  onRemoveSymbol={editing && index === 0 ? removeSymbol : undefined} />
              }))}
            </tbody>
          </table>
      </>}
    </div>
  </section>
}
