import type { OhlcBar } from '../../contracts/OhlcBar'
import type { ReactionBandInputs, ReactionBandMarkerKind } from './reaction-band-preferences'
import { bandWidth, createTurnTracker, samePriceArea, type Bounds } from './reaction-band-range'

export type BandRole = 'support' | 'resistance'
export type PriceObservation = { at: number; price: number; high?: number; low?: number; touchAt?: number }
type Counts = Record<BandRole, number[]>
export type Marker = {
  id: number; role: BandRole; kind: ReactionBandMarkerKind; touchAt: number; time: number; price: number
  quote: boolean; depth: number; inside: number; outside: number
  breakAt?: number; acceptedAt?: number; flippedTo?: BandRole; counts?: Counts
}
type Visit = {
  id: number; at: number; depth: number; inside: number; outside: number; outsideRun: number
  marker?: Marker; retestArmed?: boolean; retesting?: boolean; quote: boolean
}
export type Band = Bounds & {
  id: number; role: BandRole; from: number; lastAt: number; confirmedAt?: number; active: boolean
  markers: Marker[]
}
type TrackedBand = Band & { initialWidth: number; armed: boolean; visit?: Visit }
const opposite = (role: BandRole): BandRole => role === 'support' ? 'resistance' : 'support'
const direction = (role: BandRole) => role === 'support' ? -1 : 1
const maxMergedWidth = 2.2
const areaSpan = (a: Bounds, b: Bounds) => Math.max(a.upper, b.upper) - Math.min(a.lower, b.lower)

