import type { OhlcBar } from '../../contracts/OhlcBar'
import type { ReactionBandInputs, ReactionBandMarkerKind } from './reaction-band-preferences'
import { bandWidth, createTurnTracker, samePriceArea, type Bounds } from './reaction-band-range'

export type BandRole = 'support' | 'resistance'
export type PriceObservation = { at: number; price: number; high?: number; low?: number; touchAt?: number }
type Counts = Record<BandRole, number[]>
export type Marker = {
  id: number; role: BandRole; kind: ReactionBandMarkerKind; touchAt: number; time: number; price: number
  quote: boolean; depth: number; inside: number; outside: number; separation: number
  breakAt?: number; acceptedAt?: number; flippedTo?: BandRole; counts?: Counts
}
type Visit = {
  id: number; at: number; depth: number; inside: number; outside: number; outsideRun: number
  outsideCandles: number; separation: number; marker?: Marker; retestArmed?: boolean; retesting?: boolean; quote: boolean
}
export type Band = Bounds & {
  id: number; role: BandRole; from: number; lastAt: number; confirmedAt?: number; active: boolean
  markers: Marker[]
}
export type BandSelection = { band: Band; role: BandRole; separation?: number }
export type StructurePeriod = { from: number; episode: number; levels: BandSelection[] }
type TrackedBand = Band & { initialWidth: number; structureMove?: number; separation?: number; awaySince?: number; armed: boolean; visit?: Visit }
const opposite = (role: BandRole): BandRole => role === 'support' ? 'resistance' : 'support'
const direction = (role: BandRole) => role === 'support' ? -1 : 1
const maxMergedWidth = 2.2
const areaSpan = (a: Bounds, b: Bounds) => Math.max(a.upper, b.upper) - Math.min(a.lower, b.lower)

