import { memo, useEffect, useState, type ReactNode } from 'react'
import { utcToChartClock } from '../appearance/time-display/chart-clock'
import { useDisplayClock } from '../appearance/time-display/useDisplayClock'
import type { MajorCurrency } from '../economic-calendar/forex/currencies'
import type { SymbolQuote } from '../market-data/contracts/SymbolQuote'
import { currencyProfiles, profileComparisons, profileCurrencies } from './currency-profiles'
import { alignProfileCandles, profileClosedCount, profileCloseChange, profilePeriodStart, profileTimeframes,
  type ProfileChange, type ProfileTimeframe } from './profile-candles'
import { useProfileHistory, type ProfileSnapshot } from './useProfileHistory'
import './profile-dock.css'

const percent = new Intl.NumberFormat('en', { style: 'percent', signDisplay: 'exceptZero', minimumFractionDigits: 2, maximumFractionDigits: 2 })
const closedSlots = Array.from({ length: profileClosedCount }, (_, index) => index)
const liveMaxAgeMs = 15_000
type ProfileComparison = typeof profileComparisons[number]

function CandleTile({ candle, live, describeTime }: { candle?: ProfileChange | null; live?: boolean; describeTime: (time: number) => string }) {
  const value = candle?.value
  const label = value == null ? '—' : percent.format(value)
  const direction = value == null || value === 0 ? undefined : value > 0 ? 'up' : 'down'
  const kind = live ? 'In progress' : 'Closed'
  const detail = candle ? `${kind} · ${describeTime(candle.time)} · ${value == null ? 'Change unavailable' : label}` : `${kind} · No candle available`
  return <li className="profile-candle" data-live={live ? true : undefined} data-direction={direction} title={detail} aria-label={detail}>
    {live && <small>In progress</small>}
    <span>{label}</span>
  </li>
}

function liveCandle(snapshot: ProfileSnapshot | undefined, quote: SymbolQuote | undefined, timeframe: ProfileTimeframe, now: number, period: number | null) {
  if (!snapshot || period !== snapshot.strip.period) return null
  const { strip, observedAt } = snapshot
  const fallback = now - observedAt <= liveMaxAgeMs ? strip.live : null
  if (!quote || quote.tickAt == null || quote.tickChartTime == null || quote.tickAt < now - liveMaxAgeMs || quote.tickAt > now + 5_000
    || profilePeriodStart(timeframe, quote.tickChartTime) !== period) return fallback
  const value = profileCloseChange(quote.synthetic ? quote.indexLevel : quote.bid, strip.previousClose)
  return value === null ? fallback : { time: strip.live?.time ?? period, value }
}

function ProfileCard({ currency, children }: { currency: MajorCurrency; children?: ReactNode }) {
  const { Flag, title, description } = currencyProfiles[currency]
  return <article className="profile-currency" aria-labelledby={`profile-${currency}`}>
    <div className="profile-flag"><Flag aria-hidden="true" focusable="false" /></div>
    <div className="profile-currency-content">
      <p><strong id={`profile-${currency}`}>{title}</strong> {description}</p>
      {children}
    </div>
  </article>
}

