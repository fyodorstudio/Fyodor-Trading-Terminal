import type { OhlcBar } from '../../contracts/OhlcBar'
import type { ReactionBandInputs, ReactionBandMarkerKind } from './reaction-band-preferences'
import { createReactionRangeFinder, type Boundary } from './reaction-band-range'

type Approach = 1 | -1
type Visit = { approach: Approach; depth: number; breakaway: boolean }
type Marker = { kind: ReactionBandMarkerKind; time: OhlcBar['time']; price: number }
type Band = Omit<Boundary, 'revisitedAt'> & {
  confirmedAt: OhlcBar['time']; until?: OhlcBar['time']; markers: Marker[]
}
type TrackedBand = { band: Band; armed?: Approach; visit?: Visit }
type RangeState = { support: TrackedBand; resistance: TrackedBand; span: number }

const approaches = [-1, 1] as const
const width = ({ lower, upper }: Band) => upper - lower
const nearEdge = ({ lower, upper }: Band, approach: Approach) => approach === 1 ? lower : upper
const farEdge = ({ lower, upper }: Band, approach: Approach) => approach === 1 ? upper : lower
const wick = (bar: OhlcBar, approach: Approach) => approach === 1 ? bar.high : bar.low

export function calculateReactionBands(bars: readonly OhlcBar[], settings: ReactionBandInputs, tickSize: number, allBarsClosed = false) {
  const closedCount = allBarsClosed ? bars.length : Math.max(0, bars.length - 1)
  if (!Number.isFinite(tickSize) || tickSize <= 0) return []
  const minimumWidth = tickSize * settings.minimumTicks
  if (!Number.isFinite(minimumWidth) || minimumWidth <= 0) return []
  const first = Math.max(0, closedCount - settings.lookback)
  let highest = -Infinity, lowest = Infinity
  for (let index = first; index < closedCount; index++) {
    const bar = bars[index]
    if (bar.closeOnly) continue
    highest = Math.max(highest, bar.high)
    lowest = Math.min(lowest, bar.low)
  }
  if (!Number.isFinite(highest - lowest)) return []
  const findRange = createReactionRangeFinder(minimumWidth, tickSize, highest - lowest)
  const epsilon = tickSize / 1000
  const departure = (band: Band) => width(band) * settings.departurePercent / 100
  let active: RangeState | undefined
  let completed: (RangeState & { endedAt: OhlcBar['time'] }) | undefined

  function clearSide(bar: OhlcBar, band: Band) {
    return approaches.find(approach => {
      const edge = nearEdge(band, approach)
      return (edge - wick(bar, approach)) * approach > epsilon &&
        (edge - bar.close) * approach + epsilon >= departure(band)
    })
  }

  function startBoundary({ from, lower, upper }: Boundary, bar: OhlcBar): TrackedBand {
    const band: Band = { from, lower, upper, confirmedAt: bar.time, markers: [] }
    return { band, armed: clearSide(bar, band) }
  }

  function updateVisit(state: TrackedBand, bar: OhlcBar, index: number) {
    const { band, armed } = state
    if (!state.visit && armed !== undefined && (wick(bar, armed) - nearEdge(band, armed)) * armed >= -epsilon) {
      state.visit = { approach: armed, depth: 0, breakaway: false }
    }
    const visit = state.visit
    if (!visit) {
      state.armed = clearSide(bar, band) ?? armed
      return
    }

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
    state.visit = undefined
    state.armed = clearSide(bar, band)
    return kind
  }

  for (let index = first; index < closedCount; index++) {
    const bar = bars[index]
    if (bar.closeOnly) {
      if (active?.support.visit) active.support.visit.breakaway = false
      if (active?.resistance.visit) active.resistance.visit.breakaway = false
      continue
    }
    if (active) {
      const support = updateVisit(active.support, bar, index)
      const resistance = updateVisit(active.resistance, bar, index)
      if (support === 'breakout' || resistance === 'breakout') {
        active.support.band.until = bar.time
        active.resistance.band.until = bar.time
        completed = { ...active, endedAt: bar.time }
        active = undefined
      }
    }

    const range = findRange(bar)
    if (!range) continue
    if (active) {
      // Interior rotations cannot replace an established pair of boundaries.
      const surrounds = range.span >= active.span * 1.25 && range.support.lower <= active.support.band.lower &&
        range.resistance.upper >= active.resistance.band.upper
      const movedOutside = (range.support.lower > active.resistance.band.upper || range.resistance.upper < active.support.band.lower) &&
        range.support.from > active.support.band.confirmedAt && range.resistance.from > active.resistance.band.confirmedAt
      if (!surrounds && !movedOutside) continue
    } else if (completed && range.span < completed.span * 1.25) {
      const { endedAt } = completed
      if (range.support.revisitedAt <= endedAt || range.resistance.revisitedAt <= endedAt) continue
    }
    active = { support: startBoundary(range.support, bar), resistance: startBoundary(range.resistance, bar), span: range.span }
  }
  const range = active ?? completed
  return range ? [range.support.band, range.resistance.band] : []
}
