import type { OhlcBar } from '../../contracts/OhlcBar'
import { createAtrCalculator } from '../atr/atr-calculation'
import { confirmedSwing } from '../confirmed-swing'
import type { MarketStructurePreferences } from './market-structure-preferences'
import { calculateTrendlines, type TrendlinePivot } from './market-structure-trendlines'

type Pivot = { side: 'high' | 'low'; start: OhlcBar['time']; price: number }
type Zone = { lower: number; upper: number; from: OhlcBar['time'] }
type Swing = Pivot & { zone?: Zone }
type StructureSegment = Swing & { end?: OhlcBar['time']; beforeResize?: true }
type SignalKind = 'sweep' | 'pending' | 'confirmed' | 'failed' | 'invalidated' | 'reclaim'
type Signal = Swing & { time: OhlcBar['time']; kind: SignalKind }
type Candidate = { pivot: Pivot; tolerance: number }
type Cluster = { min: number; max: number; tolerance: number; earlier: StructureSegment[] }
type SwingSlot = { level?: Swing; cluster?: Cluster; queued?: Candidate; closes: number; marginal: boolean; tested: boolean }

function zoneBounds(side: Pivot['side'], { min, max, tolerance }: Cluster, from: OhlcBar['time']): Zone {
  // Pad toward the inside so the outer edge stays on an observed wick.
  const minimumWidth = tolerance / 2
  return side === 'high'
    ? { lower: Math.min(min, max - minimumWidth), upper: max, from }
    : { lower: min, upper: Math.max(max, min + minimumWidth), from }
}

function setSwing(slot: SwingSlot, candidate?: Candidate) {
  const { pivot, tolerance } = candidate ?? {}
  slot.cluster = pivot && tolerance && Number.isFinite(tolerance) && tolerance > 0
    ? { min: pivot.price, max: pivot.price, tolerance, earlier: [] } : undefined
  // The initial band is anchored to the wick after the swing becomes known.
  slot.level = pivot && (slot.cluster ? { ...pivot, zone: zoneBounds(pivot.side, slot.cluster, pivot.start) } : pivot)
  slot.queued = undefined
  slot.closes = 0
  slot.marginal = false
  slot.tested = false
}

function mergeSwing(slot: SwingSlot, pivot: Pivot, time: OhlcBar['time']) {
  const { cluster, level } = slot
  if (!cluster || !level?.zone) return false
  const min = Math.min(cluster.min, pivot.price)
  const max = Math.max(cluster.max, pivot.price)
  const rounding = Number.EPSILON * Math.max(Math.abs(min), Math.abs(max)) * 2
  if (max - min > cluster.tolerance + rounding) return false
  cluster.min = min
  cluster.max = max
  const zone = zoneBounds(level.side, cluster, time)
  if (zone.lower !== level.zone.lower || zone.upper !== level.zone.upper) {
    cluster.earlier.push({ ...level, end: time, beforeResize: true })
    const price = level.side === 'high' ? zone.upper : zone.lower
    slot.level = { ...level, price, zone }
  }
  return true
}

function classifyCrossing(slot: SwingSlot, level: Swing, closeDistance: number, wickDistance: number,
  buffer: number | undefined, confirmationCloses: number): SignalKind | undefined {
  if (slot.closes) {
    if (closeDistance <= 0) return 'failed'
    if (++slot.closes >= confirmationCloses) return 'confirmed'
    return
  }

  if (closeDistance > 0) {
    const rounding = Number.EPSILON * Math.abs(level.price) * 2
    if (buffer !== undefined && closeDistance + rounding >= buffer) {
      slot.closes = 1
      slot.marginal = false
      return 'pending'
    }
    slot.marginal = buffer !== undefined
    return
  }

  const reclaimed = slot.marginal
  slot.marginal = false
  if (reclaimed) return 'reclaim'
  if (closeDistance < 0 && wickDistance > 0) return 'sweep'
}

