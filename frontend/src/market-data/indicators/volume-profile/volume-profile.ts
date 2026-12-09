import type { OhlcBar } from '../../contracts/OhlcBar'

export type ProfileWindow = { from: number; to: number }
export type ProfileMode = 'visible' | 'fixed' | 'cutoff'
export type ProfileSide = 'left' | 'right'
export const profileRowResolutions = [48, 96, 192] as const
export type ProfileRowResolution = typeof profileRowResolutions[number]
export type TickLevel = [price: number, count: number, up?: number, down?: number]
type TickCounts = [count: number, up: number, down: number]
export type ProfileRow = { low: number; high: number; count: number; up: number; down: number; node?: 'POC' | 'HVN' | 'LVN' }
export type TickProfile = { rows: ProfileRow[]; poc: ProfileRow; peakCount: number; count: number; digits: number }
export type ProfileValueArea = { VAH: number; VAL: number }
export type ProfilePercentRange = readonly [minimum: number, maximum: number, disabled?: true]
export type ProfileSensitivity = {
  pocRows: 1 | 3 | 5; hvnRanges: readonly ProfilePercentRange[]; lvnRanges: readonly ProfilePercentRange[]
}
export const defaultProfileSensitivity: ProfileSensitivity = { pocRows: 1, hvnRanges: [[35, 100]], lvnRanges: [[0, 40]] }

export function isProfilePercent(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100
}

export function profileCandleWindow(bars: readonly OhlcBar[], from: number, to: number, step: number): ProfileWindow | null {
  const first = bars[Math.max(0, Math.ceil(Math.min(from, to)))]
  const last = bars[Math.min(bars.length - 1, Math.floor(Math.max(from, to)))]
  return first && last && first.time <= last.time ? { from: first.time, to: last.time + step } : null
}

export function movingProfileWindow(bars: readonly OhlcBar[], step: number, lookbackMinutes: number,
  right = bars.length - 0.5): (ProfileWindow & { left: number; right: number }) | null {
  if (!bars.length) return null
  const seconds = lookbackMinutes * 60
  const candleCount = Math.ceil(seconds / step)
  const earliestAnchor = Math.min(candleCount, bars.length) - 1
  const lastIndex = Math.max(earliestAnchor, Math.min(bars.length - 1, Math.floor(right)))
  const firstIndex = lastIndex - candleCount + 1

  // Move the whole window at the bounds of the loaded candles. This keeps
  // the candle count intact and preserves the minute boundary across gaps.
  const open = bars[firstIndex]?.time ?? bars[0].time + firstIndex * step
  const edge = lastIndex + 0.5
  return { from: Math.max(0, open + candleCount * step - seconds), to: bars[lastIndex].time + step,
    left: edge - seconds / step, right: edge }
}

export function profileFromCutoff(bars: readonly OhlcBar[], cutoff: number, step: number, side: ProfileSide): ProfileWindow | null {
  const first = bars[0], last = bars.at(-1)
  if (!first || !last) return null
  const end = last.time + step
  const from = side === 'left' ? first.time : cutoff
  const to = side === 'left' ? Math.min(cutoff, end) : end
  return from < to ? { from, to } : null
}

export function mergeTickLevels(levels: Map<number, TickCounts>, entries: readonly TickLevel[], sign = 1) {
  for (const [price, count, up = 0, down = 0] of entries) {
    const [previousCount, previousUp, previousDown] = levels.get(price) ?? [0, 0, 0]
    const total = previousCount + count * sign
    const higher = previousUp + up * sign
    const lower = previousDown + down * sign
    if (total < 0 || higher < 0 || lower < 0 || higher + lower > total) throw new Error('Tick history changed')
    if (total === 0) levels.delete(price)
    else levels.set(price, [total, higher, lower])
  }
  return levels
}

