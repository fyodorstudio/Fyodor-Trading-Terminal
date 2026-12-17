import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useDisplayClock } from '../../appearance/time-display/useDisplayClock'
import { getPipMultiplier } from '../../entry-trade/contracts/entry-trade-types'
import { useBridgeConnection } from '../../system-connectivity/bridge-status/bridge-status-context'
import { chartTimeframes, type ChartTimeframe } from '../contracts/ChartTimeframe'
import type { SymbolQuote } from '../contracts/SymbolQuote'
import { createMaLine, type MaLine } from '../indicators/ma/ma-preferences'
import { forexMajorsAndCrosses } from '../market-watch/symbol-classification'
import { TechnicalAlarmPopover } from './TechnicalAlarmPopover'
import { TechnicalCalculationGuide } from './TechnicalCalculationGuide'
import { isTechnicalComparisonAverage, technicalContexts, technicalRules, technicalTrends } from './technical-readings'
import { useTechnicalMonitor, type TechnicalReading } from './use-technical-monitor'
import './technical-dock.css'

const storageKey = 'fyodor.technical-watchlist.v1'
const pipFormat = new Intl.NumberFormat('en', { maximumFractionDigits: 1, useGrouping: false })
const consolidationRule = `At least ${technicalRules.priceCrossMinimum} side changes in the last ${technicalRules.priceCrossWindow} completed candles, with price within ${technicalRules.priceProximityInAtr} ATR(${technicalRules.atrPeriod}) of the moving average.`
const groupedSortValues = { context: technicalContexts, trend: technicalTrends }
type GroupedSortColumn = keyof typeof groupedSortValues
type Watchlist = { symbols: string[]; timeframes: ChartTimeframe[]; includeForex: boolean }
type UpdateLines = (update: (current: MaLine[]) => MaLine[]) => void
type SelectChart = (symbol: string, timeframe: ChartTimeframe) => void
type SortColumn = 'symbol' | 'timeframe' | 'sma200' | 'ema75' | 'crossover' | GroupedSortColumn | number
type DockSort = { column: Exclude<SortColumn, GroupedSortColumn>; direction: 'ascending' | 'descending' } |
  { column: GroupedSortColumn; first: number }

function compareSortValues(a: string | number | undefined, b: string | number | undefined, descending: boolean) {
  if (a === undefined) return b === undefined ? 0 : 1
  if (b === undefined) return -1
  const order = typeof a === 'string' && typeof b === 'string' ? a.localeCompare(b) : Number(a) - Number(b)
  return descending ? -order : order
}

function sortLabel(sort: DockSort) {
  if ('first' in sort) return `${groupedSortValues[sort.column][sort.first]} first`
  const descending = sort.direction === 'descending'
  switch (sort.column) {
    case 'symbol': return descending ? 'Z–A' : 'A–Z'
    case 'timeframe': return descending ? 'Longest first' : 'Shortest first'
    case 'crossover': return descending ? 'Newest' : 'Oldest'
    default: return descending ? 'High to low' : 'Low to high'
  }
}

function SortHeader({ column, label, title, sort, onSort, children }: {
  column: SortColumn; label: string; title?: string; sort: DockSort | null
  onSort: (column: SortColumn) => void; children?: ReactNode
}) {
  const sortId = useId()
  const selected = sort?.column === column ? sort : null
  const direction = selected && 'first' in selected ? 'other' : selected?.direction
  const indicator = direction === 'other' ? '↻' : direction === 'descending' ? '↓' : direction === 'ascending' ? '↑' : '↕'
  return <th scope="col" aria-sort={direction}>
    <button type="button" className="technical-sort-button" aria-label={label} aria-describedby={selected ? sortId : undefined}
      title={title} onClick={() => onSort(column)}>
      <span>{label}{selected && <span id={sortId} className="technical-sort-mode"> ({sortLabel(selected)})</span>}</span>
      <span className="technical-sort-indicator" aria-hidden="true">{indicator}</span>
    </button>
    {children}
  </th>
}

