import type { Band, BandRole, MarketHour, Marker } from './reaction-band-calculation'
import type { ReactionBandPreferences } from './reaction-band-preferences'
import { bandWidth } from './reaction-band-range'

export type EstablishedBand = { band: Band; from: number; to: number; visits: Marker[]; events: Marker[] }
export type DisplayBand = { area: EstablishedBand; role: BandRole; from: number; to: number; endsBand: boolean }

export const markerTouch = (marker: Marker) => marker.retouchAt ?? marker.touchAt

export function establishedBands(bands: Band[], tick: number): EstablishedBand[] {
  const established: EstablishedBand[] = []
  for (const band of bands) {
    if (band.confirmedAt === undefined) continue
    const width = bandWidth(band)
    const separation = Math.max(width, band.structureMove * 0.65)
    const tolerance = Math.max(2 * tick, width * 0.3)
    const visits: Marker[] = [], events: Marker[] = []
    for (const event of band.markers) {
      const touch = event.retouchPrice ?? event.touchPrice
      const near = touch >= band.lower - tolerance && touch <= band.upper + tolerance
      const reaction = event.kind === 'rejection' || event.kind === 'sweep' || event.flippedTo !== undefined
      const independent = event.separation >= separation || event.flippedTo !== undefined
      // A candle can traverse several levels. Only a turn near this band's
      // prices, after a separate approach, is evidence for drawing the area.
      if (reaction && near && independent) {
        visits.push(event)
        events.push(event)
      } else if (event.kind === 'breakout' || event.kind === 'breakdown' || event.kind === 'failedAuction' ||
        (independent && event.kind === 'sweep')) {
        events.push(event)
      }
    }
    if (visits.length < 2) continue
    const from = visits[0].touchAt
    const history = events.filter(event => markerTouch(event) >= from)
    const to = history.reduce((end, event) => Math.max(end, event.time), from)
    established.push({ band, from, to, visits, events: history })
  }
  return established
}

export function selectBands(areas: EstablishedBand[], hours: MarketHour[], from: number, to: number,
  history: ReactionBandPreferences['rangeHistory']) {
  if (history === 'all') return areas.filter(area => area.to >= from && area.from <= to)
  const localHours = hours.filter(hour => hour.at >= from && hour.at < to)
  const recent = localHours.slice(-Math.max(72, Math.ceil(localHours.length * 0.4)))
    .map(hour => hour.close).sort((a, b) => a - b)
  const middle = recent[recent.length >> 1]
  const low = recent[Math.floor(recent.length * 0.15)]
  const high = recent[Math.floor(recent.length * 0.85)]
  const candidates = areas.flatMap(area => {
    if (area.to < from || area.from > to) return []
    const local = area.visits.filter(visit => markerTouch(visit) >= from && markerTouch(visit) <= to)
    if (!local.length) return []
    // Reactions at the edges of the recent trading range describe its
    // boundaries better than many minor reactions through the middle.
    const center = (area.band.lower + area.band.upper) / 2
    const role = center < middle ? 'support' : 'resistance'
    const edge = role === 'support' ? low : high
    const hasRange = recent.length >= 12 && edge !== middle
    const matching = hasRange ? local.filter(visit => (visit.flippedTo ?? visit.role) === role) : local
    const comparable = matching.length ? matching : local
    const span = markerTouch(comparable.at(-1)!) - markerTouch(comparable[0])
    const strength = comparable.reduce((total, visit) => total + Math.min(2,
      Math.abs(visit.price - (visit.retouchPrice ?? visit.touchPrice)) / area.band.structureMove), 0)
    // Wick-level turns can sit beyond where most candles close. Distance
    // into the range is stronger evidence against an outer boundary.
    const inward = role === 'support' ? area.band.lower - edge : edge - area.band.upper
    const outward = role === 'support' ? edge - area.band.upper : area.band.lower - edge
    const edgeDistance = Math.max(inward, outward * 0.35, 0)
    const edgeEvidence = hasRange ? Math.max(0, 1 - edgeDistance / Math.abs(edge - middle)) : 0
    const score = (9 * span / Math.max(1, to - from) + edgeEvidence * 5) * (matching.length ? 1 : 0.5) +
      Math.min(comparable.length, 5) * 0.45 + strength / comparable.length + (area.band.markers[0] === comparable[0] ? 0.5 : 0)
    const localStart = Math.max(area.from, local[0].touchAt)
    return [{ area: { ...area, from: localStart }, score }]
  }).sort((a, b) => b.score - a.score || b.area.to - a.area.to)
  const chosen: EstablishedBand[] = []
  const limit = history === 'previous' ? 5 : 2
  for (const { area } of candidates) {
    const band = area.band
    if (chosen.some(({ band: other }) => {
      const gap = Math.max(band.lower, other.lower) - Math.min(band.upper, other.upper)
      return gap < Math.min(band.structureMove, other.structureMove) * 0.65
    })) continue
    chosen.push(area)
    if (chosen.length === limit) break
  }
  return chosen
}

export function roleSegments(area: EstablishedBand): DisplayBand[] {
  const result: DisplayBand[] = []
  let from = area.from, role = area.visits[0].role
  const flips = area.events.filter(event => event.flippedTo).sort((a, b) => a.time - b.time)
  for (const event of flips) {
    if (event.flippedTo === role) continue
    if (event.time > from) {
      result.push({ area, role, from, to: event.time, endsBand: false })
      from = event.time
    }
    role = event.flippedTo!
  }
  result.push({ area, role, from, to: area.to, endsBand: true })
  return result
}
