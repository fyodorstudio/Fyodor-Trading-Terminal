import type { OhlcBar } from '../../contracts/OhlcBar'
import type { ReactionBandInputs, ReactionBandMarkerKind } from './reaction-band-preferences'

type Bounds = { lower: number; upper: number }
type Approach = 1 | -1
type Footprint = Bounds & { turn: number; approach: Approach }
type Reaction = Footprint & { confirmed: number }
type Visit = { approach: Approach; depth: number; breakaway: boolean }
type Marker = { kind: ReactionBandMarkerKind; time: OhlcBar['time']; price: number }
type Band = Bounds & {
  from: OhlcBar['time']; confirmedAt: OhlcBar['time']; activity: OhlcBar['time']; markers: Marker[]
}
type TrackedBand = { band: Band; checked: number; armed?: Approach; visit?: Visit }

const approaches = [-1, 1] as const
const width = ({ lower, upper }: Bounds) => upper - lower
const nearEdge = ({ lower, upper }: Bounds, approach: Approach) => approach === 1 ? lower : upper
const farEdge = ({ lower, upper }: Bounds, approach: Approach) => approach === 1 ? upper : lower
const wick = (bar: OhlcBar, approach: Approach) => approach === 1 ? bar.high : bar.low
const overlaps = (a: Bounds, b: Bounds) => a.lower < b.upper && b.lower < a.upper

function footprint(bar: OhlcBar, turn: number, approach: Approach, minimumWidth: number): Footprint {
  if (approach === 1) {
    const upper = bar.high
    return { turn, approach, upper, lower: Math.min(upper - minimumWidth, Math.max(bar.open, bar.close)) }
  }
  const lower = bar.low
  return { turn, approach, lower, upper: Math.max(lower + minimumWidth, Math.min(bar.open, bar.close)) }
}

function commonPrices(first: Bounds, second: Bounds, minimumWidth: number, tickSize: number, epsilon: number) {
  const common = { lower: Math.max(first.lower, second.lower), upper: Math.min(first.upper, second.upper) }
  if (width(common) + epsilon < Math.min(width(first), width(second)) / 2) return
  if (width(common) >= minimumWidth) return common
  const middle = (common.lower + common.upper) / 2
  const lower = Math.round((middle - minimumWidth / 2) / tickSize) * tickSize
  return { lower, upper: lower + minimumWidth }
}

function clearedBand(bar: OhlcBar, bounds: Bounds, approach: Approach, distance: number, epsilon: number) {
  const edge = nearEdge(bounds, approach)
  return (edge - wick(bar, approach)) * approach > epsilon && (edge - bar.close) * approach + epsilon >= distance
}

