import type { OhlcBar } from '../contracts/OhlcBar'
import { createAtrCalculator } from '../indicators/atr/atr-calculation'
import { createMaCalculator } from '../indicators/ma/ma-calculation'
import { createMaLine, type MaLine } from '../indicators/ma/ma-preferences'

export const technicalRules = {
  atrPeriod: 14,
  priceCrossWindow: 12,
  priceCrossMinimum: 3,
  priceProximityInAtr: 0.25,
  trendCloses: 3,
  trendCrossWindow: 20,
  trendCrossLimit: 2,
  gapLookback: 3,
} as const
export const technicalContexts = ['Expanding', 'Contracting'] as const
export const technicalTrends = ['Up', 'Down', 'Consolidation'] as const

function priceDistance(price: number, average: number, reference = average) {
  const difference = price - average
  // A rolling sum can leave a floating-point residue on a flat series.
  return Math.abs(difference) <= Math.abs(reference) * 1e-12 ? 0 : difference
}

export function technicalHistoryCount(lines: readonly MaLine[]) {
  // Retain a warmup for exponential averages and a full crossing window
  // after the first MA value, even for long user-configured periods.
  return lines.reduce((count, { length, mode }) => Math.max(count, length + technicalRules.priceCrossWindow,
    mode === 'exponential' ? Math.min(5000, 4 * length + technicalRules.priceCrossWindow) : 0), 800)
}

export function isTechnicalComparisonAverage({ mode, length }: MaLine) {
  return (mode === 'simple' && length === 200) || (mode === 'exponential' && length === 75)
}

export function technicalColumns(sharedLines: readonly MaLine[]) {
  const lines = [...sharedLines]
  function include(mode: MaLine['mode'], length: number) {
    const existing = lines.find(line => line.mode === mode && line.length === length)
    if (existing) return existing
    const line = { ...createMaLine(lines), mode, length }
    lines.push(line)
    return line
  }
  const sma = include('simple', 200)
  const ema = include('exponential', 75)
  return { lines: [sma, ema, ...sharedLines.filter(line => !isTechnicalComparisonAverage(line))], pair: { sma: 0, ema: 1 } }
}

export type TechnicalCross = { time: number; direction: 'up' | 'down' }
type ComparisonPair = ReturnType<typeof technicalColumns>['pair']

export function calculateTechnicalSnapshot(bars: OhlcBar[], closedCount: number, lines: readonly MaLine[], pair?: ComparisonPair) {
  const last = bars.at(-1)
  if (!last) return { readings: lines.map(() => null), comparison: null }
  const { atr } = createAtrCalculator().sync(bars, technicalRules.atrPeriod, '')
  const lastClosedAtr = atr[closedCount - 1]
  const closedAtr = lastClosedAtr && 'value' in lastClosedAtr ? lastClosedAtr.value : 0
  const nearDistance = closedAtr * technicalRules.priceProximityInAtr
  const averages = lines.map(line => createMaCalculator().sync(bars, line, '').points)

  const readings = lines.map((line, index) => {
    const points = averages[index]
    const latest = points.at(-1)
    if (!latest || !('value' in latest)) return null
    const distance = priceDistance(last.close, latest.value)
    let barsSinceTouch: number | null | undefined
    if (pair && (index === pair.sma || index === pair.ema) && closedCount >= line.length) {
      barsSinceTouch = null
      for (let i = closedCount - 1; i >= line.length - 1; i--) {
        const point = points[i]
        if ('value' in point && priceDistance(bars[i].low, point.value) <= 0 && priceDistance(bars[i].high, point.value) >= 0) {
          barsSinceTouch = closedCount - 1 - i
          break
        }
      }
    }
    const start = closedCount - technicalRules.priceCrossWindow
    if (nearDistance > 0 && Math.abs(distance) <= nearDistance && start >= line.length - 1) {
      let previousSide = 0
      let crossings = 0
      for (let index = start; index < closedCount; index++) {
        const point = points[index]
        if (!('value' in point)) continue
        const side = Math.sign(priceDistance(bars[index].close, point.value))
        if (side === 0) continue
        if (previousSide && previousSide !== side) crossings++
        previousSide = side
      }
      if (crossings >= technicalRules.priceCrossMinimum) return { status: 'CONSOLIDATING', distance, barsSinceTouch } as const
    }
    const status = distance > 0 ? 'ABOVE' : distance < 0 ? 'BELOW' : 'AT MA'
    return { status, distance, barsSinceTouch }
  })
  if (!pair) return { readings, comparison: null }
  const { ema: emaIndex, sma: smaIndex } = pair
  const emaPoints = averages[emaIndex], smaPoints = averages[smaIndex]

  function spread(index: number) {
    const ema = emaPoints[index], sma = smaPoints[index]
    return ema && sma && 'value' in ema && 'value' in sma ? priceDistance(ema.value, sma.value) : null
  }
  const gap = spread(bars.length - 1)
  if (gap === null) return { readings, comparison: null }

  const firstPairIndex = Math.max(lines[emaIndex].length, lines[smaIndex].length) - 1
  const recentStart = closedCount - technicalRules.trendCrossWindow
  let previousSide = 0
  let cross: TechnicalCross | null = null
  let recentCrosses = 0
  for (let index = firstPairIndex; index < closedCount; index++) {
    const side = Math.sign(spread(index) ?? 0)
    if (side === 0) continue
    if (previousSide && previousSide !== side) {
      cross = { time: bars[index].time, direction: side > 0 ? 'up' : 'down' }
      if (index >= recentStart) recentCrosses++
    }
    previousSide = side
  }
  const latestClosed = closedCount - 1
  const closedGap = spread(latestClosed) ?? 0
  const closedSide = Math.sign(closedGap)
  const earlierIndex = latestClosed - technicalRules.gapLookback
  const earlierGap = spread(earlierIndex) ?? 0
  let sameOrder = closedSide * Math.sign(earlierGap) > 0
  for (let index = earlierIndex + 1; sameOrder && index < latestClosed; index++) {
    sameOrder = Math.sign(spread(index) ?? 0) === closedSide
  }
  let context: (typeof technicalContexts)[number] | null = null
  let contextStrength: number | null = null
  if (sameOrder) {
    const change = priceDistance(Math.abs(closedGap), Math.abs(earlierGap), bars[latestClosed].close)
    if (change !== 0) {
      context = change > 0 ? 'Expanding' : 'Contracting'
      if (closedAtr > 0) contextStrength = Math.abs(change) / closedAtr
    }
  }

  let trend: (typeof technicalTrends)[number] | null = null
  if (recentStart >= firstPairIndex) {
    trend = 'Consolidation'
    if (closedSide && recentCrosses < technicalRules.trendCrossLimit) {
      const firstAlignedIndex = closedCount - technicalRules.trendCloses
      let aligned = true
      for (let index = firstAlignedIndex; aligned && index < closedCount; index++) {
        const ema = emaPoints[index]
        aligned = 'value' in ema && Math.sign(spread(index) ?? 0) === closedSide &&
          Math.sign(priceDistance(bars[index].close, ema.value)) === closedSide
      }
      if (aligned) trend = closedSide > 0 ? 'Up' : 'Down'
    }
  }
  return { readings, comparison: { gap, cross, context, contextStrength, trend, recentCrosses } }
}