export function calculateMarketStructure(
  bars: OhlcBar[],
  {
    swingStrength: strength, trendlineLookback, confirmationCloses, atrBufferPercent, zoneTolerancePercent, failureWindow,
    showAutoTrendlines, showHistoricalTrendlines, showMajorTrendlines, showMinorTrendlines,
  }: MarketStructurePreferences,
  { allBarsClosed = false } = {},
) {
  const broken: StructureSegment[] = []
  const replacedTestedLevels: StructureSegment[] = []
  const signals: Signal[] = []
  const recentBreakouts: { level: Swing; expires: number }[] = []
  const high: SwingSlot = { closes: 0, marginal: false, tested: false }
  const low: SwingSlot = { closes: 0, marginal: false, tested: false }
  const sides = [high, low]
  const pivots = { high: [] as TrendlinePivot[], low: [] as TrendlinePivot[] }
  const detectTrendlines = showAutoTrendlines && (showMajorTrendlines || showMinorTrendlines)
  const replayTrendlines = showHistoricalTrendlines || !showMinorTrendlines
  const firstTrendlineIndex = replayTrendlines ? 0 : Math.max(0, bars.length - 1 - trendlineLookback)
  const atr = atrBufferPercent > 0 || zoneTolerancePercent > 0 || detectTrendlines
    ? createAtrCalculator().sync(bars, 14, 'market-structure').atr
    : undefined
  const previousAtr = (index: number) => {
    const point = atr?.[index - 1]
    return point && 'value' in point ? point.value : undefined
  }
  const breakoutBuffer = (index: number) => {
    if (atrBufferPercent === 0) return 0
    const value = previousAtr(index)
    return value === undefined ? undefined : value * atrBufferPercent / 100
  }

  const adoptCandidate = (slot: SwingSlot, candidate: Candidate, time: OhlcBar['time']) => {
    if (mergeSwing(slot, candidate.pivot, time)) return
    if (slot.tested && slot.level) {
      for (const segment of slot.cluster?.earlier ?? []) replacedTestedLevels.push(segment)
      replacedTestedLevels.push({ ...slot.level, end: time })
    }
    setSwing(slot, candidate)
  }

  const confirmPivot = (slot: SwingSlot, pivot: Pivot, index: number) => {
    const candidate = { pivot, tolerance: (previousAtr(index) ?? 0) * zoneTolerancePercent / 100 }
    if (slot.closes || (slot.cluster && slot.marginal)) slot.queued = candidate
    else adoptCandidate(slot, candidate, bars[index].time)
  }

  // The live feed can revise the last candle until its successor arrives.
  const closedCount = allBarsClosed ? bars.length : bars.length - 1
  for (let i = strength * 2; i < closedCount; i++) {
    const bar = bars[i]
    for (let j = recentBreakouts.length - 1; j >= 0; j--) {
      const { level, expires } = recentBreakouts[j]
      const backThrough = level.side === 'high' ? bar.close < level.price : bar.close > level.price
      if (backThrough) signals.push({ ...level, time: bar.time, kind: 'invalidated' })
      if (backThrough || i === expires) recentBreakouts.splice(j, 1)
    }
    const buffer = breakoutBuffer(i)
    for (const slot of sides) {
      const level = slot.level
      if (!level) continue
      const isHigh = level.side === 'high'
      const closeDistance = isHigh ? bar.close - level.price : level.price - bar.close
      const wickDistance = isHigh ? bar.high - level.price : level.price - bar.low
      const kind = classifyCrossing(slot, level, closeDistance, wickDistance, buffer, confirmationCloses)
      if (kind) signals.push({ ...level, time: bar.time, kind })
      if (kind === 'sweep' || kind === 'failed' || kind === 'reclaim') slot.tested = true
      if (kind === 'failed' || kind === 'reclaim') {
        slot.closes = 0
        if (slot.queued) {
          const queued = slot.queued
          slot.queued = undefined
          adoptCandidate(slot, queued, bar.time)
        }
      } else if (kind === 'confirmed') {
        for (const segment of slot.cluster?.earlier ?? []) replacedTestedLevels.push(segment)
        broken.push({ ...level, end: bar.time })
        if (failureWindow > 0) recentBreakouts.push({ level, expires: i + failureWindow })
        setSwing(slot, slot.queued)
      }
    }

    const pivot = bars[i - strength]
    const { isHigh, isLow } = confirmedSwing(bars, i - strength, strength)
    if (isHigh) {
      const swing = { side: 'high', start: pivot.time, price: pivot.high } as const
      if (detectTrendlines && i - strength >= firstTrendlineIndex) {
        pivots.high.push({ index: i - strength, confirmedAt: i, price: swing.price })
      }
      confirmPivot(high, swing, i)
    }
    if (isLow) {
      const swing = { side: 'low', start: pivot.time, price: pivot.low } as const
      if (detectTrendlines && i - strength >= firstTrendlineIndex) {
        pivots.low.push({ index: i - strength, confirmedAt: i, price: swing.price })
      }
      confirmPivot(low, swing, i)
    }
  }

  const diagonals = (['high', 'low'] as const).map(side =>
    calculateTrendlines(bars, side, pivots[side], confirmationCloses, breakoutBuffer, previousAtr, {
      includeHistory: showHistoricalTrendlines, showMajor: showMajorTrendlines, showMinor: showMinorTrendlines,
      touchSpacing: Math.max(4, strength * 2), lookback: trendlineLookback,
    }))
  return {
    broken, replacedTestedLevels, signals,
    trendlines: diagonals.flatMap(({ current }) => current ? [current] : []),
    historicalTrendlines: diagonals.flatMap(({ history }) => history).sort((a, b) => a.endIndex - b.endIndex),
    high: high.level, low: low.level,
    activeZoneSegments: sides.flatMap(slot => slot.cluster?.earlier ?? []),
    pending: sides.flatMap(slot => slot.closes > 0 && slot.level ? [slot.level] : []),
    activeTestedLevels: sides.flatMap(slot => slot.tested && slot.level ? [slot.level] : []),
  }
}
