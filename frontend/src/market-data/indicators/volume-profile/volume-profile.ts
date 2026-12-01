import type { OhlcBar } from '../../contracts/OhlcBar'

export type ProfileWindow = { from: number; to: number }
export type ProfileMode = 'visible' | 'fixed' | 'cutoff'
export type ProfileSide = 'left' | 'right'
export type TickLevel = [price: number, count: number, up?: number, down?: number]
type TickCounts = [count: number, up: number, down: number]
export type ProfileRow = { low: number; high: number; count: number; up: number; down: number; node?: 'POC' | 'HVN' | 'LVN' }
export type TickProfile = { rows: ProfileRow[]; poc: ProfileRow; count: number; digits: number }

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

export function buildTickProfile(levels: ReadonlyMap<number, TickCounts>, digits: number): TickProfile | null {
  if (!levels.size) return null
  let min = Infinity, max = -Infinity, count = 0
  for (const [level, [ticks]] of levels) {
    min = Math.min(min, level)
    max = Math.max(max, level)
    count += ticks
  }
  const step = Math.max(1, Math.ceil((max - min + 1) / 48))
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
  const peak = Math.max(...counts)
  const pocIndex = counts.indexOf(peak)
  const unit = 10 ** digits
  const rows = counts.map((ticks, i): ProfileRow => {
    const row = { low: (start + i * step - 0.5) / unit, high: (start + (i + 1) * step - 0.5) / unit,
      count: ticks, up: ups[i], down: downs[i] }
    if (i === pocIndex) return { ...row, node: 'POC' }
    if (i === 0 || i === counts.length - 1) return row
    if (ticks >= peak * 0.35 && ticks > Math.max(counts[i - 1], counts[i + 1])) return { ...row, node: 'HVN' }
    if (ticks <= Math.min(counts[i - 1], counts[i + 1]) * 0.4 && ticks < Math.min(counts[i - 1], counts[i + 1])) return { ...row, node: 'LVN' }
    return row
  })
  return { rows, poc: rows[pocIndex], count, digits }
}