function readWatchlist(): Watchlist | null {
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey) ?? 'null')
    if (!Array.isArray(saved?.symbols) || !Array.isArray(saved?.timeframes)) return null
    return {
      symbols: [...new Set<string>(saved.symbols.filter((value: unknown) =>
        typeof value === 'string' && /^[A-Za-z0-9._#-]{1,64}$/.test(value)))],
      timeframes: [...new Set<ChartTimeframe>(saved.timeframes.filter((value: ChartTimeframe) => chartTimeframes.includes(value)))],
      includeForex: saved.includeForex === true,
    }
  } catch { return null }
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

function pips(value: number) {
  return value !== 0 && Math.abs(value) < 0.05 ? '<0.1' : pipFormat.format(Math.abs(value))
}

function gapLabel(gap: number) {
  const distance = pips(gap)
  if (distance === '<0.1') return `${distance} pips ${gap > 0 ? 'above' : 'below'}`
  return `${gap > 0 ? '+' : gap < 0 ? '−' : ''}${distance} pips`
}

function crossAge(crossedAt: number, now: number) {
  const minutes = Math.max(0, Math.floor((now - crossedAt) / 60_000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`
}

function touchLabel(barsSinceTouch: number | null | undefined) {
  if (barsSinceTouch === undefined) return ''
  if (barsSinceTouch === null) return ' No MA touch in the available closed candles.'
  if (barsSinceTouch === 0) return ' Last MA touch was on the latest completed candle.'
  return ` Last MA touch was ${barsSinceTouch} ${barsSinceTouch === 1 ? 'candle' : 'candles'} ago.`
}

function trendTitle(comparison: TechnicalReading['comparison'] | undefined) {
  if (!comparison?.trend) return 'Insufficient closed candle history for Trend.'
  if (comparison.trend !== 'Consolidation') {
    return `Price and the averages aligned for ${technicalRules.trendCloses} completed candles.`
  }
  if (comparison.recentCrosses >= technicalRules.trendCrossLimit) {
    return `EMA 75 and SMA 200 crossed ${comparison.recentCrosses} times in the last ${technicalRules.trendCrossWindow} completed candles.`
  }
  return `Price and the averages need to align for ${technicalRules.trendCloses} completed candles.`
}

const TechnicalRow = memo(function TechnicalRow({ symbol, timeframe, lines, precision, data, message,
  onRemoveSymbol, onSelectChart, active, now }: {
  symbol: string; timeframe: ChartTimeframe | null; lines: readonly MaLine[]; precision?: number
  data: TechnicalReading | undefined; message: string; now: number
  onRemoveSymbol?: (symbol: string) => void; onSelectChart?: SelectChart; active: boolean
}) {
  const displayClock = useDisplayClock()
  const pipMultiplier = getPipMultiplier(symbol, precision ?? 5)
  const comparison = data?.comparison
  const cross = comparison?.cross
  const crossedAt = data?.crossedAt
  const openChart = timeframe && onSelectChart ? () => onSelectChart(symbol, timeframe) : undefined
  return <tr data-active={active || undefined} data-chart-row={Boolean(openChart) || undefined} onClick={openChart && (event => {
    if (!(event.target as HTMLElement).closest('button')) openChart()
  })}>
    <th scope="row"><span className="technical-symbol-cell">
      {openChart ? <button type="button" className="technical-chart-link" aria-current={active || undefined}
        aria-label={`Open ${symbol} ${timeframe} chart`} onClick={openChart}>{symbol}</button> : symbol}
      {onRemoveSymbol && <button type="button" aria-label={`Remove symbol ${symbol}`}
        title={`Remove ${symbol} across all timeframes`} onClick={() => onRemoveSymbol(symbol)}>×</button>}
    </span></th>
    <td>{timeframe ?? '—'}</td>
    {data ? <>
      {data.readings.map((reading, index) => reading ?
        <td key={lines[index].id} data-status={reading.status}
          title={(reading.status === 'CONSOLIDATING' ? consolidationRule : 'Price distance in pips.') + touchLabel(reading.barsSinceTouch)}>
          {reading.status === 'CONSOLIDATING' ? reading.status : `${reading.status} (${pips(reading.distance * pipMultiplier)})`}
        </td> : <td key={lines[index].id}>Insufficient history</td>)}
      <td className="technical-crossover">
        {comparison ? <>
          <span className="technical-cross-event" data-direction={cross?.direction}
            title={crossedAt == null ? undefined : `${displayClock.utc(crossedAt)} · ${displayClock.zone}`}>
            {cross ? (cross.direction === 'up' ? '↑ Crossed up' : '↓ Crossed down') : 'No cross in history'}
            {crossedAt != null && <>
              {` · ${crossAge(crossedAt, now)} · confirmed `}
              <time dateTime={new Date(crossedAt).toISOString()}>
                {displayClock.utc(crossedAt, displayClock.date(crossedAt) === displayClock.date(now) ? 'time-short' : 'date-time')}
              </time>
            </>}
          </span>
          <span className="technical-gap" title="EMA 75 minus SMA 200. Positive means EMA 75 is above SMA 200.">
            Gap {gapLabel(comparison.gap * pipMultiplier)}
          </span>
        </> : 'Insufficient history'}
      </td>
      <td>{comparison?.context ?? '—'}</td>
      <td data-trend={comparison?.trend ?? undefined} title={trendTitle(comparison)}>{comparison?.trend ?? '—'}</td>
    </> : <td colSpan={lines.length + 3}>{message}</td>}
  </tr>
})

export function TechnicalDock({ symbol, timeframe, quotes, lines, onChangeLines, onSelectChart, visible = true }: {
  symbol: string; timeframe: ChartTimeframe; quotes: SymbolQuote[]; lines: readonly MaLine[]; onChangeLines: UpdateLines
  onSelectChart: SelectChart; visible?: boolean
}) {
  const { brokerId } = useBridgeConnection()
  const [saved, setSaved] = useState(readWatchlist)
  const defaults: Watchlist = useMemo(() => ({ symbols: symbol ? [symbol] : [], timeframes: [timeframe], includeForex: false }), [symbol, timeframe])
  if (visible && saved === null) setSaved(defaults)
  const watchlist = saved ?? defaults
  const [editing, setEditing] = useState(false)
  const [trendsOnly, setTrendsOnly] = useState(false)
  const [showCalculations, setShowCalculations] = useState(false)
  const calculationsId = useId()
  const body = useRef<HTMLDivElement>(null)
  const [sort, setSort] = useState<DockSort | null>(null)
  const [now, setNow] = useState(Date.now)
  const bySymbol = useMemo(() => new Map(quotes.map(quote => [quote.symbol, quote])), [quotes])
  const forex = useMemo(() => forexMajorsAndCrosses(quotes, brokerId), [quotes, brokerId])
  const watchedSymbols = [...new Set([...watchlist.symbols, ...(watchlist.includeForex ? forex.symbols : [])])]
  const available = watchedSymbols.filter(item => bySymbol.has(item)).join(' ')
  const { columns, connected, rows, readings, alarm } = useTechnicalMonitor(visible, available, watchlist.timeframes, lines)
  useEffect(() => {
    if (!saved) return
    try { window.localStorage.setItem(storageKey, JSON.stringify(saved)) }
    catch { /* The watchlist still works for this session. */ }
  }, [saved])
  useEffect(() => {
    if (!visible) return
    const update = () => setNow(Date.now())
    const initial = window.setTimeout(update, 0)
    const timer = window.setInterval(update, 15_000)
    return () => { window.clearTimeout(initial); window.clearInterval(timer) }
  }, [visible])
  const setWatchlist = (update: (current: Watchlist) => Watchlist) => setSaved(current => update(current ?? defaults))
  const removeSymbol = useCallback((symbol: string) => setSaved(current => current &&
    ({ ...current, symbols: current.symbols.filter(item => item !== symbol) })), [])
  function moveLine(id: number, step: -1 | 1) {
    onChangeLines(current => {
      const movable = current.flatMap((line, index) => isTechnicalComparisonAverage(line) ? [] : [index])
      const position = movable.findIndex(index => current[index].id === id)
      const from = movable[position], to = movable[position + step]
      if (from === undefined || to === undefined) return current
      const next = [...current]
      next[from] = current[to]
      next[to] = current[from]
      return next
    })
  }
  const hasTimeframes = watchlist.timeframes.length > 0
  const intervals = hasTimeframes ? watchlist.timeframes : [null]
  const showTable = editing || (watchedSymbols.length > 0 && hasTimeframes)
  const filterTrends = trendsOnly && !editing
  const watchlistRows = watchedSymbols.flatMap(item => intervals.map((interval, index) => ({ item, interval, index, key: `${item}:${interval}` })))
  const visibleRows = filterTrends ? watchlistRows.filter(({ key }) => {
    const trend = readings[key]?.comparison?.trend
    return trend === 'Up' || trend === 'Down'
  }) : watchlistRows
  const activeSort = typeof sort?.column === 'number' && !columns.lines.slice(2).some(line => line.id === sort.column) ? null : sort
  function sortBy(column: SortColumn) {
    if (column === 'context' || column === 'trend') {
      const first = activeSort?.column === column ? (activeSort.first + 1) % groupedSortValues[column].length : 0
      setSort({ column, first })
    } else {
      const direction = activeSort?.column === column
        ? (activeSort.direction === 'ascending' ? 'descending' : 'ascending')
        : column === 'crossover' ? 'descending' : 'ascending'
      setSort({ column, direction })
    }
  }
  if (activeSort) {
    const maIndex = activeSort.column === 'sma200' ? columns.pair.sma : activeSort.column === 'ema75' ? columns.pair.ema :
      columns.lines.findIndex(line => line.id === activeSort.column)
    const sortValue = ({ item, interval, key }: typeof visibleRows[number]) => {
      const reading = readings[key]
      switch (activeSort.column) {
        case 'symbol': return item
        case 'timeframe': return interval ? chartTimeframes.indexOf(interval) : undefined
        case 'crossover': return reading?.crossedAt ?? undefined
        case 'context':
        case 'trend': {
          const groups: readonly string[] = groupedSortValues[activeSort.column]
          const value = reading?.comparison?.[activeSort.column]
          return value ? (groups.indexOf(value) - activeSort.first + groups.length) % groups.length : undefined
        }
        default: {
          const distance = reading?.readings[maIndex]?.distance
          return distance === undefined ? undefined : distance * getPipMultiplier(item, bySymbol.get(item)?.precision ?? 5)
        }
      }
    }
    const descending = 'direction' in activeSort && activeSort.direction === 'descending'
    const values = new Map(visibleRows.map(row => [row.key, sortValue(row)]))
    visibleRows.sort((a, b) => compareSortValues(values.get(a.key), values.get(b.key), descending))
  }

  return <section className="technical-dock" aria-label="Technical" hidden={!visible}>
    <header className="technical-dock-header">
      <h2>Technical</h2>
      <div className="technical-watchlist-controls">
        {!editing && showTable && <label className="technical-trends-filter">
          <input type="checkbox" checked={trendsOnly} onChange={event => setTrendsOnly(event.currentTarget.checked)} /> Trends only
        </label>}
        <button type="button" aria-expanded={editing} onClick={() => setEditing(current => !current)}>{editing ? 'Done' : 'Edit'}</button>
        {visible && <>
          <TechnicalAlarmPopover alarm={alarm} timeframes={watchlist.timeframes} />
          <button type="button" aria-expanded={showCalculations} aria-controls={showCalculations ? calculationsId : undefined}
            onClick={() => {
              if (!showCalculations && body.current) body.current.scrollTop = 0
              setShowCalculations(!showCalculations)
            }}>How it’s calculated</button>
        </>}
      </div>
    </header>
    {visible && <div className="technical-dock-body" ref={body}>
      {showCalculations && <TechnicalCalculationGuide id={calculationsId} />}
      {editing && <div className="technical-editor">
        <fieldset className="technical-watchlist">
          <legend>Forex preset</legend>
          <label><input type="checkbox" checked={watchlist.includeForex} onChange={event => {
            const includeForex = event.currentTarget.checked
            setWatchlist(current => ({ ...current, includeForex,
              timeframes: includeForex && !current.timeframes.length ? ['H1'] : current.timeframes }))
          }} /> FX majors &amp; crosses</label>
        </fieldset>
        <SymbolSearch quotes={quotes} selected={watchedSymbols} onAdd={symbol => setWatchlist(current =>
          current.symbols.includes(symbol) ? current : { ...current, symbols: [...current.symbols, symbol] })} />
        <TimeframeEditor selected={watchlist.timeframes}
          onChange={timeframes => setWatchlist(current => ({ ...current, timeframes }))} />
        <AddMovingAverage onChangeLines={onChangeLines} />
      </div>}
      {watchlist.includeForex && <div className="technical-coverage">
        <span>{forex.symbols.length} FX pairs visible in MT5 Market Watch</span>
        {forex.missing.length > 0 && <details>
          <summary>{forex.missing.length} missing from Market Watch</summary>
          <p>{forex.missing.join(', ')}</p>
        </details>}
      </div>}
      {(!watchedSymbols.length || !hasTimeframes) && <p>Add a symbol and timeframe in Edit.</p>}
      {showTable && <>
          <table aria-label="Technical watchlist">
            <thead><tr>
              <SortHeader column="symbol" label="Symbol" sort={activeSort} onSort={sortBy} />
              <SortHeader column="timeframe" label="TF" sort={activeSort} onSort={sortBy} />
              {columns.lines.map((line, index) => {
                const name = `${line.mode === 'exponential' ? 'EMA' : 'SMA'} ${line.length}`
                const column = index === columns.pair.sma ? 'sma200' : index === columns.pair.ema ? 'ema75' : line.id
                return <SortHeader key={column} column={column} label={name} title="Sort by price distance in pips" sort={activeSort} onSort={sortBy}>
                  {editing && typeof column === 'number' && <span className="technical-column-actions">
                    <button type="button" disabled={index === 2} aria-label={`Move ${name} left`} title={`Move ${name} left`}
                      onClick={() => moveLine(line.id, -1)}>←</button>
                    <button type="button" disabled={index === columns.lines.length - 1} aria-label={`Move ${name} right`} title={`Move ${name} right`}
                      onClick={() => moveLine(line.id, 1)}>→</button>
                  </span>}
                </SortHeader>
              })}
              <SortHeader column="crossover" label="Crossover" title="Sort by the last confirmed crossover" sort={activeSort} onSort={sortBy} />
              <SortHeader column="context" label="Context" title="Group rows by change in the MA gap" sort={activeSort} onSort={sortBy} />
              <SortHeader column="trend" label="Trend" title="Group rows by confirmed trend" sort={activeSort} onSort={sortBy} />
            </tr></thead>
            <tbody>
              {filterTrends && visibleRows.length === 0 &&
                <tr><td colSpan={columns.lines.length + 5}>No confirmed trends to show.</td></tr>}
              {visibleRows.map(({ item, interval, index, key }) => {
                const quote = bySymbol.get(item)
                const message = !interval ? 'No timeframe selected' : !connected ? 'Waiting for MT5…' : !quote ? 'Symbol unavailable' :
                  rows[key] === null ? 'Candle history unavailable' : 'Loading candles…'
                return <TechnicalRow key={key} symbol={item} timeframe={interval} lines={columns.lines}
                  precision={quote?.precision} data={readings[key]} message={message} now={now}
                  active={item === symbol && interval === timeframe} onSelectChart={quote ? onSelectChart : undefined}
                  onRemoveSymbol={editing && index === 0 && watchlist.symbols.includes(item) ? removeSymbol : undefined} />
              })}
            </tbody>
          </table>
      </>}
    </div>}
  </section>
}
