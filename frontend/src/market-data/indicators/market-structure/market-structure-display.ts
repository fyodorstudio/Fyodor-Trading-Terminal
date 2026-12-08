import { swingKey, type calculateMarketStructure } from './market-structure-calculation'
import type { MarketStructurePreferences } from './market-structure-preferences'

type Structure = ReturnType<typeof calculateMarketStructure>
type Level = Structure['broken'][number]
type Bounds = Pick<NonNullable<Level['zone']>, 'lower' | 'upper'>
type Segment = {
  level: Level
  origin: Level
  start: number
  end: number
  dashed: boolean
  faint: boolean
  outer: boolean
  band?: Bounds
  merged?: true
}

export function marketStructureSegments(result: Structure, preferences: MarketStructurePreferences, lastTime: number) {
  const segments: Segment[] = []
  const { showDashedLines, showSolidLines, levelHistory, showUnbroken, groupNearbyZones } = preferences
  function add(level: Level, dashed: boolean, faint = false, outer = false) {
    const key = swingKey(level)
    const merge = result.zoneMerges.get(key)
    if (merge) {
      if (swingKey(merge.level) !== key) return
      segments.push({ level, origin: level, start: merge.from, end: level.end ?? lastTime,
        dashed, faint, outer, band: level.zone, merged: true })
      return
    }
    segments.push({ level, origin: level, start: level.zone?.from ?? level.start, end: level.end ?? lastTime,
      dashed, faint, outer, band: level.zone })
  }

  if (showDashedLines) {
    if (levelHistory !== 'active') result.replacedTestedLevels.forEach(level => add(level, true))
    if (levelHistory === 'all') result.replacedUntouchedLevels.forEach(level => add(level, true, true))
    for (const level of [result.high, result.low, ...result.outerLevels, ...result.reactivatedLevels]) {
      if (!level || !(showUnbroken || result.pending.includes(level) || result.activeTestedLevels.includes(level))) continue
      const outer = result.outerLevels.includes(level)
      for (const segment of result.activeZoneSegments) {
        if (swingKey(segment) === swingKey(level)) add(segment, true, false, outer)
      }
      add(level, true, false, outer)
    }
  }
  if (showSolidLines && levelHistory !== 'active') result.broken.forEach(level => add(level, false))
  if (!groupNearbyZones || !segments.some(segment => segment.band)) return segments

  function knownAt(segment: Segment) {
    const activeFrom = result.levelTiming.get(swingKey(segment.level))?.activeFrom ?? segment.start
    return Math.max(activeFrom, segment.start)
  }

  type Group = { anchor: Segment; segment: Segment; actualEnd: number }
  const groups = new Map<Level['side'], Group>()
  const drawn: Segment[] = []
  for (const segment of segments.sort((a, b) => knownAt(a) - knownAt(b) || a.start - b.start)) {
    const { level, band } = segment
    if (!band || segment.merged || level.reactivatedAt !== undefined) {
      drawn.push(segment)
      continue
    }
    const group = groups.get(level.side)
    const anchorBand = group?.anchor.band
    const bounds = group?.segment.band
    if (group && anchorBand && bounds && segment.start <= group.actualEnd) {
      const anchorLevel = group.anchor.level
      const tolerance = result.levelTiming.get(swingKey(anchorLevel))?.tolerance ?? 0
      const bandGap = Math.max(band.lower - anchorBand.upper, anchorBand.lower - band.upper)
      const rounding = Number.EPSILON * Math.max(Math.abs(level.price), Math.abs(anchorLevel.price)) * 2
      const sameSwing = swingKey(level) === swingKey(group.segment.level)
      const nearby = bandGap <= rounding || Math.abs(level.price - anchorLevel.price) <= tolerance + rounding
      if (sameSwing || nearby) {
        // Combine the artwork only. Signals still carry the original bounds and timestamps.
        group.actualEnd = Math.max(group.actualEnd, level.end ?? lastTime)
        Object.assign(group.segment, {
          level,
          start: Math.min(group.segment.start, segment.start),
          end: Math.max(group.segment.end, segment.end),
          band: { lower: Math.min(bounds.lower, band.lower), upper: Math.max(bounds.upper, band.upper) },
          dashed: segment.dashed,
          faint: group.segment.faint && segment.faint,
          outer: group.segment.outer && segment.outer,
        })
        continue
      }
    }
    const rectangle = { ...segment }
    groups.set(level.side, { anchor: segment, segment: rectangle, actualEnd: level.end ?? lastTime })
    drawn.push(rectangle)
  }
  return drawn
}
