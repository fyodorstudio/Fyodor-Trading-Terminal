import { memo, useCallback, useEffect, useId, useMemo, useState } from 'react'
import type { SymbolQuote } from '../contracts/SymbolQuote'
import type { FeedStatus } from '../mt5-feed/use-mt5-market-data'
import { marketCategories, readMarketWatchPreferences, saveMarketWatchPreferences, toggleMarketFavourite, updateFavouriteSections, type FavouriteSection, type FavouriteSectionAction, type MarketSort, type MarketWatchDisplayMode, type MarketWatchFilter } from './market-watch-preferences'
import { FavouriteSections } from './FavouriteSections'
import { hasMarketWatchFolders, marketWatchCategory, marketWatchFilterLabel } from './symbol-classification'
import { sortMarketQuotes } from './market-watch-sort'
import './market-watch-panel.css'
import { MarketWatchDate } from './MarketWatchDate'
import { useMarketWatchHistory } from './use-market-watch-history'
import { brokerClockProfile } from '../../appearance/time-display/chart-clock'
import { formatMarketMetric, marketMetricValue, type MarketWatchMetric } from './market-watch-metric'

type MarketWatchPanelProps = {
  symbols: SymbolQuote[]
  selectedSymbol: string
  status: FeedStatus
  error: string | null
  onSelect: (symbol: string) => void
  metric: MarketWatchMetric
  onMetricChange: (metric: MarketWatchMetric) => void
  visible?: boolean
  brokerId?: string | null
  preferencesTerminalId?: string
  externalQuery?: string
  generation?: number
  searchRequest?: { query: string; revision: number } | null
}

export const MarketWatchPanel = memo(function MarketWatchPanel(props: MarketWatchPanelProps) {
  return <BrokerMarketWatch key={`${props.brokerId}:${props.preferencesTerminalId}`} {...props} />
})

function BrokerMarketWatch({ visible = true, searchRequest, ...props }: MarketWatchPanelProps) {
  const [query, setQuery] = useState('')
  const [date, setDate] = useState<string | null>(null)
  const [preferences, setPreferences] = useState(() => readMarketWatchPreferences(props.brokerId, props.preferencesTerminalId))
  const [appliedSearchRequest, setAppliedSearchRequest] = useState<MarketWatchPanelProps['searchRequest']>()
  if (searchRequest && searchRequest !== appliedSearchRequest) {
    setAppliedSearchRequest(searchRequest)
    setQuery(searchRequest.query)
    setPreferences(current => current.category === 'all' ? current : { ...current, category: 'all' })
  }
  useEffect(() => saveMarketWatchPreferences(preferences, props.brokerId, props.preferencesTerminalId),
    [preferences, props.brokerId, props.preferencesTerminalId])
  const favourites = useMemo(() => new Set(preferences.favourites), [preferences.favourites])
  const toggleFavourite = useCallback((symbol: string) => {
    setPreferences(current => toggleMarketFavourite(current, symbol))
  }, [])
  const organizeFavourites = useCallback((action: FavouriteSectionAction) => {
    setPreferences(current => updateFavouriteSections(current, action))
  }, [])
  const setSelectedCategory = useCallback((category: MarketWatchFilter) => {
    setPreferences(current => current.category === category ? current : { ...current, category })
  }, [])
  const setSort = useCallback((sort: MarketSort) => {
    setPreferences(current => current.sort === sort ? current : { ...current, sort })
  }, [])
  const setDisplayMode = useCallback((displayMode: MarketWatchDisplayMode) => {
    setPreferences(current => current.displayMode === displayMode ? current : { ...current, displayMode })
  }, [])
  // Keep the controls' state mounted, but do no row/filter work while collapsed.
  return visible ? <MarketWatchContents {...props} query={props.externalQuery ?? query} onQueryChange={setQuery}
    date={props.metric === 'daily' ? date : null} onDateChange={setDate}
    selectedCategory={preferences.category} onCategoryChange={setSelectedCategory}
    favourites={favourites} onToggleFavourite={toggleFavourite} sections={preferences.sections} onOrganizeFavourites={organizeFavourites}
    sort={preferences.sort} onSortChange={setSort} displayMode={preferences.displayMode} onDisplayModeChange={setDisplayMode} /> : null
}