export function createReactionBands(settings: ReactionBandInputs, tick: number) {
  const bands: TrackedBand[] = []
  const minimumWidth = tick * settings.minimumTicks
  const turn = createTurnTracker(minimumWidth, tick)
  let previous: PriceObservation | undefined
  let bandId = 0, visitId = 0
  const epsilon = tick / 1000
  const departure = (band: Band) => Math.max(2 * tick, bandWidth(band) * settings.departurePercent / 100)
  const quote = (point: PriceObservation) => point.touchAt === undefined
  const roleBands = (role: BandRole) => bands.filter(band => band.active && band.role === role)

  function counts(band: Band, paired: boolean): Counts {
    const result: Counts = { support: [], resistance: [] }
    const counterpart = paired ? roleBands(opposite(band.role)).filter(other => band.role === 'support'
      ? other.lower > band.upper : other.upper < band.lower)
      .sort((a, b) => band.role === 'support' ? a.lower - b.lower : b.upper - a.upper)[0] : undefined
    for (const zone of counterpart ? [band, counterpart] : [band]) {
      for (const marker of zone.markers) if (marker.kind === 'rejection') result[marker.role].push(marker.id)
    }
    for (const role of ['support', 'resistance'] as const) result[role].sort((a, b) => a - b)
    return result
  }

  function mark(band: TrackedBand, visit: Visit, point: PriceObservation, kind: ReactionBandMarkerKind) {
    if (!visit.marker) {
      visit.marker = { id: visit.id, role: band.role, touchAt: visit.at, kind, time: point.at, price: point.price,
        quote: visit.quote, depth: visit.depth, inside: visit.inside, outside: visit.outside }
      band.markers.push(visit.marker)
    }
    const marker = visit.marker
    Object.assign(marker, { kind, time: point.at, price: point.price, quote: visit.quote,
      depth: visit.depth, inside: visit.inside, outside: visit.outside })
    band.lastAt = point.at
    return marker
  }

  function accept(band: TrackedBand, visit: Visit, point: PriceObservation) {
    const marker = mark(band, visit, point, band.role === 'support' ? 'breakdown' : 'breakout')
    marker.acceptedAt ??= point.at
    return marker
  }

  function newVisit(at: number, exact: boolean): Visit {
    return { id: ++visitId, at, depth: 0, inside: 0, outside: 0, outsideRun: 0, quote: exact }
  }

  function updateBand(band: TrackedBand, point: PriceObservation) {
    const sign = direction(band.role)
    const near = sign === 1 ? band.lower : band.upper
    const far = sign === 1 ? band.upper : band.lower
    const close = point.price
    const width = bandWidth(band)
    const leave = departure(band)
    const sweep = Math.max(2 * tick, width * settings.sweepPercent / 100)
    const breakout = Math.max(sweep, width * settings.breakoutPercent / 100)
    const hold = Math.max(2 * tick, width * settings.holdPercent / 100)
    const away = (near - close) * sign
    const depth = (close - far) * sign
    const extreme = sign === 1 ? (point.high ?? close) : (point.low ?? close)

    if (!band.visit && band.armed && (extreme - near) * sign >= -epsilon) {
      band.visit = newVisit(point.touchAt ?? point.at, quote(point))
      band.lastAt = point.at
      band.active = true
    }
    const visit = band.visit
    if (!visit) {
      if (away + epsilon >= leave) band.armed = true
      return
    }

    visit.quote &&= quote(point)
    visit.depth = Math.max(visit.depth, depth)
    const priorDepth = previous ? (previous.price - far) * sign : 0
    const elapsed = previous && quote(point) && quote(previous) ? point.at - previous.at : 0
    // A feed gap is missing evidence. Closed candles also have no intrabar clock.
    const continuous = elapsed > 0 && elapsed <= 30
    if (continuous && priorDepth >= -width && priorDepth <= 0 && depth >= -width && depth <= 0) visit.inside += elapsed
    if (depth + epsilon >= hold && priorDepth + epsilon >= hold && continuous) {
      visit.outside += elapsed
      visit.outsideRun += elapsed
    } else if (depth + epsilon < hold || elapsed > 30 || !visit.quote) visit.outsideRun = 0

    if (away + epsilon >= leave) {
      const developed = visit.marker?.acceptedAt !== undefined || visit.outside >= Math.min(5, settings.acceptanceSeconds / 2)
      const kind = visit.marker && developed ? 'failedAuction' : visit.depth + epsilon >= sweep ? 'sweep' : 'rejection'
      mark(band, visit, point, kind)
      if (kind === 'rejection' || kind === 'sweep') band.confirmedAt ??= point.at
      band.active = true
      band.visit = undefined
      band.armed = true
      return
    }
    if (!visit.marker && depth + epsilon >= breakout) {
      const marker = mark(band, visit, point, band.role === 'support' ? 'breakdownAttempt' : 'breakoutAttempt')
      marker.breakAt = point.at
      marker.counts = counts(band, true)
    }
    if (!visit.marker) return

    const outsideDeparture = Math.max(leave, hold)
    const wasArmed = visit.retestArmed
    if (depth + epsilon >= outsideDeparture) visit.retestArmed = true
    if (wasArmed && depth <= epsilon) {
      visit.retesting = true
      band.active = true
      band.lastAt = point.at
    }
    if (visit.retesting && depth + epsilon >= outsideDeparture) {
      const marker = accept(band, visit, point)
      band.role = opposite(band.role)
      marker.flippedTo = band.role
      band.confirmedAt ??= point.at
      band.active = true
      band.visit = undefined
      band.armed = true
      return true
    }
    if (visit.marker.acceptedAt === undefined && visit.outsideRun >= settings.acceptanceSeconds &&
      visit.depth + epsilon >= breakout + hold) accept(band, visit, point)
    if (visit.marker.acceptedAt !== undefined && depth >= Math.max(6 * width, breakout + hold)) band.active = false
  }

  function merge(band: TrackedBand, other: TrackedBand) {
    band.from = Math.min(band.from, other.from)
    band.lastAt = Math.max(band.lastAt, other.lastAt)
    if (other.confirmedAt !== undefined) band.confirmedAt = Math.min(band.confirmedAt ?? Infinity, other.confirmedAt)
    band.active ||= other.active
    band.armed ||= other.armed
    band.visit ??= other.visit
    for (const event of other.markers) {
      const duplicate = band.markers.some(existing => existing.kind === event.kind && existing.role === event.role &&
        existing.touchAt <= event.time && event.touchAt <= existing.time)
      if (!duplicate || event === band.visit?.marker) band.markers.push(event)
    }
    band.markers.sort((a, b) => a.id - b.id)
    bands.splice(bands.indexOf(other), 1)
  }

  function mergeNeighbors(band: TrackedBand, neighbors: TrackedBand[]) {
    for (const other of neighbors) {
      if (other === band || (band.visit && other.visit) || !samePriceArea(band, other, tick)) continue
      if (areaSpan(band, other) > Math.max(band.initialWidth, other.initialWidth) * maxMergedWidth) continue
      band.lower = Math.min(band.lower, other.lower)
      band.upper = Math.max(band.upper, other.upper)
      merge(band, other)
    }
  }

  function observe(point: PriceObservation) {
    if (!Number.isFinite(point.price) || !Number.isFinite(point.at)) return
    let flips: TrackedBand[] | undefined
    for (const band of bands) if (updateBand(band, point)) (flips ??= []).push(band)
    for (const band of flips ?? []) if (bands.includes(band)) {
      mergeNeighbors(band, bands.filter(other => other.role === band.role))
    }
    const candidate = turn(point)
    previous = point
    if (!candidate) return

    const { role, bounds, point: extreme } = candidate
    // A penetration being tracked by a band should resolve before it seeds a new area here.
    if (bands.some(band => band.visit?.marker && extreme.price >= band.lower - departure(band) &&
      extreme.price <= band.upper + departure(band) && band.role !== role)) return
    if (bands.some(band => {
      const event = band.markers.at(-1)
      return event?.role === role && event.depth > 0 && event.touchAt <= extreme.at && extreme.at <= event.time &&
        (event.kind === 'sweep' || event.kind === 'failedAuction' || event.kind === 'rejection')
    })) return

    const matches = bands.filter(band => band.role === role && samePriceArea(band, bounds, tick) &&
      areaSpan(band, bounds) <= Math.max(band.initialWidth, bandWidth(bounds)) * maxMergedWidth)
    if (matches.length) {
      const band = matches[0]
      if (!band.visit) {
        const approachedEdge = role === 'support' ? band.upper : band.lower
        const nearby = direction(role) * (extreme.price - approachedEdge) < 0
        if (nearby && extreme.at > band.lastAt && band.armed) {
          mark(band, newVisit(extreme.at, extreme.exact && quote(point)), point, 'rejection')
          band.confirmedAt ??= point.at
          band.active = true
        }
        if (extreme.price < band.lower || extreme.price > band.upper) {
          band.lower = Math.min(band.lower, bounds.lower)
          band.upper = Math.max(band.upper, bounds.upper)
        }
      }
      mergeNeighbors(band, matches)
      return
    }

    const peers = roleBands(role)
    const sign = direction(role)
    const interior = peers.some(band => (extreme.price - (sign === 1 ? band.lower : band.upper)) * sign < 0)
    const outsideOpposite = roleBands(opposite(role)).some(band => band.visit?.marker?.acceptedAt !== undefined &&
      (extreme.price - (sign === 1 ? band.lower : band.upper)) * sign < 0)
    if (interior && !outsideOpposite) return
    const band: TrackedBand = { ...bounds, id: ++bandId, from: extreme.at, lastAt: point.at, role, active: true,
      armed: true, initialWidth: bandWidth(bounds), markers: [] }
    // Preserve the initial reaction as soon as the departure is observed.
    mark(band, newVisit(extreme.at, extreme.exact && quote(point)), point, 'rejection')
    bands.push(band)
    for (const peer of peers) {
      if (!peer.visit && !peer.confirmedAt) peer.active = false
    }
  }

  function status(band: Band) {
    const visit = bands.find(item => item === band)?.visit
    if (visit?.retesting) return 'Retest from the other side'
    if (visit?.marker?.acceptedAt !== undefined) return 'Price accepted beyond band'
    if (visit?.marker) return 'Break attempt · acceptance pending'
    return visit ? 'Testing band' : undefined
  }
  return { observe, bands, counts, status }
}

export function candleObservation(bar: OhlcBar, step: number): PriceObservation {
  return { at: bar.time + step, touchAt: bar.time, high: bar.high, low: bar.low, price: bar.close }
}
