import type { OhlcBar } from '../../contracts/OhlcBar'
import { createAtrCalculator } from '../atr/atr-calculation'
import { confirmedSwing } from '../confirmed-swing'
import type { MarketStructurePreferences } from './market-structure-preferences'
import { createSweepRetests, type RetestSnapshot } from './market-structure-retests'
import { calculateTrendlines, type TrendlinePivot } from './market-structure-trendlines'

type Pivot = { side: 'high' | 'low'; start: OhlcBar['time']; price: number; secondary?: true }
type Zone = { lower: number; upper: number; from: OhlcBar['time'] }
type Swing = Pivot & { zone?: Zone; reactivatedAt?: OhlcBar['time'] }
type StructureSegment = Swing & { end?: OhlcBar['time'] }
type SignalKind = 'sweep' | 'pending' | 'confirmed' | 'failed' | 'invalidated' | 'reclaim' | 'rejection'
type BreakoutContext = { kind: 'internal'; olderLevel: Swing } | { kind: 'outer' }
type Signal = Swing & { time: OhlcBar['time']; kind: SignalKind; breakoutContext?: BreakoutContext }
type Candidate = { pivot: Pivot; tolerance: number; confirmedAt: OhlcBar['time'] }
type Cluster = { min: number; max: number; tolerance: number; earlier: StructureSegment[] }
type ZoneMerge = { level: Swing & { zone: Zone }; from: OhlcBar['time']; mergedAt: OhlcBar['time']; members: Set<string> }
type Rejection = { expires: number; move: number; level: Swing }
type RejectionThresholds = { touch: number; move: number; window: number }
type SwingSlot = {
  level?: Swing; cluster?: Cluster; queued?: Candidate; closes: number; marginal: boolean; tested: boolean; rejection?: Rejection
  retests?: ReturnType<typeof createSweepRetests>
  reactivatedFrom?: Swing
}

export function swingKey({ side, start, secondary, reactivatedAt }: Swing) {
  const key = secondary ? `${side}:${start}:secondary` : `${side}:${start}`
  return reactivatedAt === undefined ? key : `${key}:${reactivatedAt}`
}
const justInside = (side: Pivot['side']) => side === 'high' ? 1 : -1
const innerEdge = (level: Swing) => (level.side === 'high' ? level.zone?.lower : level.zone?.upper) ?? level.price
const isAttempting = (slot: SwingSlot) => slot.closes > 0 || (slot.level?.zone !== undefined && slot.marginal)
const emptySlot = (): SwingSlot => ({ closes: 0, marginal: false, tested: false })
const simpleRejection: RejectionThresholds = { touch: 0, move: 0, window: 1 }
const oppositeSide = (side: Pivot['side']) => side === 'high' ? 'low' : 'high'
const coversPrice = (zone: Zone | undefined, price: number) => zone !== undefined && zone.lower <= price && price <= zone.upper
const overlapsZone = (a: Zone, b: Zone) => a.lower < b.upper && b.lower < a.upper

function createRetiredLevels(side: Pivot['side']) {
  const levels: Swing[] = []
  const direction = justInside(side)
  const crossed = (level: Swing, close: number) => (close - level.price) * direction > 0
  return {
    add(level: Swing) {
      // Keep the most easily crossed prices at the end for pruning on each close.
      let low = 0, high = levels.length
      while (low < high) {
        const middle = (low + high) >>> 1
        if ((levels[middle].price - level.price) * direction > 0) low = middle + 1
        else high = middle
      }
      levels.splice(low, 0, level)
    },
    discardCrossed(close: number) {
      let level = levels.at(-1)
      while (level && crossed(level, close)) {
        levels.pop()
        level = levels.at(-1)
      }
    },
    nearestOutside(level: Swing, close: number, ...active: (Swing | undefined)[]) {
      let nearest: Swing | undefined
      let distance = Infinity
      function consider(candidate: Swing) {
        if (candidate.start >= level.start || crossed(candidate, close)) return
        const gap = (innerEdge(candidate) - level.price) * direction
        if (gap > 0 && gap < distance) {
          nearest = candidate
          distance = gap
        }
      }
      for (const candidate of active) if (candidate) consider(candidate)
      for (const candidate of levels) consider(candidate)
      return nearest
    },
  }
}

