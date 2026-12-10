import type { OhlcBar } from '../../contracts/OhlcBar'
import type { ReactionBandInputs, ReactionBandMarkerKind } from './reaction-band-preferences'
import { bandWidth, createTurnTracker, samePriceArea, type Bounds } from './reaction-band-range'

export type BandRole = 'support' | 'resistance'
export type PriceObservation = { at: number; price: number; open?: number; high?: number; low?: number; touchAt?: number }
type Counts = Record<BandRole, number[]>
export type Marker = {
  id: number; role: BandRole; kind: ReactionBandMarkerKind; touchAt: number; time: number; price: number
  touchPrice: number; retouchAt?: number; retouchPrice?: number
  quote: boolean; depth: number; inside: number; outside: number; separation: number
  breakAt?: number; acceptedAt?: number; flippedTo?: BandRole; counts?: Counts
}
type Visit = {
  id: number; at: number; depth: number; inside: number; outside: number; outsideRun: number
  outsideCandles: number; outsideDepth: number; separation: number; touchPrice: number; marker?: Marker; retestArmed?: boolean
  retest?: { at: number; price: number }; quote: boolean
}
export type Band = Bounds & {
  id: number; role: BandRole; from: number; lastAt: number; confirmedAt?: number; active: boolean
  markers: Marker[]
}
export type BandSelection = { band: Band; role: BandRole; separation?: number }
export type StructurePeriod = { from: number; episode: number; levels: BandSelection[] }
type TrackedBand = Band & { anchor: number; initialWidth: number; structureMove: number; awaySince?: number; armed: boolean; visit?: Visit }
const opposite = (role: BandRole): BandRole => role === 'support' ? 'resistance' : 'support'
const direction = (role: BandRole) => role === 'support' ? -1 : 1
const areaSpan = (a: Bounds, b: Bounds) => Math.max(a.upper, b.upper) - Math.min(a.lower, b.lower)