function MarketWatchContents({ symbols: liveSymbols, selectedSymbol, status, error, onSelect, metric, onMetricChange, brokerId, generation = 0,
  query, onQueryChange, externalQuery, date, onDateChange, selectedCategory: savedCategory, onCategoryChange, favourites, onToggleFavourite,
  sections, onOrganizeFavourites, sort: savedSort, onSortChange, displayMode, onDisplayModeChange }: MarketWatchPanelProps & {
  query: string; onQueryChange: (query: string) => void
  date: string | null; onDateChange: (date: string | null) => void
  selectedCategory: MarketWatchFilter; onCategoryChange: (category: MarketWatchFilter) => void
  favourites: ReadonlySet<string>; onToggleFavourite: (symbol: string) => void
  sections: FavouriteSection[]; onOrganizeFavourites: (action: FavouriteSectionAction) => void
  sort: MarketSort; onSortChange: (sort: MarketSort) => void
  displayMode: MarketWatchDisplayMode; onDisplayModeChange: (mode: MarketWatchDisplayMode) => void
}) {
  const sortOptionsId = useId()
  const showSpread = metric === 'spread'
  const dailyAvailable = !showSpread && Boolean(brokerClockProfile(brokerId ?? null))
  const { quotes: symbols, message: historyMessage, retry } = useMarketWatchHistory(liveSymbols, dailyAvailable ? date : null, brokerId, generation, selectedSymbol)
  const sort = showSpread && savedSort === 'biggest' ? 'highest' : savedSort
  const nativeFolders = hasMarketWatchFolders(symbols, brokerId)
  const categoryForQuote = useCallback((quote: SymbolQuote) =>
    marketWatchCategory(quote, nativeFolders, brokerId), [nativeFolders, brokerId])
  const categoryCounts = useMemo(() => {
    const counts = new Map<MarketWatchFilter, number>([['all', symbols.length], ['favourites', 0]])
    const increment = (category: MarketWatchFilter) => counts.set(category, (counts.get(category) ?? 0) + 1)
    for (const quote of symbols) {
      if (favourites.has(quote.symbol)) increment('favourites')
      const category = categoryForQuote(quote)
      if (category !== 'all') increment(category)
    }
    return counts
  }, [symbols, favourites, categoryForQuote])
  const selectedCategory = categoryCounts.has(savedCategory)
    || (!nativeFolders && !savedCategory.startsWith('folder:')) ? savedCategory : 'all'
  const availableCategories = useMemo((): MarketWatchFilter[] => {
    if (nativeFolders) {
      const folders = [...categoryCounts.keys()].filter(category => category.startsWith('folder:'))
      return ['all', 'favourites', ...folders]
    }
    return marketCategories.filter(category => categoryCounts.has(category) || category === selectedCategory)
  }, [nativeFolders, categoryCounts, selectedCategory])
  const [sortOpen, setSortOpen] = useState(false)
  const [sortPass, setSortPass] = useState(0)
  const values = useMemo(() => new Map(symbols.map(quote => [quote.symbol,
    showSpread && status !== 'live' ? null : marketMetricValue(quote, metric)])), [symbols, metric, showSpread, status])
  const rankKey = `${brokerId}:${generation}:${date}:${selectedCategory}:${query}:${metric}:${sort}:${sortPass}`
  const [ranking, setRanking] = useState<{ key: string; values: Map<string, number | null> }>(() => ({ key: '', values: new Map() }))
  let rankValues = ranking.values
  if (ranking.key !== rankKey) {
    rankValues = values
    setRanking({ key: rankKey, values: rankValues })
  } else {
    // Fill previously unavailable anchors once. Live prices then update in place;
    // choosing a sort again takes a fresh ranking without rows jumping under clicks.
    const ready = [...values].filter(([symbol, value]) => value != null && ranking.values.get(symbol) == null)
    if (ready.length) {
      rankValues = new Map(ranking.values)
      ready.forEach(([symbol, value]) => rankValues.set(symbol, value))
      setRanking({ key: rankKey, values: rankValues })
    }
  }
  const sortValues = useMemo(() => new Map([...values].map(([symbol, value]) => [symbol,
    value == null ? null : rankValues.get(symbol) ?? value])), [values, rankValues])

  const filteredSymbols = useMemo(() => {
    const normalized = query.trim().toLowerCase()
    return symbols.filter((quote) => {
      if (selectedCategory === 'favourites') {
        if (!favourites.has(quote.symbol)) return false
      } else if (selectedCategory !== 'all') {
        if (categoryForQuote(quote) !== selectedCategory) return false
      }
      if (!normalized) return true
      return (
        quote.symbol.toLowerCase().includes(normalized) ||
        quote.description.toLowerCase().includes(normalized)
      )
    })
  }, [query, selectedCategory, symbols, favourites, categoryForQuote])
  const sortedSymbols = useMemo(() => sortMarketQuotes(filteredSymbols, sort, sortValues), [filteredSymbols, sort, sortValues])
  const groupedSymbols = useMemo(() => {
    if (!nativeFolders || selectedCategory !== 'all') return null
    const groups = new Map<MarketWatchFilter, SymbolQuote[]>()
    for (const quote of sortedSymbols) {
      const category = categoryForQuote(quote)
      const group = groups.get(category)
      if (group) group.push(quote)
      else groups.set(category, [quote])
    }
    return groups
  }, [nativeFolders, selectedCategory, sortedSymbols, categoryForQuote])
  const renderRow = (quote: SymbolQuote) => <MarketWatchRow key={quote.symbol} quote={quote} selected={quote.symbol === selectedSymbol}
    metric={metric} value={values.get(quote.symbol) ?? null} onSelect={onSelect} displayMode={displayMode}
    favourite={favourites.has(quote.symbol)} onToggleFavourite={onToggleFavourite} />
  const sortOptions: [MarketSort, string][] = showSpread ? [['lowest', 'Spread: narrowest first'], ['highest', 'Spread: widest first']]
    : [['highest', 'Daily change: highest first'], ['lowest', 'Daily change: lowest first'], ['biggest', 'Biggest move: either direction']]
  if (selectedCategory === 'favourites') sortOptions.push(['saved', 'Saved order'])
  const sortArrow = sort === 'highest' ? ' ↓' : sort === 'lowest' ? ' ↑' : sort === 'biggest' ? ' ↕' : ''

  return (
    <aside className="market-watch" aria-label="Market Watch">
      {externalQuery === undefined && <label className="market-watch-search">
        <span aria-hidden="true">⌕</span>
        <input
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder="Search symbols or names"
          aria-label="Search symbols"
        />
      </label>}

      <div className="market-watch-categories">
        <select
          className="market-watch-category-select"
          aria-label="Symbol category filter"
          value={selectedCategory}
          onChange={(event) => onCategoryChange(event.target.value as MarketWatchFilter)}
        >
          {availableCategories.map((cat) => (
            <option key={cat} value={cat}>{marketWatchFilterLabel(cat)} ({categoryCounts.get(cat) ?? 0})</option>
          ))}
        </select>
      </div>

      {dailyAvailable && <MarketWatchDate date={date} onChange={onDateChange} brokerId={brokerId} />}
      <div className="market-watch-columns">
        <div className="market-watch-sort" onBlur={event => {
          if (!event.currentTarget.contains(event.relatedTarget)) setSortOpen(false)
        }} onKeyDown={event => { if (event.key === 'Escape') { setSortOpen(false); event.currentTarget.querySelector('button')?.focus() } }}>
          <button type="button" aria-label="Symbol display and sorting" aria-expanded={sortOpen} aria-controls={sortOptionsId}
            onClick={() => setSortOpen(open => !open)}>{displayMode === 'name' ? 'Name' : 'Symbol'} ▾</button>
          {sortOpen && <div className="market-watch-sort-options" id={sortOptionsId}>
            <div className="market-watch-display-modes" role="group" aria-label="Instrument display mode">
              {([['code', 'Symbol Code'], ['name', 'Instrument Name']] as const).map(([mode, label]) =>
                <button key={mode} type="button" aria-pressed={displayMode === mode} onClick={event => {
                  onDisplayModeChange(mode); setSortOpen(false)
                  event.currentTarget.closest('.market-watch-sort')?.querySelector('button')?.focus()
                }}>{label}</button>)}
            </div>
            <div role="group" aria-label="Symbol sorting">
              {sortOptions.map(([value, label]) =>
                <button key={value} type="button" aria-pressed={sort === value} onClick={event => {
                  onSortChange(value); setSortPass(pass => pass + 1); setSortOpen(false)
                  event.currentTarget.closest('.market-watch-sort')?.querySelector('button')?.focus()
                }}>{label}</button>)}
            </div>
          </div>}
        </div>
        <select aria-label="Market Watch column" className="market-watch-column-select" value={metric}
          title={showSpread ? 'Ask minus Bid in MT5 points' : dailyAvailable
            ? 'Largest move from the broker day’s open' : 'Daily change is unavailable for this broker'}
          onChange={event => onMetricChange(event.target.value === 'spread' ? 'spread' : 'daily')}>
          <option value="daily">Daily %{!showSpread && sortArrow}</option>
          <option value="spread">Spread{showSpread && sortArrow}</option>
        </select>
      </div>

      <div className="market-watch-list" role="list" aria-label="Available symbols">
        {historyMessage && <div className="market-watch-history-state" role="status">{historyMessage}
          {historyMessage.includes('Retry') && <button type="button" onClick={retry}>Retry</button>}</div>}
        {status !== 'live' && (
          <div className={`market-watch-source-state ${status}`} role="status">
            <i />
            <span>{status === 'loading' ? 'Loading MT5 Market Watch…' : error ?? 'Waiting for MT5 connection'}</span>
          </div>
        )}
        {selectedCategory === 'favourites' ? <FavouriteSections sections={sections} quotes={filteredSymbols} onChange={onOrganizeFavourites} sort={sort} sortValues={sortValues}
          renderRow={renderRow} />
          : groupedSymbols ? availableCategories.map(category => {
            const group = groupedSymbols.get(category)
            if (!group) return null
            const label = marketWatchFilterLabel(category)
            return <div key={category} role="group" aria-label={label}>
              <div className="market-watch-folder-heading">{label}</div>
              {group.map(renderRow)}
            </div>
          }) : sortedSymbols.map(renderRow)}

        {filteredSymbols.length === 0 && (symbols.length > 0 || selectedCategory === 'favourites') && <p className="market-watch-empty">
          {selectedCategory === 'favourites' && !query.trim() && categoryCounts.get('favourites') === 0
            ? favourites.size === 0 ? 'Star an instrument to add it here.' : 'Your favourite symbols are unavailable from the current feed.'
            : 'No matching symbol'}
        </p>}
      </div>
    </aside>
  )
}