function ProfileRows({ timeframe, connected, generation, quotes, comparison, selectComparison }: {
  timeframe: ProfileTimeframe; connected: boolean; generation: number; quotes: SymbolQuote[];
  comparison: ProfileComparison | null; selectComparison: (comparison: ProfileComparison) => void
}) {
  const clock = useDisplayClock()
  const supported = clock.scope.brokerId === 'Pepperstone-Demo'
  const enabled = connected && supported
  const currencies = comparison?.pair ?? profileCurrencies
  const rows = useProfileHistory(timeframe, clock.scope, generation, enabled, currencies)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!enabled) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [enabled])
  const brokerNow = utcToChartClock(now, clock.scope)
  const period = brokerNow === null ? null : profilePeriodStart(timeframe, brokerNow / 1000)
  function describeTime(time: number) {
    if (timeframe !== 'D1' && timeframe !== 'W1') return clock.chart(time * 1000)
    const date = new Date(time * 1000).toISOString().slice(0, 10)
    return timeframe === 'W1' ? `Broker week of ${date}` : `Broker day ${date}`
  }

  function candleStrip(currency: MajorCurrency, closed = rows[currency]?.snapshot?.strip.closed ?? []) {
    const row = rows[currency]
    const quote = quotes.find(quote => quote.symbol === `${currency}X`)
    return <>
      <ol className="profile-candle-strip" aria-label={`${currency} candles, newest first`}>
        <CandleTile live candle={liveCandle(row?.snapshot, quote, timeframe, now, period)} describeTime={describeTime} />
        {closedSlots.map(index => <CandleTile key={index} candle={closed[index]} describeTime={describeTime} />)}
      </ol>
      {enabled && !row && <small className="profile-history-status">Loading history…</small>}
      {row?.unavailable && <small className="profile-history-status">
        {row.snapshot?.strip.closed.length ? 'Update unavailable. Showing the last loaded closed candles.' : 'Currency-index history unavailable.'}
      </small>}
    </>
  }

  const aligned = comparison ? alignProfileCandles(rows[comparison.pair[0]]?.snapshot?.strip.closed ?? [],
    rows[comparison.pair[1]]?.snapshot?.strip.closed ?? [], timeframe) : []

  return <div className="profile-dock-rows" key={comparison ? 'compare' : 'profiles'}>
    {!enabled && <p className="profile-dock-status" role="status">{connected
      ? 'Currency-index history is available on Pepperstone-Demo.' : 'Waiting for MT5 to load currency-index history.'}</p>}
    {comparison ? <>
      <div className="profile-compare-header">
        <div className="profile-options" role="group" aria-label="Compare preset">
          {profileComparisons.map(preset => <button type="button" key={preset.pair.join('/')} aria-pressed={comparison === preset}
            onClick={() => selectComparison(preset)}>{preset.pair.join('/')}</button>)}
        </div>
        <h3>{comparison.description}</h3>
      </div>
      <div className="profile-compare-cards">
        {currencies.map(currency => <ProfileCard key={currency} currency={currency} />)}
      </div>
      <div className="profile-compare-history" role="group" aria-label="Currency index changes aligned by candle time">
        {currencies.map((currency, index) => <div className="profile-compare-strip" key={currency}>
          <strong>{currency}</strong>
          <div>{candleStrip(currency, aligned[index])}</div>
        </div>)}
      </div>
    </> : currencies.map(currency => <ProfileCard key={currency} currency={currency}>{candleStrip(currency)}</ProfileCard>)}
  </div>
}

export const ProfileDock = memo(function ProfileDock({ brokerId, generation, connected, quotes }: {
  brokerId: string | null; generation: number; connected: boolean; quotes: SymbolQuote[]
}) {
  const [timeframe, setTimeframe] = useState<ProfileTimeframe>('D1')
  const [comparing, setComparing] = useState(false)
  const [comparison, setComparison] = useState<ProfileComparison>(profileComparisons[0])
  return <section className="profile-dock" aria-label="Currency profiles">
    <header className="profile-dock-header">
      <div><h2>Currency profiles</h2><p>Change from the previous close</p></div>
      <div className="profile-dock-controls">
        <div className="profile-options" role="group" aria-label="Profile view">
          <button type="button" aria-pressed={!comparing} onClick={() => setComparing(false)}>Profiles</button>
          <button type="button" aria-pressed={comparing} onClick={() => setComparing(true)}>Compare</button>
        </div>
        <div className="profile-options" role="group" aria-label="Profile timeframe">
          {profileTimeframes.map(interval => <button type="button" key={interval} aria-pressed={interval === timeframe}
            onClick={() => setTimeframe(interval)}>{interval}</button>)}
        </div>
      </div>
    </header>
    <ProfileRows key={`${brokerId}:${generation}:${connected}:${timeframe}`} timeframe={timeframe}
      connected={connected} generation={generation} quotes={quotes} comparison={comparing ? comparison : null} selectComparison={setComparison} />
  </section>
})