export function createReactionBands(settings: ReactionBandInputs, tick: number) {
  const bands: TrackedBand[] = []
  const minimumWidth = tick * settings.minimumTicks
  const turn = createTurnTracker(minimumWidth, tick)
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
      return band ? [{ band, role, separation: band.structureMove }] : []
    })
    const prior = structure.at(-1)
    if (!prior && !levels.length) return
    if (prior && levels.length === prior.levels.length &&
      levels.every((level, index) => level.band === prior.levels[index].band && level.role === prior.levels[index].role)) return
    const replaced = prior?.levels.some(level => !levels.some(next => next.band === level.band))
    structure.push({ from: Math.max(at, prior?.from ?? at), episode: (prior?.episode ?? 1) + Number(!!replaced), levels })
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
      visit.marker = { id: visit.id, role: band.role, touchAt: visit.at, touchPrice: visit.touchPrice, kind, time: point.at, price: point.price,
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

  function newVisit(at: number, exact: boolean, separation: number | undefined, touchPrice: number): Visit {
    return { id: ++visitId, at, depth: 0, inside: 0, outside: 0, outsideRun: 0, outsideCandles: 0, outsideDepth: 0,
      separation: separation ?? Infinity, touchPrice, quote: exact }
  }

  function updateBand(band: TrackedBand, point: PriceObservation) {
    const sign = direction(band.role)
    const near = sign === 1 ? band.lower : band.upper
    const far = sign === 1 ? band.upper : band.lower
    const close = point.price
    const width = Math.min(bandWidth(band), band.structureMove * 0.6)
    const leave = departure(band)
    const sweep = Math.max(2 * tick, width * settings.sweepPercent / 100)
    const breakout = Math.max(sweep, width * settings.breakoutPercent / 100)
    const hold = Math.max(2 * tick, width * settings.holdPercent / 100)
    const rearm = Math.max(leave + 2 * tick, width * 0.7)
    const away = (near - close) * sign
    const depth = (close - far) * sign
    const extreme = sign === 1 ? (point.high ?? close) : (point.low ?? close)

    if (!band.visit && band.armed && (extreme - near) * sign >= -epsilon) {
      band.visit = newVisit(point.touchAt ?? point.at, quote(point), band.awaySince, extreme)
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
    const nearest = sign === 1 ? point.low ?? close : point.high ?? close
    if (point.touchAt !== undefined && (nearest - far) * sign + epsilon >= tick) {
      const consecutive = previous?.at === point.touchAt
      visit.outsideCandles = consecutive ? visit.outsideCandles + 1 : 1
      visit.outsideDepth = Math.max(consecutive ? visit.outsideDepth : 0, (extreme - far) * sign)
    } else {
      visit.outsideCandles = 0
      visit.outsideDepth = 0
    }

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

    const outsideDeparture = Math.max(leave, hold, band.structureMove * 0.25)
    const wasArmed = visit.retestArmed
    if (depth + epsilon >= outsideDeparture && (visit.quote || visit.marker.acceptedAt !== undefined ||
      depth + epsilon >= Math.min(scale, band.structureMove) * 0.65)) visit.retestArmed = true
    const previousOutside = priorDepth > 0
    if (wasArmed && previousOutside && (nearest - far) * sign <= epsilon && !visit.retest) {
      visit.retest = { at: point.touchAt ?? point.at, price: nearest }
      band.active = true
      band.lastAt = point.at
    }
    // A retest from the established outside side can confirm on the same candle.
    if (visit.retest && depth + epsilon >= outsideDeparture) {
      const marker = accept(band, visit, point)
      band.role = opposite(band.role)
      marker.flippedTo = band.role
      marker.retouchAt = visit.retest.at
      marker.retouchPrice = visit.retest.price
      band.confirmedAt ??= point.at
      band.active = true
      band.visit = undefined
      band.armed = true
      band.awaySince = depth
      return true
    }
    const acceptedFromQuotes = visit.outsideRun >= settings.acceptanceSeconds && visit.depth + epsilon >= breakout + hold
    const acceptedFromCandles = visit.outsideCandles >= 2 &&
      depth + epsilon >= Math.max(breakout + hold, Math.min(scale, band.structureMove) * 0.65) &&
      visit.outsideDepth + epsilon >= Math.min(scale, band.structureMove)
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
    band.markers.sort((a, b) => a.touchAt - b.touchAt || a.id - b.id)
    bands.splice(bands.indexOf(other), 1)
    for (const role of ['support', 'resistance'] as const) {
      if (primary[role] === other) primary[role] = band
      const turn = latestTurn[role]
      if (turn?.band === other) turn.band = band
    }
    for (const period of structure) {
      for (const level of period.levels) if (level.band === other) level.band = band
    }
  }

  function mergedArea(band: TrackedBand, other: TrackedBand) {
    if (other.role !== band.role || (band.visit && other.visit) || !samePriceArea(band, other, tick)) return
    const width = Math.min(band.initialWidth, other.initialWidth)
    const gap = Math.abs(band.anchor - other.anchor)
    if (gap > Math.max(2 * tick, width * 0.6) + epsilon) return
    if (Math.max(band.initialWidth, other.initialWidth) > width * 1.5 && gap > 2 * tick + epsilon) return
    const lower = Math.min(band.lower, other.lower), upper = Math.max(band.upper, other.upper)
    const cap = Math.floor((width + Math.max(2 * tick, width * 0.35) + epsilon) / tick) * tick
    if (upper - lower <= cap + epsilon) return { lower, upper }
    // Two nearly identical anchors can accumulate different skirts. Keep the
    // shared reaction prices and trim the side farthest from their centers.
    return band.anchor + other.anchor > lower + upper ? { lower: upper - cap, upper } : { lower, upper: lower + cap }
  }

  function mergeNeighbors(band: TrackedBand, neighbors: TrackedBand[]) {
    for (const other of neighbors) {
      if (other.id <= band.id) continue
      const area = mergedArea(band, other)
      if (!area) continue
      band.lower = area.lower
      band.upper = area.upper
      merge(band, other)
    }
  }

  function reconcileArea(band: TrackedBand) {
    const older = bands.find(other => other.id < band.id && mergedArea(other, band))
    mergeNeighbors(older ?? band, older ? [band] : bands.slice())
  }

  type Turn = NonNullable<ReturnType<typeof turn>>
  const latestTurn: Partial<Record<BandRole, { at: number; band: TrackedBand }>> = {}
  let scale = minimumWidth * 2
  let selectionAt = -Infinity

  function registerTurn(candidate: Turn, point: PriceObservation) {
    const { role, bounds, point: extreme, move } = candidate
    scale = move
    // Excursions already recorded as sweeps or failed auctions belong to their original zone.
    if (bands.some(band => {
      const event = band.markers.at(-1)
      return event?.role === role && event.depth > 0 && event.touchAt <= extreme.at && extreme.at <= event.time &&
        (event.kind === 'failedAuction' || (event.kind === 'sweep' &&
          Math.abs(extreme.price - band.anchor) <= band.initialWidth * 2))
    })) return
    const matching = bands.filter(band => {
      const distance = Math.max(band.lower - extreme.price, extreme.price - band.upper, 0)
      const edgeDistance = Math.abs(extreme.price - band.anchor)
      const core = Math.min(band.initialWidth, bandWidth(bounds))
      const onApproachSide = role === 'resistance' ? extreme.price < band.lower - epsilon : extreme.price > band.upper + epsilon
      const latest = band.markers.at(-1)
      const observedRetest = distance <= epsilon && latest?.kind === 'rejection' && latest.touchAt === extreme.at &&
        bandWidth(band) <= bandWidth(bounds) * 1.35 + epsilon
      // A wick inside an existing band can confirm it. Beyond the edge, the
      // turn itself must be close; overlap of the two padded boxes is insufficient.
      return distance <= Math.max(2 * tick, band.initialWidth * 0.2) + epsilon &&
        (observedRetest || (onApproachSide && band.initialWidth <= bandWidth(bounds) * 1.5 + epsilon) || role !== band.role ||
          edgeDistance <= Math.max(2 * tick, core * 0.5) + epsilon) &&
        areaSpan(band, { lower: extreme.price, upper: extreme.price }) <=
          band.initialWidth + Math.max(2 * tick, band.initialWidth * 0.35) + epsilon
    }).sort((a, b) => Math.abs(extreme.price - a.anchor) - Math.abs(extreme.price - b.anchor) || a.id - b.id)
    const band = matching[0]
    if (band) {
      latestTurn[role] = { at: extreme.at, band }
      if (!band.visit && band.role === role && band.armed && extreme.at > band.lastAt) {
        // This turn is the independent approach when its extreme stops just short of the previous edge.
        mark(band, newVisit(extreme.at, extreme.exact && quote(point), band.awaySince, extreme.price), point, 'rejection')
        band.confirmedAt ??= point.at
        band.awaySince = Math.abs(point.price - extreme.price)
        band.active = true
      }
      if (band.role === role && !band.visit) {
        band.lower = Math.min(band.lower, extreme.price)
        band.upper = Math.max(band.upper, extreme.price)
      }
      mergeNeighbors(band, matching)
      return
    }

    const created: TrackedBand = { ...bounds, id: ++bandId, from: extreme.at, lastAt: point.at, role, active: true,
      armed: true, anchor: extreme.price, initialWidth: bandWidth(bounds), structureMove: move, markers: [],
      awaySince: Math.abs(point.price - extreme.price) }
    mark(created, newVisit(extreme.at, extreme.exact && quote(point), Infinity, extreme.price), point, 'rejection')
    bands.push(created)
    latestTurn[role] = { at: extreme.at, band: created }
  }

  function chooseLevels(point: PriceObservation) {
    const best: Partial<Record<BandRole, { band: TrackedBand; score: number }>> = {}
    for (const band of bands) {
      const distance = Math.max(band.lower - point.price, point.price - band.upper, 0)
      const incumbent = primary[band.role] === band
      const current = primary[band.role]
      const turningPoint = latestTurn[band.role]
      const recentTurn = turningPoint?.band === band && point.at - turningPoint.at < 86_400
      const overlapsCurrent = current !== undefined && !incumbent && samePriceArea(current, band, tick)
      const tighterTurn = recentTurn && overlapsCurrent && bandWidth(current) - bandWidth(band) >= tick - epsilon
      const widerNeighbor = overlapsCurrent && bandWidth(band) - bandWidth(current) >= tick - epsilon
      if (widerNeighbor && (turningPoint?.band === current || current.confirmedAt !== undefined)) continue
      const nearby = distance <= scale * (incumbent ? 8 : 6)
      const far = band.role === 'resistance' ? band.upper : band.lower
      const rightSide = (point.price - far) * direction(band.role) <= epsilon
      const testing = band.visit !== undefined && (incumbent || band.active)
      if (!nearby || (!rightSide && !testing)) {
        if (band.active && !nearby) band.active = false
        continue
      }
      if (!incumbent && current && band.confirmedAt === undefined && !testing && !tighterTurn &&
        (current.anchor - band.anchor) * direction(band.role) > 0 &&
        Math.abs(current.anchor - point.price) <= scale * 6) continue
      let evidence = 0, remaining = 6
      for (let i = band.markers.length - 1; i >= 0 && remaining > 0; i--) {
        const visit = band.markers[i]
        if (visit.kind !== 'rejection' && visit.flippedTo === undefined) continue
        if (visit.separation < band.structureMove && band.markers[i - 1]?.role === visit.role && visit.kind === 'rejection') continue
        const ageDays = Math.max(0, point.at - visit.time) / 86_400
        const travel = Math.abs(visit.price - visit.touchPrice) / Math.max(scale, tick)
        evidence += (1 + Math.min(travel, 2) * 0.45) / (1 + ageDays / 7)
        remaining--
      }
      const approached = band.confirmedAt !== undefined && distance <= bandWidth(band) * 0.5
      const latest = band.markers.at(-1)
      const retested = latest?.flippedTo === band.role && latest.time === point.at
      const testedLocally = incumbent && band.confirmedAt !== undefined && latest?.kind === 'rejection' &&
        point.at - latest.time <= 2 * 86_400 && distance <= 3 * scale
      const score = evidence - distance / (3 * scale) + (testing || approached ? 0.65 : 0) +
        (testedLocally ? 2 : incumbent ? 0.3 : 0) + (recentTurn ? 1.5 : 0) + (retested ? 2 : 0) - (widerNeighbor ? 1.5 : 0)
      const prior = best[band.role]
      // A fresh, tighter footprint owns the local turn even when a broad
      // overlapping historical zone has accumulated more old reactions.
      if (!prior || tighterTurn || score > prior.score) {
        best[band.role] = { band, score: tighterTurn ? Infinity : score }
      }
    }
    const support = best.support, resistance = best.resistance
    if (support && resistance && support.band.upper >= resistance.band.lower) {
      delete best[support.score < resistance.score ? 'support' : 'resistance']
    }
    let from = point.at
    for (const role of ['support', 'resistance'] as const) {
      const next = best[role]?.band
      if (next === primary[role]) continue
      if (next) {
        primary[role] = next
        next.active = true
        const latest = next.markers.at(-1)
        if (latest?.time === point.at) from = Math.min(from, latest.retouchAt ?? latest.touchAt)
      } else delete primary[role]
    }
    recordStructure(from)
  }

  function observe(point: PriceObservation) {
    if (!Number.isFinite(point.price) || !Number.isFinite(point.at)) return
    let changed = false
    let settled: TrackedBand[] | undefined
    for (const band of bands) {
      const distance = Math.max(band.lower - (point.high ?? point.price), (point.low ?? point.price) - band.upper, 0)
      if (!band.active && !band.visit && distance > scale * 6) continue
      if (previous && primary[band.role] !== band && band.confirmedAt !== undefined) {
        const buffer = bandWidth(band) * 0.5
        const previousDistance = Math.max(band.lower - previous.price, previous.price - band.upper, 0)
        changed ||= distance <= buffer && previousDistance > buffer
      }
      const lastAt = band.lastAt
      if (updateBand(band, point)) {
        const oldRole = opposite(band.role)
        if (primary[oldRole] === band) {
          delete primary[oldRole]
        }
        (settled ??= []).push(band)
        changed = true
      } else if (band.lastAt !== lastAt && !band.visit) (settled ??= []).push(band)
      changed ||= band.lastAt !== lastAt
    }
    if (settled) for (const band of settled) if (bands.includes(band)) reconcileArea(band)
    const candidate = turn(point)
    if (candidate) registerTurn(candidate, point)
    if (candidate || changed || point.at - selectionAt >= 60) {
      chooseLevels(point)
      selectionAt = point.at
    }
    previous = point
  }

  function status(band: Band) {
    const visit = bands.find(item => item === band)?.visit
    if (visit?.retest) return 'Retest from the other side'
    if (visit?.marker?.acceptedAt !== undefined) return 'Price accepted beyond band'
    if (visit?.marker) return 'Break attempt · acceptance pending'
    return visit ? 'Testing band' : undefined
  }
  return { observe, bands, counts, status, structure }
}

export function candleObservation(bar: OhlcBar, step: number): PriceObservation {
  return { at: bar.time + step, touchAt: bar.time, open: bar.open, high: bar.high, low: bar.low, price: bar.close }
}
