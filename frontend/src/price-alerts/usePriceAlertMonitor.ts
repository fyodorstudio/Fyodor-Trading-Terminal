import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { SymbolQuote } from '../market-data/contracts/SymbolQuote'
import type { MaAlertProgress } from './ma-alert'
import { evaluatePriceAlerts, priceAlertMatchesSource, priceAlertQuote, type PriceAlert, type PriceAlertStore } from './price-alert-store'
import { maxTrendQuoteGapMs, trendAlertEndTime, type TrendSample } from './trend-alert'
import { extendTrendAlertScale } from './trend-alert-scale'
import { useMaAlertCandles } from './useMaAlertCandles'
import { useTrendAlertCandles, type TrendAlertChart } from './useTrendAlertCandles'
import { zoneContainsPrice } from './zone-alert'

type ZonePosition = 'Inside' | 'Outside'
const emptyZoneMonitor = { positions: new Map<string, ZonePosition>(), expiresAt: Infinity }

type MonitorSource = {
  brokerId: string | null; quotes: SymbolQuote[]; live: boolean; generation: number; chart?: TrendAlertChart
  terminalId?: string | null; allowLegacy: boolean
}

type Monitoring = {
  current: RefObject<PriceAlertStore>; commit: (next: PriceAlertStore) => void; draggingAlertId: RefObject<string | null>
  monitors: RefObject<Set<{ check: () => void; reset: (id: string) => void }>>
}