function classifyProfileNodes(rows: readonly ProfileRow[], peakCount: number, sensitivity: ProfileSensitivity) {
  const counts = rows.map(row => row.count)
  let pocIndex = counts.indexOf(peakCount)
  if (sensitivity.pocRows > 1) {
    const radius = (sensitivity.pocRows - 1) / 2
    let bestScore = -1
    for (let i = 0; i < counts.length; i++) {
      // Keep the marker on a traded peak, even when two peaks share a window.
      if (!counts[i] || counts[i] < Math.max(counts[i - 1] ?? 0, counts[i + 1] ?? 0)) continue
      let score = 0
      for (let offset = -radius; offset <= radius; offset++) score += counts[i + offset] ?? 0
      if (score > bestScore || (score === bestScore && counts[i] > counts[pocIndex])) {
        bestScore = score
        pocIndex = i
      }
    }
  }
  const marked = rows.map((row, i): ProfileRow => {
    let node: ProfileRow['node']
    if (i === pocIndex) node = 'POC'
    else if (i > 0 && i < counts.length - 1) {
      const lowerNeighbor = Math.min(counts[i - 1], counts[i + 1])
      if (row.count > Math.max(counts[i - 1], counts[i + 1])) {
        const percent = row.count * 100 / peakCount
        if (sensitivity.hvnRanges.some(([minimum, maximum, disabled]) => !disabled && minimum <= percent && percent <= maximum)) node = 'HVN'
      } else if (row.count < lowerNeighbor) {
        const percent = row.count * 100 / lowerNeighbor
        if (sensitivity.lvnRanges.some(([minimum, maximum, disabled]) => !disabled && minimum <= percent && percent <= maximum)) node = 'LVN'
      }
    }
    return row.node === node ? row : { ...row, node }
  })
  return { rows: marked, poc: marked[pocIndex] }
}

export function applyProfileSensitivity(profile: TickProfile, sensitivity: ProfileSensitivity): TickProfile {
  const marked = classifyProfileNodes(profile.rows, profile.peakCount, sensitivity)
  return marked.rows.every((row, index) => row === profile.rows[index]) ? profile : { ...profile, ...marked }
}

export function calculateProfileValueArea({ rows, poc, count }: TickProfile, percent: number): ProfileValueArea {
  const center = rows.indexOf(poc)
  let low = center, high = center, included = poc.count
  const target = Math.ceil(count * percent / 100)
  while (included < target && (low > 0 || high < rows.length - 1)) {
    const below = rows[low - 1]?.count ?? -1
    const above = rows[high + 1]?.count ?? -1
    // For equal counts, take the closer row, favoring the upper row at equal distances.
    if (above > below || (above === below && high - center <= center - low)) {
      high += 1
      included += above
    } else {
      low -= 1
      included += below
    }
  }
  return { VAH: rows[high].high, VAL: rows[low].low }
}

export function buildTickProfile(levels: ReadonlyMap<number, TickCounts>, digits: number,
  rowResolution: ProfileRowResolution = profileRowResolutions[0]): TickProfile | null {
  if (!levels.size) return null
  let min = Infinity, max = -Infinity, count = 0
  for (const [level, [ticks]] of levels) {
    min = Math.min(min, level)
    max = Math.max(max, level)
    count += ticks
  }
  const step = Math.max(1, Math.ceil((max - min + 1) / rowResolution))
  const start = Math.floor(min / step) * step
  const size = Math.floor((max - start) / step) + 1
  const counts = new Array<number>(size).fill(0)
  const ups = new Array<number>(size).fill(0)
  const downs = new Array<number>(size).fill(0)
  for (const [level, [ticks, up, down]] of levels) {
    const bin = Math.floor((level - start) / step)
    counts[bin] += ticks
    ups[bin] += up
    downs[bin] += down
  }
  const peakCount = Math.max(...counts)
  const unit = 10 ** digits
  const rows = counts.map((ticks, i): ProfileRow => ({ low: (start + i * step - 0.5) / unit, high: (start + (i + 1) * step - 0.5) / unit,
    count: ticks, up: ups[i], down: downs[i] }))
  return { ...classifyProfileNodes(rows, peakCount, defaultProfileSensitivity), peakCount, count, digits }
}
