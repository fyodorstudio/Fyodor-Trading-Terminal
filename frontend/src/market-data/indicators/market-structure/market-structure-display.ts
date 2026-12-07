import { swingKey, type calculateMarketStructure } from './market-structure-calculation'
import type { MarketStructurePreferences } from './market-structure-preferences'

type Structure = ReturnType<typeof calculateMarketStructure>
type Level = Structure['broken'][number]
type Bounds = Pick<NonNullable<Level['zone']>, 'lower' | 'upper'>
type Segment = {
  level: Level
  start: number
  end: number
  dashed: boolean
  faint: boolean
  outer: boolean
  band?: Bounds
}

export function marketStructureSegments(result: Structure, preferences: MarketStructurePreferences, lastTime: number) {
  const segments: Segment[] = []
  const { extendLines, showDashedLines, showSolidLines, levelHistory, showUnbroken, groupNearbyZones } = preferences
  function add(level: Level, dashed: boolean, faint = false, outer = false) {
    const end = extendLines && !level.beforeResize ? lastTime : level.end ?? lastTime
    segments.push({ level, start: level.zone?.from ?? level.start, end, dashed, faint, outer, band: level.zone })
  }

  if (showDashedLines) {
    if (levelHistory !== 'active') result.replacedTestedLevels.forEach(level => add(level, true))
    if (levelHistory === 'all') result.replacedUntouchedLevels.forEach(level => add(level, true, true))
    for (const level of [result.high, result.low, ...result.outerLevels]) {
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

  type Group = {
    key: string; min: number; max: number; tolerance: number; band: Bounds; tail: Segment; grouped: boolean
  }
  const groups: Partial<Record<Level['side'], Group>> = {}
  const drawn: Segment[] = []
  for (const segment of [...segments].sort((a, b) => knownAt(a) - knownAt(b) || a.start - b.start)) {
    const { level, band } = segment
    if (!band || segment.outer) {
      drawn.push(segment)
      continue
    }
    const key = swingKey(level)
    const previous = groups[level.side]
    const join = knownAt(segment)
    if (previous && (key !== previous.key || previous.grouped)) {
      const min = Math.min(previous.min, level.price), max = Math.max(previous.max, level.price)
      const rounding = Number.EPSILON * Math.max(Math.abs(min), Math.abs(max)) * 2
      if (previous.tolerance > 0 && max - min <= previous.tolerance + rounding && join <= segment.end) {
        // The earlier segment and its markers retain the geometry they had before the join.
        previous.tail.end = Math.min(previous.tail.end, join)
        if (segment.start < join) drawn.push({ ...segment, end: join })
        const combined = { lower: Math.min(previous.band.lower, band.lower), upper: Math.max(previous.band.upper, band.upper) }
        const tail = { ...segment, start: join, band: combined }
        drawn.push(tail)
        groups[level.side] = { ...previous, key, min, max, band: combined, tail, grouped: true }
        continue
      }
    }
    const same = previous?.key === key ? previous : undefined
    drawn.push(segment)
    groups[level.side] = { key,
      min: Math.min(level.price, same?.min ?? level.price), max: Math.max(level.price, same?.max ?? level.price),
      tolerance: result.levelTiming.get(key)?.tolerance ?? 0, band, tail: segment, grouped: false,
    }
  }
  return drawn
}