function zoneBounds(side: Pivot['side'], { min, max, tolerance }: Pick<Cluster, 'min' | 'max' | 'tolerance'>, from: OhlcBar['time']): Zone {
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
  slot.rejection = undefined
  slot.retests = undefined
  slot.reactivatedFrom = undefined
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
    cluster.earlier.push({ ...level, end: time })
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
      return confirmationCloses === 1 ? 'confirmed' : 'pending'
    }
    slot.marginal = buffer !== undefined
    return
  }

  const reclaimed = slot.marginal
  slot.marginal = false
  if (reclaimed) return 'reclaim'
  if (closeDistance < 0 && wickDistance > 0) return 'sweep'
}

function detectRejection(slot: SwingSlot, level: Swing, bar: OhlcBar, index: number, previousClose: number, thresholds: RejectionThresholds) {
  const candidate = slot.rejection
  const testedLevel = candidate?.level ?? level
  const direction = justInside(testedLevel.side)
  const wick = testedLevel.side === 'high' ? bar.high : bar.low
  const inner = innerEdge(testedLevel)
  if (isAttempting(slot) || (wick - testedLevel.price) * direction > 0) {
    slot.rejection = undefined
    return
  }
  if (candidate) {
    const distance = (inner - bar.close) * direction
    const allowance = Number.EPSILON * Math.abs(inner) * 2
    if (index <= candidate.expires && distance > 0 && distance + allowance >= candidate.move) {
      slot.rejection = undefined
      return testedLevel
    }
    if (index >= candidate.expires) slot.rejection = undefined
    return
  }
  if ((inner - previousClose) * direction > 0 && (inner - wick) * direction <= thresholds.touch) {
    slot.rejection = { expires: index + thresholds.window, move: thresholds.move, level }
  }
}

function createZoneReactivation(side: Pivot['side']) {
  type ArchivedZone = { source: Swing; target: Swing & { zone: Zone } }
  const zones: ArchivedZone[] = []
  const active = emptySlot()
  const watch = emptySlot()
  const direction = justInside(side)
  let pending: ArchivedZone | undefined

  // Sort by the edge that price approaches so each candle only checks reachable zones.
  function firstAtOrBeyond(edge: number) {
    let low = 0, high = zones.length
    while (low < high) {
      const middle = (low + high) >>> 1
      if (innerEdge(zones[middle].target) * direction < edge) low = middle + 1
      else high = middle
    }
    return low
  }

  return {
    active,
    add(source: Swing, time: OhlcBar['time']) {
      if (!source.zone) return
      const zone = { ...source.zone, from: time }
      const target = { ...source, side, price: side === 'high' ? zone.upper : zone.lower, zone }
      const edge = innerEdge(target)
      const first = firstAtOrBeyond(edge * direction)
      for (let i = first; i < zones.length && innerEdge(zones[i].target) === edge; i++) {
        if (zones[i].target.price === target.price) {
          if (pending !== zones[i]) zones[i] = { source, target }
          return
        }
      }
      zones.splice(first, 0, { source, target })
    },
    confirm(bar: OhlcBar, index: number, previousClose: number, thresholds: RejectionThresholds) {
      if (pending) {
        const tested = detectRejection(watch, pending.target, bar, index, previousClose, thresholds)
        if (tested) {
          const confirmed = pending
          pending = undefined
          if (isAttempting(active)) return
          zones.splice(zones.indexOf(confirmed), 1)
          return confirmed
        }
        if (watch.rejection) return
        pending = undefined
      }
      const wick = side === 'high' ? bar.high : bar.low
      const reach = wick * direction + thresholds.touch
      for (let i = firstAtOrBeyond(previousClose * direction); i < zones.length; i++) {
        const candidate = zones[i]
        const { target } = candidate
        if (innerEdge(target) * direction > reach) break
        const activeZone = active.level?.zone
        if (target.zone.from >= bar.time || (activeZone && target.zone.lower <= activeZone.upper &&
          activeZone.lower <= target.zone.upper)) continue
        detectRejection(watch, target, bar, index, previousClose, thresholds)
        if (watch.rejection) {
          pending = candidate
          return
        }
      }
    },
  }
}