export function usePriceAlertMonitor({ current, commit, draggingAlertId, monitors }: Monitoring,
  alerts: PriceAlert[], { brokerId, quotes, live, generation, chart, terminalId, allowLegacy }: MonitorSource) {
  const scope = useMemo(() => ({ brokerId, generation, terminalId, live, allowLegacy }), [brokerId, generation, terminalId, live, allowLegacy])
  const [zones, setZones] = useState<{ scope: typeof scope; positions: Map<string, ZonePosition>; expiresAt: number }>()
  const lastZones = useRef(zones)
  const zoneMonitor = zones?.scope === scope ? zones : emptyZoneMonitor
  const trendSamples = useRef(new Map<string, TrendSample>())
  const waitingSamples = useRef(new Map<string, TrendSample[]>())
  const maProgress = useRef(new Map<string, MaAlertProgress>())
  const zoneSamples = useRef(new Map<string, TrendSample>())
  useLayoutEffect(() => {
    trendSamples.current.clear()
    waitingSamples.current.clear()
    maProgress.current.clear()
    zoneSamples.current.clear()
  }, [brokerId, generation, terminalId, live, allowLegacy])

  const onCandles = useCallback(({ symbol, timeframe, bars }: TrendAlertChart) => {
    if (!live || !brokerId) return
    const before = current.current
    let changed = false
    const next = before.alerts.map(alert => {
      const scale = alert.trendScale
      if (!priceAlertMatchesSource(alert, brokerId, terminalId, allowLegacy) || alert.symbol !== symbol || alert.status === 'triggered'
        || !alert.trend || scale?.timeframe !== timeframe || scale.confirmedThrough >= trendAlertEndTime(alert.trend, alert.trendRay)) return alert
      const trendScale = extendTrendAlertScale(scale, bars)
      if (trendScale === scale) return alert
      changed = true
      return { ...alert, trendScale }
    })
    if (changed) commit({ ...before, alerts: next })
  }, [live, brokerId, terminalId, allowLegacy, current, commit])
  useTrendAlertCandles(alerts, quotes, brokerId, live, generation, chart, onCandles, terminalId)
  const { samples: maSamples, targets: maTargets } = useMaAlertCandles(alerts, quotes, brokerId, live, generation, terminalId)

  const checkAlerts = useCallback(() => {
    if (!live || !brokerId) return
    const now = Date.now(), before = current.current
    const scoped = before.alerts.filter(alert => priceAlertMatchesSource(alert, brokerId, terminalId, allowLegacy))
    const evaluated = evaluatePriceAlerts(scoped, brokerId, quotes, now, draggingAlertId.current, trendSamples.current,
      waitingSamples.current, maTargets, maProgress.current, zoneSamples.current, terminalId, allowLegacy)
    const positions = new Map<string, ZonePosition>()
    let expiresAt = Infinity
    for (const alert of evaluated.alerts) {
      const sample = zoneSamples.current.get(alert.id)
      if (!alert.zone || !sample || now > sample.at + maxTrendQuoteGapMs) continue
      positions.set(alert.id, zoneContainsPrice(alert.zone, sample.bid) ? 'Inside' : 'Outside')
      expiresAt = Math.min(expiresAt, sample.at + maxTrendQuoteGapMs)
    }
    const previous = lastZones.current
    const next = !positions.size ? undefined : previous?.scope === scope && previous.expiresAt === expiresAt
      && positions.size === previous.positions.size && [...positions].every(([id, position]) => previous.positions.get(id) === position)
      ? previous : { scope, positions, expiresAt }
    if (next !== previous) {
      lastZones.current = next
      // Zone position also changes when the quote engine leaves the saved alerts unchanged.
      // oxlint-disable-next-line react/set-state-in-effect
      setZones(next)
    }
    if (evaluated.alerts === scoped) return
    const triggered = new Set(evaluated.triggered.map(alert => alert.id))
    const updates = new Map<string, PriceAlert>()
    const soundStatus = before.playSound && before.volume > 0 ? 'pending' : 'muted'
    evaluated.alerts.forEach((alert, index) => {
      const previous = scoped[index]
      if (alert === previous) return
      if (!triggered.has(alert.id)) {
        updates.set(alert.id, alert)
        return
      }
      const delivery = { soundDeliveryId: crypto.randomUUID(), soundStatus } as const
      updates.set(alert.id, previous.zone && previous.soundStatus === 'pending' && previous.soundDeliveryId && previous.triggeredAt !== null
        ? { ...previous, ...delivery, triggeredAt: alert.triggeredAt, triggeredBid: alert.triggeredBid,
          queuedSounds: [...(previous.queuedSounds ?? []), { id: previous.soundDeliveryId, at: previous.triggeredAt }] }
        : { ...alert, ...delivery })
    })
    // Save the crossing and delivery together, while retaining other terminals' alerts.
    commit({ ...before, alerts: before.alerts.map(alert => updates.get(alert.id) ?? alert) })
  }, [brokerId, quotes, live, terminalId, allowLegacy, scope, maTargets, current, draggingAlertId, commit])
  useLayoutEffect(() => {
    const monitor = { check: checkAlerts, reset: (id: string) => {
      trendSamples.current.delete(id)
      waitingSamples.current.delete(id)
      maProgress.current.delete(id)
      zoneSamples.current.delete(id)
    } }
    const active = monitors.current
    active.add(monitor)
    return () => { active.delete(monitor) }
  }, [monitors, checkAlerts])
  useEffect(checkAlerts, [alerts, generation, maSamples, checkAlerts])
  useEffect(() => {
    if (!Number.isFinite(zoneMonitor.expiresAt)) return
    const timer = window.setTimeout(checkAlerts, Math.max(1, zoneMonitor.expiresAt + 1 - Date.now()))
    return () => window.clearTimeout(timer)
  }, [checkAlerts, zoneMonitor.expiresAt])

  const liveSymbols = useMemo(() => new Set(quotes.filter(quote => priceAlertQuote(quote) !== undefined).map(quote => quote.symbol)), [quotes])
  const trendQuoteTimes = useMemo(() => new Map(quotes.flatMap(quote =>
    quote.tickAt !== undefined && quote.tickChartTime !== undefined && priceAlertQuote(quote) !== undefined
      ? [[quote.symbol, quote.tickChartTime] as const] : [])), [quotes])
  const maStatuses = useMemo(() => new Map(alerts.flatMap(alert => {
    if (!alert.ma || alert.status !== 'armed') return []
    const sample = maSamples.get(alert.symbol), target = maTargets.get(alert.id)
    const status = !sample ? 'Waiting for quote' : !target || sample.chartTime < target.start || sample.chartTime >= target.end
      ? 'Waiting for candles' : 'Active'
    return [[alert.id, status] as const]
  })), [alerts, maSamples, maTargets])
  return useMemo(() => ({ live, liveSymbols, trendQuoteTimes, maStatuses, zonePositions: zoneMonitor.positions }),
    [live, liveSymbols, trendQuoteTimes, maStatuses, zoneMonitor.positions])
}

export type PriceAlertMonitorStatus = ReturnType<typeof usePriceAlertMonitor>
