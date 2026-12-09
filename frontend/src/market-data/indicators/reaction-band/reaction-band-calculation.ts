import type { OhlcBar } from '../../contracts/OhlcBar'
import type { ReactionBandInputs, ReactionBandMarkerKind } from './reaction-band-preferences'
import { createReactionRangeFinder, type Boundary, type RangeCandidate } from './reaction-band-range'

type Approach = 1 | -1
type Visit = { approach: Approach; touchAt: OhlcBar['time']; closeDepth: number; breakaway: boolean }
type Marker = { kind: ReactionBandMarkerKind; touchAt: OhlcBar['time']; time: OhlcBar['time']; price: number }
type Band = Omit<Boundary, 'revisitedAt'> & { confirmedAt: OhlcBar['time']; markers: Marker[] }
type TrackedBand = { band: Band; armed?: Approach; visit?: Visit }
type RangeState = { support: TrackedBand; resistance: TrackedBand; span: number }
type RangeBands = { support: Band; resistance: Band }
type EndedRange = RangeBands & { endedAt: OhlcBar['time']; span: number }
type Result = { active?: RangeBands; history: EndedRange[] }

const approaches = [-1, 1] as const
type Bounds = Pick<Band, 'lower' | 'upper'>
const width = ({ lower, upper }: Bounds) => upper - lower
const nearEdge = ({ lower, upper }: Bounds, approach: Approach) => approach === 1 ? lower : upper
const farEdge = ({ lower, upper }: Bounds, approach: Approach) => approach === 1 ? upper : lower
const wick = (bar: OhlcBar, approach: Approach) => approach === 1 ? bar.high : bar.low
const rangeBands = ({ support, resistance }: RangeState) => ({ support: support.band, resistance: resistance.band })

export function calculateReactionBands(bars: readonly OhlcBar[], settings: ReactionBandInputs, tickSize: number, allBarsClosed = false): Result {
  const closedCount = allBarsClosed ? bars.length : Math.max(0, bars.length - 1)
  const minimumWidth = tickSize * settings.minimumTicks
  const history: EndedRange[] = []
  if (!Number.isFinite(minimumWidth) || minimumWidth <= 0 || !Number.isFinite(tickSize) || tickSize <= 0) return { history }
  const first = Math.max(0, closedCount - settings.lookback)
  let highest = -Infinity, lowest = Infinity
  for (let index = first; index < closedCount; index++) {
    const bar = bars[index]
    if (bar.closeOnly) continue
    highest = Math.max(highest, bar.high)
    lowest = Math.min(lowest, bar.low)
  }
  if (!Number.isFinite(highest - lowest)) return { history }
  const findRange = createReactionRangeFinder(minimumWidth, tickSize, highest - lowest)
  const epsilon = tickSize / 1000
  const departure = (band: Band) => width(band) * settings.departurePercent / 100
  const hold = (band: Bounds) => width(band) * settings.holdPercent / 100
  let active: RangeState | undefined

  function clearSide(bar: OhlcBar, band: Band, formationApproach?: Approach) {
    return approaches.find(approach => (formationApproach === undefined || approach === formationApproach) &&
      (nearEdge(band, approach) - bar.close) * approach + epsilon >= departure(band))
  }

  function breaksAway(band: Bounds, approach: Approach, index: number) {
    const bar = bars[index]
    if (bar.closeOnly) return false
    const distance = (bar.close - farEdge(band, approach)) * approach
    const progress = index >= 2 && !bars[index - 2].closeOnly ? (bar.close - bars[index - 2].close) * approach : 0
    return distance + epsilon >= width(band) * settings.breakoutPercent / 100 && progress + epsilon >= hold(band)
  }

  function updateVisit(state: TrackedBand, bar: OhlcBar, index: number, formationApproach?: Approach) {
    const { band, armed } = state
    if (!state.visit && armed !== undefined && (wick(bar, armed) - nearEdge(band, armed)) * armed >= -epsilon) {
      state.visit = { approach: armed, touchAt: bar.time, closeDepth: 0, breakaway: false }
    }
    const visit = state.visit
    if (!visit) {
      state.armed = clearSide(bar, band, formationApproach) ?? armed
      return
    }

    const { approach } = visit
    const closeThrough = (bar.close - farEdge(band, approach)) * approach
    visit.closeDepth = Math.max(visit.closeDepth, closeThrough)
    let kind: ReactionBandMarkerKind | undefined
    if (visit.breakaway && closeThrough + epsilon >= hold(band)) kind = 'breakout'
    else if ((nearEdge(band, approach) - bar.close) * approach + epsilon >= departure(band)) {
      const sweep = Math.max(2 * tickSize, width(band) * settings.sweepPercent / 100)
      kind = visit.closeDepth + epsilon >= sweep ? 'sweep' : 'rejection'
    }
    if (!kind) {
      visit.breakaway = formationApproach === undefined && breaksAway(band, approach, index)
      return
    }
    band.markers.push({ kind, touchAt: visit.touchAt, time: bar.time, price: bar.close })
    state.visit = undefined
    state.armed = clearSide(bar, band, formationApproach)
    return kind
  }

  function formationStart(range: RangeCandidate, confirmed: number) {
    const earliest = Math.min(range.support.from, range.resistance.from)
    // Stop at the last accepted escape before the first selected turn so older
    // visits at the same prices do not get attached to this range.
    let index = confirmed
    while (index > first && bars[index].time >= earliest) index--
    for (; index > first; index--) {
      const bar = bars[index]
      if (bar.closeOnly) continue
      if ((range.support.lower - bar.close + epsilon >= hold(range.support) && breaksAway(range.support, -1, index - 1)) ||
        ((bar.close - range.resistance.upper) + epsilon >= hold(range.resistance) && breaksAway(range.resistance, 1, index - 1))) {
        return index + 1
      }
    }
    return first
  }

  function startBoundary({ from, lower, upper }: Boundary, start: number, confirmed: number, approach: Approach): TrackedBand {
    const band: Band = { from, lower, upper, confirmedAt: bars[confirmed].time, markers: [] }
    const startingPrice = bars[start - 1]?.close ?? bars[start].open
    const armed = (nearEdge(band, approach) - startingPrice) * approach >= -epsilon ? approach : undefined
    const state: TrackedBand = { band, armed }
    // The pair becomes visible on confirmation. Its earlier reactions are chart history.
    for (let index = start; index <= confirmed; index++) {
      if (!bars[index].closeOnly) updateVisit(state, bars[index], index, approach)
    }
    const firstTouch = band.markers[0]?.touchAt
    if (firstTouch !== undefined && firstTouch < band.from) band.from = firstTouch
    return state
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
        history.push({ ...rangeBands(active), span: active.span, endedAt: bar.time })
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
      history.push({ ...rangeBands(active), span: active.span, endedAt: bar.time })
    } else {
      const completed = history.at(-1)
      if (completed && range.span < completed.span * 1.25 &&
        (range.support.revisitedAt <= completed.endedAt || range.resistance.revisitedAt <= completed.endedAt)) continue
    }
    const start = formationStart(range, index)
    active = {
      support: startBoundary(range.support, start, index, -1),
      resistance: startBoundary(range.resistance, start, index, 1),
      span: range.span,
    }
  }

  return { active: active && rangeBands(active), history }
}
