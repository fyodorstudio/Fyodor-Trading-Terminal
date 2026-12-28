import type { SymbolQuote } from '../market-data/contracts/SymbolQuote'
import { alertSoundSettings, type AlertSoundSettings } from './price-alert-tones'
import { checkMaAlert, validMaAlert, type MaAlertProgress, type MaAlertSettings, type MaAlertTarget } from './ma-alert'
import { maxTrendQuoteGapMs, reachesTrendAlert, trendAlertEndTime, trendAlertPoints, trendAlertSample, type TrendAlert, type TrendSample } from './trend-alert'
import { trendScaleCovers, validTrendAlertScale, type TrendAlertScale } from './trend-alert-scale'
import { validZoneAlert, zoneContainsPrice, type ZoneAlert } from './zone-alert'

type PriceAlertFields = {
  id: string
  brokerId: string
  terminalId?: string
  symbol: string
  name?: string
  precision: number
  label?: 'supply' | 'demand'
  direction: 'above' | 'below' | null
  status: 'armed' | 'paused' | 'triggered'
  createdAt: number
  triggeredAt: number | null
  triggeredBid: number | null
  soundStatus?: 'pending' | 'played' | 'missed' | 'muted'
  soundDeliveryId?: string
}

export type LinePriceAlert = PriceAlertFields & {
  price: number; trend?: TrendAlert; trendScale?: TrendAlertScale; trendRay?: boolean; trendArmedAt?: number
  ma?: never; maArmedAt?: never; zone?: never; queuedSounds?: never
}
type MaPriceAlert = PriceAlertFields & {
  ma: MaAlertSettings; maArmedAt?: number
  price?: never; trend?: never; trendScale?: never; trendRay?: never; trendArmedAt?: never; zone?: never; queuedSounds?: never
}
export type QueuedAlertSound = { id: string; at: number }
type ZonePriceAlert = PriceAlertFields & {
  zone: ZoneAlert; queuedSounds?: QueuedAlertSound[]
  price?: never; trend?: never; trendScale?: never; trendRay?: never; trendArmedAt?: never; ma?: never; maArmedAt?: never
}
export type PriceAlert = LinePriceAlert | MaPriceAlert | ZonePriceAlert

export type PriceAlertStore = AlertSoundSettings & { alerts: PriceAlert[] }
export const priceAlertStorageKey = 'fyodor.price-alerts.v1'

export function priceAlertMatchesSource(alert: PriceAlert, brokerId: string | null, terminalId?: string | null, allowLegacy = true) {
  return alert.brokerId === brokerId && (alert.terminalId ? alert.terminalId === terminalId : allowLegacy)
}

function validAlert(value: unknown): value is PriceAlert {
  if (!value || typeof value !== 'object') return false
  const item = value as PriceAlert
  const validTarget = item.zone !== undefined
    ? validZoneAlert(item.zone) && item.status !== 'triggered' && item.direction === null && item.label === undefined
      && item.price === undefined && item.trend === undefined && item.trendArmedAt === undefined && item.ma === undefined && item.maArmedAt === undefined
    : item.ma === undefined
    ? Number.isFinite(item.price) && item.price > 0 && item.maArmedAt === undefined
    : validMaAlert(item.ma) && item.price === undefined && item.trend === undefined && item.trendArmedAt === undefined
      && (item.maArmedAt === undefined || Number.isFinite(item.maArmedAt))
  return typeof item.id === 'string' && typeof item.brokerId === 'string' && !!item.brokerId
    && (item.terminalId === undefined || typeof item.terminalId === 'string')
    && typeof item.symbol === 'string' && !!item.symbol && validTarget
    && (item.name === undefined || typeof item.name === 'string')
    && Number.isInteger(item.precision) && item.precision >= 0 && item.precision <= 10
    && (item.trend === undefined || (Array.isArray(item.trend) && !!trendAlertPoints(item.trend)))
    && (item.trendScale === undefined || (!!item.trend && validTrendAlertScale(item.trendScale)))
    && (item.trendRay === undefined || (!!item.trend && typeof item.trendRay === 'boolean'))
    && (item.trendArmedAt === undefined || Number.isFinite(item.trendArmedAt))
    && (item.label === undefined || item.label === 'supply' || item.label === 'demand')
    && ['armed', 'paused', 'triggered'].includes(item.status)
    && (item.direction === null || item.direction === 'above' || item.direction === 'below')
    && Number.isFinite(item.createdAt) && (item.triggeredAt === null || Number.isFinite(item.triggeredAt))
    && (item.triggeredBid === null || Number.isFinite(item.triggeredBid))
    && (item.soundStatus === undefined || ['pending', 'played', 'missed', 'muted'].includes(item.soundStatus))
    && (item.soundDeliveryId === undefined || typeof item.soundDeliveryId === 'string')
    && (item.queuedSounds === undefined || (!!item.zone && Array.isArray(item.queuedSounds)
      && item.queuedSounds.every(sound => sound && typeof sound.id === 'string' && Number.isFinite(sound.at))))
}

export function readPriceAlerts(): PriceAlertStore {
  const empty: PriceAlertStore = { alerts: [], ...alertSoundSettings(null, 3) }
  try {
    const value = JSON.parse(window.localStorage.getItem(priceAlertStorageKey) ?? 'null')
    if (!value || !Array.isArray(value.alerts)) return empty
    const alerts: PriceAlert[] = value.alerts.filter(validAlert)
    return { ...alertSoundSettings(value, 3), alerts: alerts.map(alert => alert.trend
      ? { ...alert, trend: trendAlertPoints(alert.trend) } : alert) }
  } catch { return empty }
}

