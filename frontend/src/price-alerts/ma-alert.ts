import { timeframeToSeconds } from '../market-data/chart-drawings/position-drawing-geometry'
import { chartTimeframes, type ChartTimeframe } from '../market-data/contracts/ChartTimeframe'
import type { OhlcBar } from '../market-data/contracts/OhlcBar'
import { createMaCalculator } from '../market-data/indicators/ma/ma-calculation'
import type { MaLine } from '../market-data/indicators/ma/ma-preferences'
import { maxTrendQuoteGapMs, type TrendSample } from './trend-alert'

export type MaAlertSettings = Pick<MaLine, 'mode' | 'length'> & { timeframe: ChartTimeframe }
export type MaAlertTarget = { start: number; end: number; priceAt: (bid: number) => number }
type MaAlertSample = TrendSample & { distance: number }
export type MaAlertProgress = { previous?: MaAlertSample; waiting: TrendSample[] }
export const maxMaAlertPeriod = 5000

export function validMaAlert(value: unknown): value is MaAlertSettings {
  if (!value || typeof value !== 'object') return false
  const { mode, length, timeframe } = value as MaAlertSettings
  return (mode === 'simple' || mode === 'exponential') && Number.isInteger(length) && length >= 1
    && length <= maxMaAlertPeriod && chartTimeframes.includes(timeframe)
}

export function maAlertCandleCount({ mode, length }: MaAlertSettings) {
  return mode === 'simple' ? Math.max(2, length) : Math.min(maxMaAlertPeriod, Math.max(800, length * 8))
}

export function maAlertCandleCovers(time: number, timeframe: ChartTimeframe, last?: OhlcBar) {
  return last !== undefined && time >= last.time && time < last.time + timeframeToSeconds(timeframe)
}

export function maAlertTarget(bars: OhlcBar[], settings: MaAlertSettings): MaAlertTarget | undefined {
  const last = bars.at(-1)
  if (!last || bars.length < settings.length) return
  const { points } = createMaCalculator().sync(bars, settings, settings.timeframe)
  const point = points.at(-1)
  if (!point || !('value' in point) || !Number.isFinite(point.value)) return
  // Substitute the sampled Bid for the forming close. The rest of the candle
  // window is fixed, so only the final close's contribution needs updating.
  const weight = settings.mode === 'exponential' && bars.length > settings.length ? 2 / (settings.length + 1) : 1 / settings.length
  return { start: last.time, end: last.time + timeframeToSeconds(settings.timeframe),
    priceAt: bid => point.value + (bid - last.close) * weight }
}

export function checkMaAlert(progress: MaAlertProgress | undefined, target: MaAlertTarget | undefined, sample: TrendSample,
  precision: number, now: number) {
  const cutoff = now - maxTrendQuoteGapMs
  const waiting = progress?.waiting.filter(item => item.at >= cutoff) ?? []
  let previous = progress?.previous
  if (previous && previous.at < cutoff) previous = undefined
  const last = waiting.at(-1) ?? previous
  if (!last || (sample.chartTime >= last.chartTime && (sample.at > last.at || (sample.at === last.at && sample.bid !== last.bid)))) {
    waiting.push(sample)
  }
  let read = 0
  let triggeredBid: number | undefined
  // A quote can arrive before the bridge publishes its forming candle. Check
  // the still-fresh samples in order once that candle can price them.
  if (target) for (const item of waiting) {
    if (item.chartTime >= target.end) break
    read++
    if (item.chartTime < target.start) continue
    const distance = item.bid - target.priceAt(item.bid)
    if (Math.abs(distance) <= 0.5 * 10 ** -precision
      || (previous && item.at - previous.at <= maxTrendQuoteGapMs && previous.distance * distance < 0)) {
      triggeredBid = item.bid
      break
    }
    previous = { ...item, distance }
  }
  return { previous, waiting: waiting.slice(read), triggeredBid }
}