export function calculateMarketStructure(
  bars: OhlcBar[],
  {
    swingStrength: strength, trendlineLookback, confirmationCloses, atrBufferPercent, zoneTolerancePercent, failureWindow,
    decisiveClosePercent, rejectionMode, rejectionTouchPercent, rejectionMovePercent, rejectionWindow, keepOuterLevels, secondarySwingStrength,
    reactivateRetestedZones,
    showAutoTrendlines, showHistoricalTrendlines, showMajorTrendlines, showMinorTrendlines,
  }: MarketStructurePreferences,
  { allBarsClosed = false, includeBreakoutContext = false, includeRetestPressure = false } = {},
) {
  const broken: StructureSegment[] = []
  const replacedTestedLevels: StructureSegment[] = []
  const replacedUntouchedLevels: StructureSegment[] = []
  const levelTiming = new Map<string, { confirmedAt: number; activeFrom: number; tolerance: number }>()
  const zoneMerges = new Map<string, ZoneMerge>()
  const signals: Signal[] = []
  const retestHistory = includeRetestPressure ? new Map<string, RetestSnapshot[]>() : undefined
  const recentBreakouts: { level: Swing; expires: number }[] = []
  const high = emptySlot()
  const low = emptySlot()
  const outerHigh = emptySlot()
  const outerLow = emptySlot()
  const retiredContext = includeBreakoutContext ? { high: createRetiredLevels('high'), low: createRetiredLevels('low') } : undefined
  const secondary = secondarySwingStrength > strength ? secondarySwingStrength : 0
  const contextEnabled = keepOuterLevels || secondary > 0
  const sides = contextEnabled ? [high, low, outerHigh, outerLow] : [high, low]
  const reactivations = reactivateRetestedZones && rejectionMode !== 'off' && zoneTolerancePercent > 0
    ? { high: createZoneReactivation('high'), low: createZoneReactivation('low') } : undefined
  const reactivatedSlots = reactivations ? [reactivations.high.active, reactivations.low.active] : []
  sides.push(...reactivatedSlots)
  const pivots = { high: [] as TrendlinePivot[], low: [] as TrendlinePivot[] }
  const detectTrendlines = showAutoTrendlines && (showMajorTrendlines || showMinorTrendlines)
  const replayTrendlines = showHistoricalTrendlines || !showMinorTrendlines
  const firstTrendlineIndex = replayTrendlines ? 0 : Math.max(0, bars.length - 1 - trendlineLookback)
  const closeBufferPercent = confirmationCloses === 1 ? Math.max(atrBufferPercent, decisiveClosePercent) : atrBufferPercent
  const atr = closeBufferPercent > 0 || zoneTolerancePercent > 0 || rejectionMode === 'atr' || detectTrendlines || includeRetestPressure
    ? createAtrCalculator().sync(bars, 14, 'market-structure').atr
    : undefined
  const atrAt = (index: number) => {
    const point = atr?.[index]
    return point && 'value' in point ? point.value : undefined
  }
  const previousAtr = (index: number) => atrAt(index - 1)
  const breakoutBuffer = (index: number) => {
    if (closeBufferPercent === 0) return 0
    const value = previousAtr(index)
    return value === undefined ? undefined : value * closeBufferPercent / 100
  }

  const beginLevel = (slot: SwingSlot, time: OhlcBar['time'], candidate?: Candidate) => {
    setSwing(slot, candidate)
    if (candidate) levelTiming.set(swingKey(candidate.pivot), {
      confirmedAt: candidate.confirmedAt, activeFrom: time, tolerance: candidate.tolerance,
    })
  }

  const retireLevel = (slot: SwingSlot, time: OhlcBar['time']) => {
    if (!slot.level) return
    retiredContext?.[slot.level.side].add(slot.level)
    reactivations?.[slot.level.side].add(slot.level, time)
    const archive = slot.tested ? replacedTestedLevels : replacedUntouchedLevels
    for (const segment of slot.cluster?.earlier ?? []) archive.push(segment)
    archive.push({ ...slot.level, end: time })
  }

  const fartherOut = (candidate: Pivot, current: Swing) =>
    (candidate.price - current.price) * justInside(candidate.side) > 0

  const mergeReactivated = (slot: SwingSlot, other: Swing, time: OhlcBar['time']) => {
    const level = slot.level
    if (!level?.zone || !other.zone || !overlapsZone(level.zone, other.zone) || isAttempting(slot)) return false
    // Keep the active identity. Signal snapshots keep the bounds in force on their own candles.
    const key = swingKey(level)
    const oldZone = level.zone
    const lower = Math.min(oldZone.lower, other.zone.lower)
    const upper = Math.max(oldZone.upper, other.zone.upper)
    const changed = lower !== oldZone.lower || upper !== oldZone.upper
    const zone = changed ? { lower, upper, from: time } : oldZone
    const combined = { ...level, price: level.side === 'high' ? upper : lower, zone }
    const merge = zoneMerges.get(key) ?? { level: combined, from: oldZone.from, mergedAt: time, members: new Set([key]) }

    function addMember(member: Swing) {
      const memberKey = swingKey(member)
      const earlier = zoneMerges.get(memberKey)
      if (earlier === merge) return
      const from = earlier?.from ?? (member.reactivatedAt === undefined ? member.start : member.zone?.from ?? member.start)
      if (from < merge.from) merge.from = from
      for (const alias of earlier?.members ?? [memberKey]) {
        merge.members.add(alias)
        zoneMerges.set(alias, merge)
      }
    }

    if (slot.reactivatedFrom?.side === level.side) addMember(slot.reactivatedFrom)
    addMember(other)
    merge.level = combined
    merge.mergedAt = time
    zoneMerges.set(key, merge)
    slot.level = combined
    if (changed) slot.rejection = undefined
    return true
  }

  const adoptCandidate = (slot: SwingSlot, candidate: Candidate, time: OhlcBar['time'], outer?: SwingSlot,
    mergeAtClose = true) => {
    const revived = reactivations?.[candidate.pivot.side].active
    if (revived?.level?.zone) {
      const { pivot, tolerance } = candidate
      if (tolerance > 0) {
        const zone = zoneBounds(pivot.side, { min: pivot.price, max: pivot.price, tolerance }, pivot.start)
        if (overlapsZone(revived.level.zone, zone)) {
          if (mergeAtClose && mergeReactivated(revived, { ...pivot, zone }, time)) return
        } else if (coversPrice(revived.level.zone, pivot.price)) return
      } else if (coversPrice(revived.level.zone, pivot.price)) return
    }
    if (mergeSwing(slot, candidate.pivot, time)) return
    const level = slot.level
    if (outer && keepOuterLevels && level && fartherOut(level, candidate.pivot) && !isAttempting(outer) &&
      (!outer.level || fartherOut(level, outer.level))) {
      retireLevel(outer, time)
      Object.assign(outer, slot)
    } else retireLevel(slot, time)
    beginLevel(slot, time, candidate)
  }

  const confirmPivot = (slot: SwingSlot, pivot: Pivot, index: number, thresholds: RejectionThresholds | undefined, outer?: SwingSlot) => {
    const confirmedAt = bars[index].time
    const candidate = { pivot, confirmedAt, tolerance: (previousAtr(index) ?? 0) * zoneTolerancePercent / 100 }
    if (isAttempting(slot)) {
      slot.queued = candidate
      return
    }
    adoptCandidate(slot, candidate, confirmedAt, outer)
    const level = slot.level
    if (level?.start === pivot.start && thresholds) {
      // A newly active level can record this touch at the close. A later close must confirm it.
      detectRejection(slot, level, bars[index], index, bars[index - 1].close, thresholds)
    }
  }

  const confirmContext = (slot: SwingSlot, local: SwingSlot, pivot: Pivot, index: number, thresholds: RejectionThresholds | undefined) => {
    if ((local.level && !fartherOut(pivot, local.level)) ||
      (slot.level && !fartherOut(pivot, slot.level))) return
    if (slot.queued && !fartherOut(pivot, slot.queued.pivot)) return
    confirmPivot(slot, pivot, index, thresholds)
  }

  const reconcileOuter = (outer: SwingSlot, local: SwingSlot, time: OhlcBar['time']) => {
    if (!outer.level || !local.level || isAttempting(outer)) return
    const distance = (outer.level.price - local.level.price) * justInside(outer.level.side)
    if (distance > 0 && (!local.level.zone || !outer.level.zone ||
      local.level.zone.upper < outer.level.zone.lower || outer.level.zone.upper < local.level.zone.lower)) return
    retireLevel(outer, time)
    setSwing(outer)
  }

  // The live feed can revise the last candle until its successor arrives.
  const closedCount = allBarsClosed ? bars.length : bars.length - 1
  for (let i = strength * 2; i < closedCount; i++) {
    const bar = bars[i]
    const previousClose = bars[i - 1].close
    for (let j = recentBreakouts.length - 1; j >= 0; j--) {
      const { level, expires } = recentBreakouts[j]
      const backThrough = level.side === 'high' ? bar.close < level.price : bar.close > level.price
      if (backThrough) signals.push({ ...level, time: bar.time, kind: 'invalidated' })
      if (backThrough || i === expires) recentBreakouts.splice(j, 1)
    }
    const buffer = breakoutBuffer(i)
    const rejectionAtr = rejectionMode === 'atr' ? previousAtr(i) : undefined
    const thresholds = rejectionMode === 'simple' ? simpleRejection : rejectionAtr ? {
      touch: rejectionAtr * rejectionTouchPercent / 100,
      move: rejectionAtr * rejectionMovePercent / 100,
      window: rejectionWindow,
    } : undefined
    for (const slot of sides) {
      const level = slot.level
      if (!level) continue
      const isHigh = level.side === 'high'
      const closeDistance = isHigh ? bar.close - level.price : level.price - bar.close
      const wickDistance = isHigh ? bar.high - level.price : level.price - bar.low
      const kind = classifyCrossing(slot, level, closeDistance, wickDistance, buffer, confirmationCloses)
      if (retestHistory && kind === 'sweep' && !slot.retests) {
        const history: RetestSnapshot[] = []
        retestHistory.set(swingKey(level), history)
        slot.retests = createSweepRetests(level.side, history)
      }
      if (kind !== 'confirmed') {
        slot.retests?.update(bar, i, innerEdge(level), kind === 'sweep' ? { atr: atrAt(i) } : undefined)
      }
      if (kind) {
        slot.rejection = undefined
        const signal: Signal = { ...level, time: bar.time, kind }
        if (kind === 'confirmed' && retiredContext) {
          const outer = isHigh ? outerHigh : outerLow
          const olderLevel = retiredContext[level.side].nearestOutside(level, bar.close, outer.level, reactivations?.[level.side].active.level)
          if (olderLevel) signal.breakoutContext = { kind: 'internal', olderLevel }
          else if (slot === outer) signal.breakoutContext = { kind: 'outer' }
        }
        signals.push(signal)
      } else if (thresholds) {
        const testedLevel = detectRejection(slot, level, bar, i, previousClose, thresholds)
        if (testedLevel) {
          slot.tested = true
          signals.push({ ...testedLevel, time: bar.time, kind: 'rejection' })
        }
      }
      if (kind === 'sweep' || kind === 'failed' || kind === 'reclaim') slot.tested = true
      if (kind === 'failed' || kind === 'reclaim') {
        slot.closes = 0
        if (slot.queued) {
          const queued = slot.queued
          slot.queued = undefined
          // Reconcile overlap after the other slots have classified this candle.
          adoptCandidate(slot, queued, bar.time, slot === high ? outerHigh : slot === low ? outerLow : undefined, false)
        }
      } else if (kind === 'confirmed') {
        for (const segment of slot.cluster?.earlier ?? []) replacedTestedLevels.push(segment)
        broken.push({ ...level, end: bar.time })
        reactivations?.[oppositeSide(level.side)].add(level, bar.time)
        if (failureWindow > 0) recentBreakouts.push({ level, expires: i + failureWindow })
        beginLevel(slot, bar.time, slot.queued)
      }
    }

    if (reactivations && thresholds) {
      for (const side of ['high', 'low'] as const) {
        const reactivation = reactivations[side]
        const confirmed = reactivation.confirm(bar, i, previousClose, thresholds)
        if (!confirmed) continue
        const slot = reactivation.active
        const level = { ...confirmed.target, reactivatedAt: bar.time }
        retireLevel(slot, bar.time)
        setSwing(slot)
        slot.level = level
        slot.reactivatedFrom = confirmed.source
        slot.tested = true
        const timing = levelTiming.get(swingKey(confirmed.source))
        levelTiming.set(swingKey(level), { confirmedAt: timing?.confirmedAt ?? level.start, activeFrom: bar.time, tolerance: 0 })

        // Absorb same-side swings with real price overlap. Keep the point-level deduplication.
        for (const duplicate of side === 'high' ? [high, outerHigh] : [low, outerLow]) {
          if (!duplicate.level || isAttempting(duplicate)) continue
          if (mergeReactivated(slot, duplicate.level, bar.time)) {
            setSwing(duplicate)
            continue
          }
          if (!coversPrice(slot.level?.zone, duplicate.level.price)) continue
          retireLevel(duplicate, bar.time)
          setSwing(duplicate)
        }
        signals.push({ ...level, time: bar.time, kind: 'rejection' })
      }
    }

    const pivot = bars[i - strength]
    const { isHigh, isLow } = confirmedSwing(bars, i - strength, strength)
    if (isHigh) {
      const swing = { side: 'high', start: pivot.time, price: pivot.high } as const
      if (detectTrendlines && i - strength >= firstTrendlineIndex) {
        pivots.high.push({ index: i - strength, confirmedAt: i, price: swing.price })
      }
      confirmPivot(high, swing, i, thresholds, outerHigh)
    }
    if (isLow) {
      const swing = { side: 'low', start: pivot.time, price: pivot.low } as const
      if (detectTrendlines && i - strength >= firstTrendlineIndex) {
        pivots.low.push({ index: i - strength, confirmedAt: i, price: swing.price })
      }
      confirmPivot(low, swing, i, thresholds, outerLow)
    }
    if (secondary && i >= secondary * 2) {
      const contextPivot = bars[i - secondary]
      const context = confirmedSwing(bars, i - secondary, secondary)
      if (context.isHigh) confirmContext(outerHigh, high, { side: 'high', start: contextPivot.time, price: contextPivot.high, secondary: true }, i, thresholds)
      if (context.isLow) confirmContext(outerLow, low, { side: 'low', start: contextPivot.time, price: contextPivot.low, secondary: true }, i, thresholds)
    }
    if (reactivations) {
      for (const [slot, revival] of [[high, reactivations.high.active], [low, reactivations.low.active],
        [outerHigh, reactivations.high.active], [outerLow, reactivations.low.active]]) {
        if (slot.level && !isAttempting(slot) && mergeReactivated(revival, slot.level, bar.time)) setSwing(slot)
      }
    }
    if (contextEnabled) {
      reconcileOuter(outerHigh, high, bar.time)
      reconcileOuter(outerLow, low, bar.time)
    }
    retiredContext?.high.discardCrossed(bar.close)
    retiredContext?.low.discardCrossed(bar.close)
  }

  const diagonals = (['high', 'low'] as const).map(side =>
    calculateTrendlines(bars, side, pivots[side], confirmationCloses, breakoutBuffer, previousAtr, {
      includeHistory: showHistoricalTrendlines, showMajor: showMajorTrendlines, showMinor: showMinorTrendlines,
      touchSpacing: Math.max(4, strength * 2), lookback: trendlineLookback, allBarsClosed,
    }))
  return {
    broken, replacedTestedLevels, replacedUntouchedLevels, signals, levelTiming, retestHistory, zoneMerges,
    trendlines: diagonals.flatMap(({ current }) => current ? [current] : []),
    historicalTrendlines: diagonals.flatMap(({ history }) => history).sort((a, b) => a.endIndex - b.endIndex),
    high: high.level, low: low.level,
    outerLevels: [outerHigh, outerLow].flatMap(slot => slot.level ? [slot.level] : []),
    reactivatedLevels: reactivatedSlots.flatMap(slot => slot.level ? [slot.level] : []),
    activeZoneSegments: sides.flatMap(slot => slot.cluster?.earlier ?? []),
    pending: sides.flatMap(slot => slot.closes > 0 && slot.level ? [slot.level] : []),
    activeTestedLevels: sides.flatMap(slot => slot.tested && slot.level ? [slot.level] : []),
  }
}