export function createReactionBands(settings: ReactionBandInputs, tick: number) {
  const bands: TrackedBand[] = []
  const minimumWidth = tick * settings.minimumTicks
  const turn = createTurnTracker(minimumWidth, tick)
  const structuralTurn = createTurnTracker(minimumWidth, tick, true)
  const primary: Partial<Record<BandRole, TrackedBand>> = {}
  const structure: StructurePeriod[] = []
  let previous: PriceObservation | undefined
  let bandId = 0, visitId = 0
  const epsilon = tick / 1000
  const departure = (band: Band) => Math.max(2 * tick, bandWidth(band) * settings.departurePercent / 100)
  const quote = (point: PriceObservation) => point.touchAt === undefined
  const roleBands = (role: BandRole) => bands.filter(band => band.active && band.role === role)

  function recordStructure(at: number) {
    const levels = (['support', 'resistance'] as const).flatMap(role => {
      const band = primary[role]
      return band ? [{ band, role, separation: band.separation }] : []
    })
    const prior = structure.at(-1)
    if (prior && levels.length === prior.levels.length &&
      levels.every((level, index) => level.band === prior.levels[index].band && level.role === prior.levels[index].role)) return
    const replaced = prior?.levels.some(level => !levels.some(next => next.band === level.band))
    structure.push({ from: Math.max(at, prior?.from ?? at), episode: (prior?.episode ?? 1) + Number(!!replaced), levels })
  }

  function selection(band: TrackedBand | undefined, candidate: Turn) {
    const { role, point: extreme, move } = candidate
    const prior = primary[role]
    const counterpart = primary[opposite(role)]
    if (band && prior === band) return undefined
    const sign = direction(role)
    const beyond = (other: Band) => sign * (extreme.price - (sign === 1 ? other.upper : other.lower))
    const contextStart = structure.at(-1)?.from ?? -Infinity
    const relocated = band && [prior, counterpart].some(other => {
      const breakAt = other?.visit?.marker?.breakAt
      if (!other || breakAt === undefined || other.visit?.marker?.acceptedAt === undefined) return false
      const fromBrokenSide = (extreme.price - (other.lower + other.upper) / 2) * direction(other.role)
      return fromBrokenSide >= move && band.markers.filter(marker => marker.kind === 'rejection' && marker.touchAt > breakAt).length >= 2
    })
    const rejection = band?.markers.at(-1)
    const nearerEdge = prior ? sign * (extreme.price - (sign === 1 ? prior.lower : prior.upper)) : 0
    const closerTest = prior && band?.confirmedAt !== undefined && prior.lastAt < contextStart &&
      nearerEdge < 0 && nearerEdge >= -1.5 * move && rejection?.kind === 'rejection' && rejection.touchAt === extreme.at
    const newRangeEdge = prior && counterpart && prior.lastAt < contextStart && extreme.at >= contextStart &&
      beyond(counterpart) >= 3 * move && -beyond(prior) >= Math.max(2 * move, beyond(counterpart) * 0.65)
    const expansion = prior && counterpart && (prior.role === 'support' ? counterpart.upper - prior.lower : prior.upper - counterpart.lower)
    const extendsRange = prior?.visit?.marker?.acceptedAt !== undefined && expansion !== undefined &&
      beyond(prior) >= Math.max(move, expansion)
    if (prior && !relocated && !extendsRange &&
      (prior.visit?.marker || (!closerTest && !newRangeEdge && beyond(prior) < Math.max(move * 0.75, bandWidth(prior))))) return undefined
    if (counterpart && !relocated && beyond(counterpart) <= 0) return undefined
    return { dropCounterpart: Boolean(relocated && counterpart && beyond(counterpart) <= 0) }
  }

  function select(band: TrackedBand, candidate: Turn) {
    const selected = selection(band, candidate)
    if (!selected) return
    const { role, point: extreme } = candidate
    if (selected.dropCounterpart) delete primary[opposite(role)]
    primary[role] = band
    band.structureMove = candidate.move
    if (candidate.typicalRange > 0) band.separation = candidate.move * 1.25
    const previous = band.markers.findLast(marker => marker.role === role && marker.kind === 'rejection' && marker.touchAt < extreme.at)
    recordStructure(previous && previous.time === extreme.at ? previous.touchAt : extreme.at)
  }

  function counts(band: Band, paired: boolean): Counts {
    const result: Counts = { support: [], resistance: [] }
    const counterpart = !paired ? undefined : primary[band.role] === band ? primary[opposite(band.role)] :
      roleBands(opposite(band.role)).filter(other => band.role === 'support'
      ? other.lower > band.upper : other.upper < band.lower)
      .sort((a, b) => band.role === 'support' ? a.lower - b.lower : b.upper - a.upper)[0]
    for (const zone of counterpart ? [band, counterpart] : [band]) {
      for (const marker of zone.markers) if (marker.kind === 'rejection') result[marker.role].push(marker.id)
    }
    for (const role of ['support', 'resistance'] as const) result[role].sort((a, b) => a - b)
    return result
  }

  function mark(band: TrackedBand, visit: Visit, point: PriceObservation, kind: ReactionBandMarkerKind) {
    if (!visit.marker) {
      visit.marker = { id: visit.id, role: band.role, touchAt: visit.at, kind, time: point.at, price: point.price,
        quote: visit.quote, depth: visit.depth, inside: visit.inside, outside: visit.outside, separation: visit.separation }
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

  function newVisit(at: number, exact: boolean, separation = Infinity): Visit {
    return { id: ++visitId, at, depth: 0, inside: 0, outside: 0, outsideRun: 0, outsideCandles: 0, separation, quote: exact }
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
    const rearm = Math.max(leave + 2 * tick, width * 0.7)
    const away = (near - close) * sign
    const depth = (close - far) * sign
    const extreme = sign === 1 ? (point.high ?? close) : (point.low ?? close)

    if (!band.visit && band.armed && (extreme - near) * sign >= -epsilon) {
      band.visit = newVisit(point.touchAt ?? point.at, quote(point), band.awaySince)
      band.armed = false
      band.lastAt = point.at
      band.active = true
    }
    const visit = band.visit
    if (!visit) {
      if (away + epsilon >= rearm) band.armed = true
      band.awaySince = Math.max(band.awaySince ?? 0, away)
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
    // Whole consecutive candles clear of the buffer are historical evidence of
    // trading outside. They do not establish the time of any individual quote.
    const nearest = sign === 1 ? point.low : point.high
    if (point.touchAt !== undefined && nearest !== undefined && (nearest - far) * sign + epsilon >= hold) {
      visit.outsideCandles = previous?.at === point.touchAt ? visit.outsideCandles + 1 : 1
    } else visit.outsideCandles = 0

    if (away + epsilon >= leave) {
      const developed = visit.marker?.acceptedAt !== undefined || visit.outside >= Math.min(5, settings.acceptanceSeconds / 2)
      const kind = visit.marker && developed ? 'failedAuction' : visit.depth + epsilon >= sweep ? 'sweep' : 'rejection'
      mark(band, visit, point, kind)
      if (kind === 'rejection' || kind === 'sweep') band.confirmedAt ??= point.at
      band.active = true
      band.visit = undefined
      band.armed = away + epsilon >= rearm
      band.awaySince = away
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
    const approachesFromOutside = visit.quote || band.structureMove === undefined ||
      (visit.outsideCandles >= 2 && depth + epsilon >= band.structureMove)
    if (visit.retesting && depth + epsilon >= outsideDeparture && approachesFromOutside) {
      const marker = accept(band, visit, point)
      band.role = opposite(band.role)
      marker.flippedTo = band.role
      band.confirmedAt ??= point.at
      band.active = true
      band.visit = undefined
      band.armed = true
      band.awaySince = depth
      return true
    }
    const acceptedFromQuotes = visit.outsideRun >= settings.acceptanceSeconds && visit.depth + epsilon >= breakout + hold
    const acceptedFromCandles = visit.outsideCandles >= 2 &&
      depth + epsilon >= Math.max(breakout + hold, (band.structureMove ?? 0) * 1.5)
    if (visit.marker.acceptedAt === undefined && (acceptedFromQuotes || acceptedFromCandles)) accept(band, visit, point)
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
    for (const role of ['support', 'resistance'] as const) {
      if (primary[role] === other) primary[role] = band
    }
    for (const period of structure) {
      for (const level of period.levels) if (level.band === other) level.band = band
    }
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

  type Turn = NonNullable<ReturnType<typeof turn>>
  function registerTurn(candidate: Turn, point: PriceObservation, structural: boolean) {
    const { role, bounds, point: extreme } = candidate
    const dependencies = structural ? Object.values(primary) : bands
    // A penetration being tracked by a band should resolve before it seeds a new area here.
    if (dependencies.some(band => band.visit?.marker && extreme.price >= band.lower - departure(band) &&
      extreme.price <= band.upper + departure(band) && band.role !== role)) return
    if (dependencies.some(band => {
      const event = band.markers.at(-1)
      return event?.role === role && event.depth > 0 && event.touchAt <= extreme.at && extreme.at <= event.time &&
        (event.kind === 'sweep' || event.kind === 'failedAuction' || event.kind === 'rejection')
    })) return

    const matches = bands.filter(band => band.role === role && samePriceArea(band, bounds, tick) &&
      areaSpan(band, bounds) <= Math.max(band.initialWidth, bandWidth(bounds)) * maxMergedWidth)
    if (matches.length) {
      const selected = primary[role]
      const band = selected && matches.includes(selected) ? selected : matches[0]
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
      if (structural) select(band, candidate)
      return
    }

    const peers = roleBands(role)
    const sign = direction(role)
    const interior = peers.some(band => (extreme.price - (sign === 1 ? band.lower : band.upper)) * sign < 0)
    const outsideOpposite = roleBands(opposite(role)).some(band => band.visit?.marker?.acceptedAt !== undefined &&
      (extreme.price - (sign === 1 ? band.lower : band.upper)) * sign < 0)
    if (interior && !outsideOpposite && (!structural || !selection(undefined, candidate))) return
    const band: TrackedBand = { ...bounds, id: ++bandId, from: extreme.at, lastAt: point.at, role, active: true,
      armed: true, initialWidth: bandWidth(bounds), markers: [] }
    // Preserve the initial reaction as soon as the departure is observed.
    mark(band, newVisit(extreme.at, extreme.exact && quote(point)), point, 'rejection')
    bands.push(band)
    for (const peer of peers) {
      if (primary[role] !== peer && !peer.visit && !peer.confirmedAt) peer.active = false
    }
    if (structural) select(band, candidate)
  }

  function observe(point: PriceObservation) {
    if (!Number.isFinite(point.price) || !Number.isFinite(point.at)) return
    let flips: TrackedBand[] | undefined
    for (const band of bands) if (updateBand(band, point)) (flips ??= []).push(band)
    if (flips) for (const band of flips) if (bands.includes(band)) {
      const priorRole = opposite(band.role)
      if (primary[priorRole] === band) {
        delete primary[priorRole]
        const peer = primary[band.role]
        const exterior = peer && (band.role === 'support' ? band.lower < peer.lower : band.upper > peer.upper)
        if (!peer || exterior) primary[band.role] = band
      }
      mergeNeighbors(band, bands.filter(other => other.role === band.role))
      recordStructure(point.at)
    }
    const major = structuralTurn(point), minor = turn(point)
    if (major) registerTurn(major, point, true)
    if (minor && (!major || minor.point.at !== major.point.at || minor.role !== major.role)) registerTurn(minor, point, false)
    previous = point
  }

  function status(band: Band) {
    const visit = bands.find(item => item === band)?.visit
    if (visit?.retesting) return 'Retest from the other side'
    if (visit?.marker?.acceptedAt !== undefined) return 'Price accepted beyond band'
    if (visit?.marker) return 'Break attempt · acceptance pending'
    return visit ? 'Testing band' : undefined
  }
  return { observe, bands, counts, status, structure }
}

export function candleObservation(bar: OhlcBar, step: number): PriceObservation {
  return { at: bar.time + step, touchAt: bar.time, high: bar.high, low: bar.low, price: bar.close }
}