export function savePriceAlerts(value: PriceAlertStore) {
  try { window.localStorage.setItem(priceAlertStorageKey, JSON.stringify(value)); return true }
  catch { return false }
}

export function alertDirection(price: number, bid?: number): PriceAlert['direction'] {
  return bid === undefined || !Number.isFinite(bid) || bid <= 0 ? null : price >= bid ? 'above' : 'below'
}

export function priceAlertQuote(quote: SymbolQuote | undefined, now?: number) {
  if (quote?.synthetic && (quote.indexExpiresAt == null || (now ?? Date.now()) > quote.indexExpiresAt)) return undefined
  const level = quote?.synthetic ? quote.indexLevel : quote?.bid
  return level != null && Number.isFinite(level) && level > 0 ? level : undefined
}

// Quotes are sampled, so a jump across the line counts as reaching it too.
// Never use candle highs/lows: those may precede the alert's creation.
export function evaluatePriceAlerts(alerts: PriceAlert[], brokerId: string, quotes: SymbolQuote[], now: number, draggingId: string | null = null,
  trendSamples = new Map<string, TrendSample>(), waitingSamples = new Map<string, TrendSample[]>(),
  maTargets?: ReadonlyMap<string, MaAlertTarget>, maProgress = new Map<string, MaAlertProgress>(), zoneSamples = new Map<string, TrendSample>(),
  terminalId?: string | null, allowLegacy = true) {
  const bySymbol = new Map(quotes.map(quote => [quote.symbol, quote]))
  const tracking = new Set<string>()
  const trackingMa = new Set<string>()
  const trackingZones = new Set<string>()
  let changed = false
  const triggered: PriceAlert[] = []
  const next = alerts.map(alert => {
    if (!priceAlertMatchesSource(alert, brokerId, terminalId, allowLegacy) || alert.status !== 'armed' || alert.id === draggingId) return alert
    const quote = bySymbol.get(alert.symbol), bid = priceAlertQuote(quote, now)
    if (bid === undefined) return alert
    if (alert.zone) {
      const sample = trendAlertSample(quote, bid, now)
      if (!sample) return alert
      trackingZones.add(alert.id)
      const previous = zoneSamples.get(alert.id)
      if (previous && sample.at < previous.at) return alert
      zoneSamples.set(alert.id, sample)
      if (!previous || sample.at - previous.at > maxTrendQuoteGapMs
        || zoneContainsPrice(alert.zone, previous.bid) === zoneContainsPrice(alert.zone, bid)) return alert
      changed = true
      const fired = { ...alert, triggeredAt: now, triggeredBid: bid }
      triggered.push(fired)
      return fired
    }
    const trend = alert.trend
    const direction = trend || alert.ma ? null : alert.direction ?? alertDirection(alert.price, bid)
    let reached: boolean, triggeredBid = bid
    if (trend) {
      const sample = trendAlertSample(quote, bid, now)
      if (!sample) return alert
      tracking.add(alert.id)
      let previous = trendSamples.get(alert.id)
      const buffered = waitingSamples.get(alert.id)?.filter(item => item.at >= now - maxTrendQuoteGapMs) ?? []
      const last = buffered.at(-1) ?? previous
      if (!last || sample.at > last.at || (sample.at === last.at && sample.bid !== last.bid)) buffered.push(sample)
      const scale = alert.trendScale
      const endTime = trendAlertEndTime(trend, alert.trendRay)
      const wait = scale ? buffered.findIndex(item => !trendScaleCovers(scale, Math.min(item.chartTime, endTime))) : -1
      const ready = wait === -1 ? buffered : buffered.splice(0, wait)
      if (wait === -1) waitingSamples.delete(alert.id)
      else waitingSamples.set(alert.id, buffered)
      reached = false
      for (const item of ready) {
        reached = reachesTrendAlert(trend, previous, item, alert.trendArmedAt ?? alert.createdAt, alert.precision, scale, endTime)
        trendSamples.set(alert.id, item)
        if (reached) { triggeredBid = item.bid; break }
        previous = item
      }
    } else if (alert.ma) {
      const sample = trendAlertSample(quote, bid, now)
      if (!sample || sample.at < (alert.maArmedAt ?? alert.createdAt)) return alert
      trackingMa.add(alert.id)
      const checked = checkMaAlert(maProgress.get(alert.id), maTargets?.get(alert.id), sample, alert.precision, now)
      reached = checked.triggeredBid !== undefined
      triggeredBid = checked.triggeredBid ?? bid
      maProgress.set(alert.id, checked)
    } else reached = direction === 'above' ? bid >= alert.price : bid <= alert.price
    if (reached) {
      changed = true
      tracking.delete(alert.id)
      trackingMa.delete(alert.id)
      const fired: PriceAlert = { ...alert, direction, status: 'triggered', triggeredAt: now, triggeredBid }
      triggered.push(fired)
      return fired
    }
    if (direction !== alert.direction) { changed = true; return { ...alert, direction } }
    return alert
  })
  for (const id of trendSamples.keys()) if (!tracking.has(id)) trendSamples.delete(id)
  for (const id of waitingSamples.keys()) if (!tracking.has(id)) waitingSamples.delete(id)
  for (const id of maProgress.keys()) if (!trackingMa.has(id)) maProgress.delete(id)
  for (const id of zoneSamples.keys()) if (!trackingZones.has(id)) zoneSamples.delete(id)
  return { alerts: changed ? next : alerts, triggered }
}