export function calculateReactionBands(bars: readonly OhlcBar[], settings: ReactionBandInputs, tickSize: number, allBarsClosed = false) {
  const closedCount = allBarsClosed ? bars.length : Math.max(0, bars.length - 1)
  if (!Number.isFinite(tickSize) || tickSize <= 0) return []
  const minimumWidth = tickSize * settings.minimumTicks
  const epsilon = tickSize / 1000
  const departure = (bounds: Bounds) => width(bounds) * settings.departurePercent / 100
  const forming: Partial<Record<Approach, Footprint>> = {}
  const seeds: Record<Approach, Reaction[]> = { [-1]: [], 1: [] }
  const widestSeed: Record<Approach, number> = { [-1]: 0, 1: 0 }
  const tracked: TrackedBand[] = []
  const openVisits = new Set<TrackedBand>()

  // Established bands do not overlap. Price order lets a candle find the zones it can reach.
  function firstBandAt(price: number) {
    let left = 0, right = tracked.length
    while (left < right) {
      const middle = (left + right) >>> 1
      if (tracked[middle].band.upper < price) left = middle + 1
      else right = middle
    }
    return left
  }

  function intersectsEstablished(bounds: Bounds) {
    for (let i = firstBandAt(bounds.lower); i < tracked.length && tracked[i].band.lower < bounds.upper; i++) {
      if (overlaps(tracked[i].band, bounds)) return true
    }
    return false
  }

  function clearSide(bar: OhlcBar, band: Band): Approach | undefined {
    if (bar.closeOnly) return
    for (const approach of approaches) {
      if (clearedBand(bar, band, approach, departure(band), epsilon)) return approach
    }
  }

  function firstSeedAt(reactions: Reaction[], price: number) {
    let left = 0, right = reactions.length
    while (left < right) {
      const middle = (left + right) >>> 1
      if (reactions[middle].lower < price) left = middle + 1
      else right = middle
    }
    return left
  }

  function remember(reaction: Reaction, bar: OhlcBar) {
    if (intersectsEstablished(reaction)) return
    const { approach } = reaction
    const candidates = seeds[approach]
    const start = firstSeedAt(candidates, reaction.lower - widestSeed[approach] - epsilon)
    let match: { seed: Reaction; bounds: Bounds; quality: number } | undefined
    let repeated = false
    for (let i = start; i < candidates.length && candidates[i].lower < reaction.upper; i++) {
      const seed = candidates[i]
      if (!overlaps(seed, reaction)) continue
      const common = commonPrices(seed, reaction, minimumWidth, tickSize, epsilon)
      if (!common) continue
      repeated = true
      const quality = width(common) / Math.max(width(seed), width(reaction))
      if (match && (match.quality > quality || (match.quality === quality && match.seed.turn <= seed.turn))) continue
      for (let j = reaction.turn - 1; j >= seed.confirmed; j--) {
        if (bars[j].closeOnly || !clearedBand(bars[j], common, seed.approach, departure(common), epsilon)) continue
        match = { seed, bounds: common, quality }
        break
      }
    }
    if (!match) {
      if (!repeated) {
        candidates.splice(firstSeedAt(candidates, reaction.lower), 0, reaction)
        widestSeed[approach] = Math.max(widestSeed[approach], width(reaction))
      }
      return
    }

    const { seed, bounds } = match
    if (intersectsEstablished(bounds)) return
    const band: Band = { ...bounds, from: bars[seed.turn].time, confirmedAt: bar.time, activity: bar.time, markers: [] }
    const index = firstBandAt(band.lower + epsilon)
    tracked.splice(index, 0, { band, checked: reaction.confirmed, armed: clearSide(bar, band) })
    for (const side of approaches) {
      const reactions = seeds[side]
      const first = firstSeedAt(reactions, band.lower - widestSeed[side] - epsilon)
      for (let i = firstSeedAt(reactions, band.upper) - 1; i >= first; i--) {
        if (overlaps(reactions[i], band)) reactions.splice(i, 1)
      }
    }
  }

  function startVisit(state: TrackedBand, bar: OhlcBar, index: number) {
    const { band, checked } = state
    for (let i = index - 1; i > checked; i--) {
      const approach = clearSide(bars[i], band)
      if (approach === undefined) continue
      state.armed = approach
      break
    }
    const { armed } = state
    state.checked = index
    if (armed === undefined || (wick(bar, armed) - nearEdge(band, armed)) * armed < -epsilon) {
      state.armed = clearSide(bar, band) ?? armed
      return
    }
    band.activity = bar.time
    state.visit = { approach: armed, depth: 0, breakaway: false }
    openVisits.add(state)
    updateVisit(state, state.visit, bar, index)
  }

  function updateVisit(state: TrackedBand, visit: Visit, bar: OhlcBar, index: number) {
    const { band } = state
    const { approach } = visit
    const far = farEdge(band, approach), near = nearEdge(band, approach)
    const closeThrough = (bar.close - far) * approach
    const span = width(band)
    const hold = span * settings.holdPercent / 100
    visit.depth = Math.max(visit.depth, (wick(bar, approach) - far) * approach)
    let kind: ReactionBandMarkerKind | undefined
    if (visit.breakaway && closeThrough + epsilon >= hold) kind = 'breakout'
    else if ((near - bar.close) * approach + epsilon >= departure(band)) {
      const sweep = Math.max(2 * tickSize, span * settings.sweepPercent / 100)
      kind = visit.depth + epsilon >= sweep ? 'sweep' : 'rejection'
    }
    if (!kind) {
      const progress = index >= 2 ? (bar.close - bars[index - 2].close) * approach : 0
      visit.breakaway = closeThrough + epsilon >= span * settings.breakoutPercent / 100 && progress + epsilon >= hold
      return
    }
    band.markers.push({ kind, time: bar.time, price: bar.close })
    band.activity = bar.time
    state.visit = undefined
    state.armed = clearSide(bar, band)
    state.checked = index
    openVisits.delete(state)
  }

  for (let index = Math.max(0, closedCount - settings.lookback); index < closedCount; index++) {
    const bar = bars[index]
    if (bar.closeOnly) {
      delete forming[-1]
      delete forming[1]
      for (const state of openVisits) if (state.visit) state.visit.breakaway = false
      continue
    }
    for (const state of openVisits) if (state.visit) updateVisit(state, state.visit, bar, index)
    const previousClose = bars[index - 1]?.close ?? bar.open
    const low = Math.min(bar.low, previousClose) - epsilon
    const high = Math.max(bar.high, previousClose) + epsilon
    for (let i = firstBandAt(low); i < tracked.length && tracked[i].band.lower <= high; i++) {
      const state = tracked[i]
      if (!state.visit && state.checked < index) startVisit(state, bar, index)
    }
    for (const approach of approaches) {
      const candidate = forming[approach]
      if (!candidate || (wick(bar, approach) - farEdge(candidate, approach)) * approach > epsilon) {
        forming[approach] = footprint(bar, index, approach, minimumWidth)
      } else if ((nearEdge(candidate, approach) - bar.close) * approach + epsilon >= departure(candidate)) {
        remember({ ...candidate, confirmed: index }, bar)
        delete forming[approach]
      }
    }
  }
  return tracked.map(({ band }) => band)
}
