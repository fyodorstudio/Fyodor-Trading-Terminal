import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useDisplayClock } from '../../appearance/time-display/useDisplayClock'
import { getPipMultiplier } from '../../entry-trade/contracts/entry-trade-types'
import { useBridgeConnection } from '../../system-connectivity/bridge-status/bridge-status-context'
import { chartTimeframes, type ChartTimeframe } from '../contracts/ChartTimeframe'
import type { SymbolQuote } from '../contracts/SymbolQuote'
import { createMaLine, normalizeMaLines, type MaLine } from '../indicators/ma/ma-preferences'
import { marketCategories, type MarketWatchFilter } from '../market-watch/market-watch-preferences'
import { hasMarketWatchFolders, isForexMajorOrCross, marketWatchCategory, marketWatchFilterLabel } from '../market-watch/symbol-classification'
import { TechnicalAlarmPopover } from './TechnicalAlarmPopover'
import { TechnicalCalculationGuide } from './TechnicalCalculationGuide'
import { isTechnicalComparisonAverage, technicalContexts, technicalRules, technicalTrends } from './technical-readings'
import { useTechnicalMonitor, type TechnicalReading } from './use-technical-monitor'
import './technical-dock.css'

const storageKey = 'fyodor.technical-watchlist.v1'
const pipFormat = new Intl.NumberFormat('en', { maximumFractionDigits: 1, useGrouping: false })
const consolidationRule = `At least ${technicalRules.priceCrossMinimum} side changes in the last ${technicalRules.priceCrossWindow} completed candles, with price within ${technicalRules.priceProximityInAtr} ATR(${technicalRules.atrPeriod}) of the moving average.`
const groupedSortValues = { context: technicalContexts, trend: technicalTrends }
const presetCategories = marketCategories.filter(category => category !== 'all' && category !== 'favourites')
type GroupedSortColumn = keyof typeof groupedSortValues
type Watchlist = { symbols: string[]; excluded: string[]; timeframes: ChartTimeframe[]; presets: MarketWatchFilter[];
  maLines: MaLine[]; includeForex?: true }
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
    default: return descending ? 'Farthest first' : 'Closest first'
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
    const presets = Array.isArray(saved.presets) ? saved.presets.filter((value: unknown) =>
      typeof value === 'string' && (value.startsWith('folder:') || presetCategories.some(category => category === value))) : []
    const symbolList = (value: unknown) => Array.isArray(value)
      ? [...new Set(value.filter((item): item is string => typeof item === 'string' && /^[A-Za-z0-9._#-]{1,64}$/.test(item)))] : []
    return {
      symbols: symbolList(saved.symbols),
      excluded: symbolList(saved.excluded),
      timeframes: [...new Set<ChartTimeframe>(saved.timeframes.filter((value: ChartTimeframe) => chartTimeframes.includes(value)))],
      presets: [...new Set<MarketWatchFilter>(presets)],
      maLines: normalizeMaLines(saved.maLines).filter(line => !isTechnicalComparisonAverage(line)),
      includeForex: saved.includeForex === true ? true : undefined,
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

function PresetEditor({ groups, available, selected, onChange }: {
  groups: ReadonlyMap<MarketWatchFilter, string[]>; available: readonly MarketWatchFilter[]
  selected: MarketWatchFilter[]; onChange: (presets: MarketWatchFilter[]) => void
}) {
  const [pending, setPending] = useState('')
  const options = available.filter(category => !selected.includes(category))
  const selection = options.find(category => category === pending)
  return <fieldset className="technical-watchlist">
    <legend>Market Watch presets</legend>
    <div className="technical-watchlist-controls">
      {selected.map(category => {
        const label = marketWatchFilterLabel(category)
        return <button key={category} type="button" aria-label={`Remove ${label} preset`}
          onClick={() => onChange(selected.filter(item => item !== category))}>{label} ({groups.get(category)?.length ?? 0}) ×</button>
      })}
      <select aria-label="Market Watch category to add" value={selection ?? ''} disabled={!options.length}
        onChange={event => setPending(event.currentTarget.value)}>
        <option value="">Select category</option>
        {options.map(category => <option key={category} value={category}>
          {marketWatchFilterLabel(category)} ({groups.get(category)?.length ?? 0})
        </option>)}
      </select>
      <button type="button" aria-label="Add preset" disabled={!selection} onClick={() => {
        if (!selection) return
        onChange([...selected, selection])
        setPending('')
      }}>Add</button>
    </div>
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

function AddMovingAverage({ lines, onAdd }: { lines: readonly MaLine[]; onAdd: (mode: MaLine['mode'], length: number) => void }) {
  const [mode, setMode] = useState<MaLine['mode']>('exponential')
  const [period, setPeriod] = useState('')
  const length = Number(period)
  const valid = Number.isSafeInteger(length) && length > 0 && !lines.some(line => line.mode === mode && line.length === length)
  return <form onSubmit={event => {
    event.preventDefault()
    if (!valid) return
    onAdd(mode, length)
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

function contextTitle(comparison: TechnicalReading['comparison'] | undefined) {
  if (!comparison?.context) return undefined
  const direction = comparison.context === 'Expanding' ? 'widened' : 'narrowed'
  const amount = comparison.contextStrength === null ? '' : ` by ${comparison.contextStrength.toPrecision(2)} × ATR(${technicalRules.atrPeriod})`
  return `Gap ${direction}${amount} over ${technicalRules.gapLookback} completed candle intervals.`
}

const TechnicalRow = memo(function TechnicalRow({ symbol, timeframe, lines, precision, data, message,
  onRemoveSymbol, onExcludeSymbol, onSelectChart, active, now }: {
  symbol: string; timeframe: ChartTimeframe | null; lines: readonly MaLine[]; precision?: number
  data: TechnicalReading | undefined; message: string; now: number
  onRemoveSymbol?: (symbol: string) => void; onExcludeSymbol: (symbol: string) => void; onSelectChart?: SelectChart; active: boolean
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
      <button type="button" aria-label={`Exclude ${symbol}`} title={`Exclude ${symbol} across all timeframes`}
        onClick={() => onExcludeSymbol(symbol)}>Exclude</button>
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
      <td title={contextTitle(comparison)}>{comparison?.context ?? '—'}</td>
      <td data-trend={comparison?.trend ?? undefined} title={trendTitle(comparison)}>{comparison?.trend ?? '—'}</td>
    </> : <td colSpan={lines.length + 3}>{message}</td>}
  </tr>
})

export function TechnicalDock({ symbol, timeframe, quotes, onSelectChart, visible = true }: {
  symbol: string; timeframe: ChartTimeframe; quotes: SymbolQuote[]
  onSelectChart: SelectChart; visible?: boolean
}) {
  const { brokerId } = useBridgeConnection()
  const [saved, setSaved] = useState(readWatchlist)
  const defaults: Watchlist = useMemo(() => ({
    symbols: symbol ? [symbol] : [], excluded: [], timeframes: [timeframe], presets: [], maLines: [],
  }), [symbol, timeframe])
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
  const { groups, availablePresets, migratedPresets } = useMemo(() => {
    const nativeFolders = hasMarketWatchFolders(quotes, brokerId)
    const groups = new Map<MarketWatchFilter, string[]>()
    const migratedPresets = new Set<MarketWatchFilter>()
    if (watchlist.includeForex && !nativeFolders && quotes.length) {
      migratedPresets.add('majors')
      migratedPresets.add('crosses')
    }
    for (const quote of quotes) {
      const category = marketWatchCategory(quote, nativeFolders, brokerId)
      if (category === 'all') continue
      const group = groups.get(category)
      if (group) group.push(quote.symbol)
      else groups.set(category, [quote.symbol])
      if (watchlist.includeForex && nativeFolders && isForexMajorOrCross(quote, brokerId)) migratedPresets.add(category)
    }
    const availablePresets = nativeFolders ? [...groups.keys()] : presetCategories.filter(category => groups.has(category))
    return { groups, availablePresets, migratedPresets }
  }, [quotes, brokerId, watchlist.includeForex])
  if (saved?.includeForex && migratedPresets.size) {
    setSaved({ ...saved, presets: [...new Set([...saved.presets, ...migratedPresets])], includeForex: undefined })
  }
  const presetSymbols = new Set(watchlist.presets.flatMap(category => groups.get(category) ?? []))
  const watchedSymbols = [...new Set([...watchlist.symbols, ...presetSymbols])]
  const excluded = new Set(watchlist.excluded)
  const excludedSymbols = watchedSymbols.filter(item => excluded.has(item))
  const available = watchedSymbols.filter(item => !excluded.has(item) && bySymbol.has(item)).join(' ')
  const { columns, connected, rows, readings, alarm } = useTechnicalMonitor(visible, available, watchlist.timeframes, watchlist.maLines)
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
  const excludeSymbol = useCallback((symbol: string) => setSaved(current => current && !current.excluded.includes(symbol)
    ? { ...current, excluded: [...current.excluded, symbol] } : current), [])
  function moveLine(id: number, step: -1 | 1) {
    setWatchlist(current => {
      const from = current.maLines.findIndex(line => line.id === id), to = from + step
      if (from < 0 || to < 0 || to >= current.maLines.length) return current
      const maLines = [...current.maLines]
      maLines[from] = current.maLines[to]
      maLines[to] = current.maLines[from]
      return { ...current, maLines }
    })
  }
  const hasTimeframes = watchlist.timeframes.length > 0
  const intervals = hasTimeframes ? watchlist.timeframes : [null]
  const showTable = editing || (watchedSymbols.length > 0 && hasTimeframes)
  const filterTrends = trendsOnly && !editing
  const watchlistRows = watchedSymbols.filter(item => !excluded.has(item))
    .flatMap(item => intervals.map((interval, index) => ({ item, interval, index, key: `${item}:${interval}` })))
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
        : column === 'symbol' || column === 'timeframe' ? 'ascending' : 'descending'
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
          return distance === undefined ? undefined : Math.abs(distance * getPipMultiplier(item, bySymbol.get(item)?.precision ?? 5))
        }
      }
    }
    const descending = 'direction' in activeSort && activeSort.direction === 'descending'
    const values = new Map(visibleRows.map(row => [row.key, sortValue(row)]))
    visibleRows.sort((a, b) => {
      const order = compareSortValues(values.get(a.key), values.get(b.key), descending)
      if (order || activeSort.column !== 'context') return order
      return compareSortValues(readings[a.key]?.comparison?.contextStrength ?? undefined,
        readings[b.key]?.comparison?.contextStrength ?? undefined, true)
    })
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
        <PresetEditor groups={groups} available={availablePresets} selected={watchlist.presets}
          onChange={presets => setWatchlist(current => {
            const added = presets.find(category => !current.presets.includes(category))
            const members = added && new Set(groups.get(added))
            return { ...current, presets, includeForex: undefined,
              excluded: members ? current.excluded.filter(item => !members.has(item)) : current.excluded,
              timeframes: added && !current.timeframes.length ? ['H1'] : current.timeframes }
          })} />
        <SymbolSearch quotes={quotes} selected={watchedSymbols} onAdd={symbol => setWatchlist(current =>
          current.symbols.includes(symbol) ? current : { ...current, symbols: [...current.symbols, symbol] })} />
        <TimeframeEditor selected={watchlist.timeframes}
          onChange={timeframes => setWatchlist(current => ({ ...current, timeframes }))} />
        <AddMovingAverage lines={columns.lines} onAdd={(mode, length) => setWatchlist(current => ({
          ...current, maLines: [...current.maLines, { ...createMaLine(columns.lines), mode, length }],
        }))} />
      </div>}
      {watchlist.presets.length > 0 && <div className="technical-coverage">
        {presetSymbols.size} {presetSymbols.size === 1 ? 'symbol' : 'symbols'} from Market Watch presets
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
                return <SortHeader key={column} column={column} label={name} title="Sort by absolute price distance in pips" sort={activeSort} onSort={sortBy}>
                  {editing && typeof column === 'number' && <span className="technical-column-actions">
                    <button type="button" disabled={index === 2} aria-label={`Move ${name} left`} title={`Move ${name} left`}
                      onClick={() => moveLine(line.id, -1)}>←</button>
                    <button type="button" disabled={index === columns.lines.length - 1} aria-label={`Move ${name} right`} title={`Move ${name} right`}
                      onClick={() => moveLine(line.id, 1)}>→</button>
                    <button type="button" aria-label={`Remove ${name} column`} title={`Remove ${name} column`}
                      onClick={() => setWatchlist(current => ({ ...current, maLines: current.maLines.filter(item => item.id !== line.id) }))}>×</button>
                  </span>}
                </SortHeader>
              })}
              <SortHeader column="crossover" label="Crossover" title="Sort by the last confirmed crossover" sort={activeSort} onSort={sortBy} />
              <SortHeader column="context" label="Context" title="Group by MA gap direction and rank the largest changes first" sort={activeSort} onSort={sortBy} />
              <SortHeader column="trend" label="Trend" title="Group rows by confirmed trend" sort={activeSort} onSort={sortBy} />
            </tr></thead>
            <tbody>
              {visibleRows.length === 0 && watchedSymbols.length > 0 &&
                <tr><td colSpan={columns.lines.length + 5}>{watchlistRows.length ? 'No confirmed trends to show.' : 'No included symbols.'}</td></tr>}
              {visibleRows.map(({ item, interval, index, key }) => {
                const quote = bySymbol.get(item)
                const message = !interval ? 'No timeframe selected' : !connected ? 'Waiting for MT5…' : !quote ? 'Symbol unavailable' :
                  rows[key] === null ? 'Candle history unavailable' : 'Loading candles…'
                return <TechnicalRow key={key} symbol={item} timeframe={interval} lines={columns.lines}
                  precision={quote?.precision} data={readings[key]} message={message} now={now}
                  active={item === symbol && interval === timeframe} onSelectChart={quote ? onSelectChart : undefined} onExcludeSymbol={excludeSymbol}
                  onRemoveSymbol={editing && index === 0 && watchlist.symbols.includes(item) ? removeSymbol : undefined} />
              })}
            </tbody>
          </table>
      </>}
      {excludedSymbols.length > 0 && <section className="technical-excluded" aria-label="Excluded symbols">
        <h3>Excluded symbols</h3>
        <ul>{excludedSymbols.map(item => <li key={item}>{item}
          <button type="button" aria-label={`Include ${item}`} onClick={() => setWatchlist(current => ({
            ...current, excluded: current.excluded.filter(symbol => symbol !== item),
          }))}>Include</button>
        </li>)}</ul>
      </section>}
    </div>}
  </section>
}
