import type { OhlcBar } from '../contracts/OhlcBar'
import { createAtrCalculator } from '../indicators/atr/atr-calculation'
import { createMaCalculator } from '../indicators/ma/ma-calculation'
import { createMaLine, type MaLine } from '../indicators/ma/ma-preferences'

const crossingWindow = 12
const atrPeriod = 14
const crossingsRequired = 3
const proximityInAtr = 0.25

function priceDistance(price: number, average: number) {
  const difference = price - average
  // A rolling sum can leave a floating-point residue on a flat series.
  return Math.abs(difference) <= Math.abs(average) * 1e-12 ? 0 : difference
}

export function technicalHistoryCount(lines: readonly MaLine[]) {
  // Retain a warmup for exponential averages and a full crossing window
  // after the first MA value, even for long user-configured periods.
  return lines.reduce((count, { length, mode }) => Math.max(count, length + crossingWindow,
    mode === 'exponential' ? Math.min(5000, 4 * length + crossingWindow) : 0), 800)
}

export function technicalColumns(sharedLines: readonly MaLine[]) {
  const lines = [...sharedLines]
  function include(mode: MaLine['mode'], length: number) {
    const index = lines.findIndex(line => line.mode === mode && line.length === length)
    if (index !== -1) return index
    lines.push({ ...createMaLine(lines), mode, length })
    return lines.length - 1
  }
  const pair = { ema: include('exponential', 75), sma: include('simple', 200) }
  return { lines, pair }
}

export type TechnicalCross = { time: number; direction: 'up' | 'down' }
type ComparisonPair = ReturnType<typeof technicalColumns>['pair']

export function calculateTechnicalSnapshot(bars: OhlcBar[], closedCount: number, lines: readonly MaLine[], pair?: ComparisonPair) {
  const last = bars.at(-1)
  if (!last) return { readings: lines.map(() => null), comparison: null }
  const { atr } = createAtrCalculator().sync(bars, atrPeriod, '')
  const lastClosedAtr = atr[closedCount - 1]
  const nearDistance = lastClosedAtr && 'value' in lastClosedAtr ? lastClosedAtr.value * proximityInAtr : 0
  const averages = lines.map(line => createMaCalculator().sync(bars, line, '').points)

  const readings = lines.map((line, index) => {
    const points = averages[index]
    const latest = points.at(-1)
    if (!latest || !('value' in latest)) return null
    const distance = priceDistance(last.close, latest.value)
    const start = closedCount - crossingWindow
    if (nearDistance > 0 && Math.abs(distance) <= nearDistance && start >= line.length - 1) {
      let previousSide = 0
      let crossings = 0
      for (let index = start; index < closedCount; index++) {
        const point = points[index]
        if (!('value' in point)) continue
        const side = Math.sign(priceDistance(bars[index].close, point.value))
        if (side === 0) continue
        if (previousSide && previousSide !== side) crossings++
        previousSide = side
      }
      if (crossings >= crossingsRequired) return { status: 'CONSOLIDATING', distance } as const
    }
    const status = distance > 0 ? 'ABOVE' : distance < 0 ? 'BELOW' : 'AT MA'
    return { status, distance }
  })
  if (!pair) return { readings, comparison: null }
  const { ema: emaIndex, sma: smaIndex } = pair

  function spread(index: number) {
    const ema = averages[emaIndex][index], sma = averages[smaIndex][index]
    return ema && sma && 'value' in ema && 'value' in sma ? priceDistance(ema.value, sma.value) : null
  }
  const gap = spread(bars.length - 1)
  if (gap === null) return { readings, comparison: null }

  let previousSide = 0
  let cross: TechnicalCross | null = null
  for (let index = Math.max(lines[emaIndex].length, lines[smaIndex].length) - 1; index < closedCount; index++) {
    const side = Math.sign(spread(index) ?? 0)
    if (side === 0) continue
    if (previousSide && previousSide !== side) cross = { time: bars[index].time, direction: side > 0 ? 'up' : 'down' }
    previousSide = side
  }
  const ema = readings[emaIndex], sma = readings[smaIndex]
  const closedGap = spread(closedCount - 1), earlierGap = spread(closedCount - 4)
  let context = ''
  if (ema?.status === 'CONSOLIDATING' && sma?.status === 'CONSOLIDATING') context = 'Choppy near both MAs'
  else if (ema?.status === 'CONSOLIDATING') context = 'Choppy near EMA 75'
  else if (sma?.status === 'CONSOLIDATING') context = 'Choppy near SMA 200'
  else if (ema && sma && Math.sign(ema.distance) * Math.sign(sma.distance) < 0) context = 'Price between MAs'
  else if (closedGap !== null && earlierGap !== null && Math.sign(closedGap) * Math.sign(earlierGap) > 0) {
    if (Math.abs(closedGap) > Math.abs(earlierGap)) context = 'MAs widening'
    else if (Math.abs(closedGap) < Math.abs(earlierGap)) context = 'MAs narrowing'
  }
  return { readings, comparison: { gap, cross, context } }
}
