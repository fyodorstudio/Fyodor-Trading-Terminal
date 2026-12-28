import { useEffect, useRef, useState } from 'react'
import type { OhlcBar } from '../../contracts/OhlcBar'
import type { SymbolQuote } from '../../contracts/SymbolQuote'
import { timeframeToSeconds } from '../../chart-drawings/position-drawing-geometry'
import { priceAlertQuote } from '../../../price-alerts/price-alert-store'
import { maxTrendQuoteGapMs, trendAlertSample } from '../../../price-alerts/trend-alert'
import { useBridgeConnection } from '../../../system-connectivity/bridge-status/bridge-status-context'
import { bridgeRequest } from '../../../system-connectivity/bridge-status/bridge-client'
import { movingProfileWindow, type ProfileRow } from './volume-profile'
import { useVolumeProfile } from './useVolumeProfile'
import { bandPrice, crossesProfileBand, profileBandDistance, profileLevelContext, type ProfileMonitor, type ProfileMonitorReading } from './volume-profile-alerts'

type CandlePage = { bars: OhlcBar[]; has_older: boolean; next_before?: number; next_start_pos: number; source_generation: number }
const emptyBars: OhlcBar[] = []

export function ProfileAlertMonitor({ monitor, quote, generation, offset, timing, onEvents, onReading }: {
  monitor: ProfileMonitor; quote: SymbolQuote | undefined; generation: number; offset: number; timing: 'close' | 'live'
  onEvents: (symbol: string, events: string[]) => void
  onReading: (key: string, reading: ProfileMonitorReading | null) => void
}) {
  const { broker, symbol, timeframe, lookbackMinutes } = monitor
  const key = `${broker}:${symbol}`
  const step = timeframeToSeconds(timeframe)
  const { terminalId } = useBridgeConnection()
  const [observed, setObserved] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setObserved(Date.now()), 5000)
    return () => window.clearInterval(timer)
  }, [])
  const chartTime = observed / 1000 + offset
  const candleSlot = Math.floor(chartTime / step)
  const quoteSlot = quote?.tickChartTime === undefined ? null : Math.floor(quote.tickChartTime / step)
  const synthetic = quote?.synthetic === true
  const needed = Math.ceil(lookbackMinutes * 60 / step) + 1
  const [history, setHistory] = useState<{ bars: OhlcBar[]; slot: number; failed: boolean } | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let retry = 0
    async function load() {
      const all: OhlcBar[] = []
      let before: number | undefined, position = 0
      try {
        while (!signal.aborted && all.length < needed) {
          const count = Math.max(2, Math.min(synthetic ? 800 : 5000, needed - all.length))
          const cursor = synthetic && before !== undefined ? `before=${before}` : `start_pos=${position}`
          const page: CandlePage = await bridgeRequest(`/ohlc?symbol=${encodeURIComponent(symbol)}&timeframe=${timeframe}&count=${count}&${cursor}&trend_alert=true`, signal, 'GET', { terminalId })
          if (page.source_generation !== generation) throw new Error('MT5 session changed')
          const oldest = all[0]?.time ?? Infinity
          all.unshift(...page.bars.filter(bar => bar.time < oldest))
          if (!page.has_older || !page.bars.length) break
          if (synthetic ? page.next_before == null || page.next_before === before : page.next_start_pos <= position) break
          before = page.next_before
          position = page.next_start_pos
        }
        if (!signal.aborted) {
          setHistory({ bars: all, slot: candleSlot, failed: false })
          if (quoteSlot !== null && Math.floor((all.at(-1)?.time ?? 0) / step) < quoteSlot)
            retry = window.setTimeout(load, 2000)
        }
      } catch {
        if (!signal.aborted) {
          setHistory({ bars: [], slot: candleSlot, failed: true })
          retry = window.setTimeout(load, 5000)
        }
      }
    }
    void load()
    return () => { controller.abort(); window.clearTimeout(retry) }
  }, [symbol, timeframe, synthetic, needed, candleSlot, quoteSlot, step, generation, terminalId])
  useEffect(() => () => onReading(key, null), [key, onReading])

  const bars = history?.slot === candleSlot ? history.bars : emptyBars
  const boxCandles = needed - 1
  const liveRange = bars.length >= boxCandles ? movingProfileWindow(bars, step, lookbackMinutes) : null
  const end = bars.at(-1)?.time
  const closedBars = end !== undefined && end + step > chartTime ? bars.slice(0, -1) : bars
  const closedRange = timing === 'close' && closedBars.length >= boxCandles
    ? movingProfileWindow(closedBars, step, lookbackMinutes) : null
  const live = useVolumeProfile(symbol, `${key}:${generation}:auto`, generation, offset, liveRange, true, false, 5000)
  const closed = useVolumeProfile(symbol, `${key}:${generation}:close`, generation, offset, closedRange, false)
  const liveProfile = live.current && !live.current.loading && !live.current.incomplete ? live.current.profile : null
  const selected = timing === 'close' ? closed.current : live.current
  const lastConfirmed = useRef<{ current: string; band: ProfileRow; time?: number; previous?: string; previousBand?: ProfileRow; previousTime?: number } | null>(null)
  const closedTime = closedBars.at(-1)?.time
  const lastQuote = useRef<{ at: number; price: number } | null>(null)
  useEffect(() => {
    const now = Date.now()
    const price = priceAlertQuote(quote, now)
    const sample = trendAlertSample(quote, price, now)
    const digits = quote?.precision ?? 5
    const mid = (row: { low: number; high: number }) => bandPrice(row, digits)
    const events: string[] = []
    if (selected?.profile && !selected.loading && !selected.incomplete) {
      const next = mid(selected.profile.poc)
      if (lastConfirmed.current?.current !== next) {
        const previous = lastConfirmed.current?.current
        lastConfirmed.current = { current: next, band: selected.profile.poc, time: closedTime,
          previous, previousBand: lastConfirmed.current?.band, previousTime: lastConfirmed.current?.time }
        if (previous !== undefined && monitor.pocChanges) events.push(`POC changed ${previous} → ${next}`)
      } else {
        lastConfirmed.current.time = closedTime
        lastConfirmed.current.band = selected.profile.poc
      }
    }
    const prior = lastQuote.current
    if (!sample || live.current?.incomplete) lastQuote.current = null
    else if (liveProfile && (!prior || sample.at > prior.at)) {
      if (prior && sample.at - prior.at <= maxTrendQuoteGapMs) {
        for (const row of liveProfile.rows)
          if (row.node && monitor.nodes.includes(row.node) && crossesProfileBand(row, prior.price, sample.bid))
            events.push(`Price reached ${row.node} at ${mid(row)}`)
      }
      lastQuote.current = { at: sample.at, price: sample.bid }
    }
    if (events.length) onEvents(symbol, events)
    const levels = profileLevelContext(liveProfile?.rows ?? [], sample?.bid, digits)
    const position = levels ? '' : !sample ? 'Waiting for a live quote'
      : history?.failed ? 'Could not load candles' : live.current?.incomplete ? 'Tick history incomplete'
      : history?.slot === candleSlot && bars.length < boxCandles ? 'Not enough candle history' : 'Loading profile…'
    const previousIndex = timing === 'close' && lastConfirmed.current?.previousTime !== undefined
      ? bars.findIndex(bar => bar.time === lastConfirmed.current?.previousTime) : -1
    const confirmedIndex = closedTime === end ? bars.length - 1 : bars.length - 2
    onReading(key, { price: sample?.bid.toFixed(digits), priceLabel: synthetic ? 'Index' : 'Bid', position, levels,
      pocDistance: profileBandDistance(lastConfirmed.current?.band ?? liveProfile?.poc, sample?.bid, digits),
      previousPocDistance: profileBandDistance(lastConfirmed.current?.previousBand, sample?.bid, digits),
      poc: liveProfile ? mid(liveProfile.poc) : undefined, confirmedPoc: lastConfirmed.current?.current, previousPoc: lastConfirmed.current?.previous,
      previousPocAge: previousIndex >= 0 && confirmedIndex > previousIndex ? confirmedIndex - previousIndex : undefined })
  }, [liveProfile, live.current?.incomplete, selected, quote, observed, monitor, key, symbol, synthetic, history, candleSlot, bars, boxCandles, closedTime, end, timing, onEvents, onReading])
  return null
}