const MarketWatchRow = memo(function MarketWatchRow({ quote, selected, onSelect, favourite, onToggleFavourite, metric, value, displayMode }: {
  quote: SymbolQuote; selected: boolean; onSelect: (symbol: string) => void
  favourite: boolean; onToggleFavourite: (symbol: string) => void
  metric: MarketWatchMetric; value: number | null
  displayMode: MarketWatchDisplayMode
}) {
  const positive = value != null && value >= 0
  const label = displayMode === 'name' ? quote.description.trim() || quote.symbol : quote.symbol
  return <div className="market-watch-row-container" role="listitem">
    <button className={`market-watch-favourite${favourite ? ' active' : ''}`} type="button"
      aria-pressed={favourite} aria-label={`${favourite ? 'Remove' : 'Add'} ${quote.symbol} ${favourite ? 'from' : 'to'} favourites`}
      title={`${favourite ? 'Remove from' : 'Add to'} favourites`} onClick={() => onToggleFavourite(quote.symbol)}>
      <svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24"><path d="m12 3 2.8 5.7 6.3.9-4.6 4.5 1.1 6.3L12 17.4l-5.6 3 1.1-6.3L2.9 9.6l6.3-.9Z" /></svg>
    </button>
    <button className={`market-watch-row${selected ? ' selected' : ''}`} type="button"
    aria-pressed={selected} onClick={() => onSelect(quote.symbol)}>
    <span className="market-watch-identity"><strong title={displayMode === 'name' ? (label === quote.symbol ? label : `${label} (${quote.symbol})`) : undefined}>{label}</strong>{quote.synthetic && <small>Synthetic</small>}</span>
    <span className={metric === 'spread' || value == null ? undefined : positive ? 'positive' : 'negative'}
      title={metric === 'spread' ? (value == null ? 'Live Bid/Ask spread unavailable' : 'Spread in MT5 points')
        : quote.synthetic ? 'Open the chart for synthetic index performance'
          : value == null ? 'Daily open/high/low unavailable for the selected day' : 'Maximum move from the daily open'}>
      {formatMarketMetric(value, metric)}</span>
    </button>
  </div>
}, (before, after) => before.quote.symbol === after.quote.symbol && before.quote.synthetic === after.quote.synthetic
  && before.displayMode === after.displayMode && (after.displayMode === 'code' || before.quote.description === after.quote.description)
  && before.metric === after.metric && Object.is(before.value, after.value)
  && before.selected === after.selected && before.favourite === after.favourite
  && before.onSelect === after.onSelect && before.onToggleFavourite === after.onToggleFavourite)
