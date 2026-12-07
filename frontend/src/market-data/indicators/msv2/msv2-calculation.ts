import type { OhlcBar } from '../../contracts/OhlcBar'
import { confirmedSwing } from '../confirmed-swing'

type Direction = 1 | -1
type Anchor = { index: number; price: number; body: number; range: number }
type Geometry = { start: Anchor; second: Anchor; slope: number; tolerance: number }
type Setup = { startIndex: number; startPrice: number; slope: number; breakIndex: number; retestIndex: number; confirmedIndex: number; score: number }

const swingRadius = 3
const anchorSpacing = 8

function localRange(bars: OhlcBar[], index: number) {
  const ranges = bars.slice(Math.max(0, index - 11), index + 1).map(bar => bar.high - bar.low).sort((a, b) => a - b)
  return ranges[Math.floor(ranges.length / 2)]
}

function sampleAnchors(anchors: Anchor[], direction: Direction) {
  if (anchors.length <= 48) return anchors
  const size = Math.ceil(anchors.length / 24)
  const sampled: Anchor[] = []
  // Keep prominent swings and distribute anchor candidates across the selected range.
  for (let i = 0; i < anchors.length; i += size) {
    const group = anchors.slice(i, i + size)
    const extreme = group.reduce((best, anchor) => direction * (anchor.price - best.price) < 0 ? anchor : best)
    const last = group[group.length - 1]
    sampled.push(extreme)
    if (extreme !== last) sampled.push(last)
  }
  return sampled
}

function findRetest(bars: OhlcBar[], { start, second, slope, tolerance }: Geometry, direction: Direction) {
  let respected = 0
  let touches = 0, lastTouch = start.index - swingRadius - 1
  let firstBreach = -1, breachCloses = 0, excursion = 0, fitAtBreak = 0, touchesAtBreak = 0
  let broke = false
  let retestIndex = -1, retestClose = 0, retestDistance = 0, retestExcursion = 0

  for (let index = start.index; index < bars.length; index++) {
    const bar = bars[index]
    const price = start.price + slope * (index - start.index)
    const distance = direction * (bar.close - price)
    const originalWick = direction === 1 ? bar.low : bar.high
    if (index > second.index + swingRadius && index - start.index >= 2 * anchorSpacing) {
      if (broke && distance > tolerance) {
        broke = false
        firstBreach = -1
        breachCloses = 0
        retestIndex = -1
      } else if (broke) {
        if (retestIndex >= 0 && index - retestIndex <= swingRadius && distance < -tolerance &&
          direction * (bar.close - retestClose) < -tolerance * 0.5) {
          const supportSpan = 0.18 * Math.log2(1 + (firstBreach - start.index) / anchorSpacing)
          const breakDepth = Math.min(3, Math.log2(retestExcursion / tolerance))
          const score = 3 * fitAtBreak + supportSpan + 0.35 * Math.min(touchesAtBreak, 5) +
            breakDepth + 1 / (1 + Math.abs(retestDistance) / tolerance)
          return { breakIndex: firstBreach, retestIndex, confirmedIndex: index, score }
        }

        const oppositeWick = direction === 1 ? bar.high : bar.low
        const wickDistance = direction * (oppositeWick - price)
        if (!bar.closeOnly && wickDistance >= -tolerance && distance <= -tolerance * 0.5 &&
          (retestIndex < 0 || index - retestIndex > swingRadius || Math.abs(wickDistance) < Math.abs(retestDistance))) {
          retestIndex = index
          retestClose = bar.close
          retestDistance = wickDistance
          retestExcursion = excursion
        }
        excursion = Math.max(excursion, -distance)
      } else if (distance < -tolerance) {
        if (breachCloses === 0) {
          firstBreach = index
          excursion = 0
          fitAtBreak = respected / (index - start.index)
          touchesAtBreak = touches
        }
        excursion = Math.max(excursion, -distance)
        breachCloses++
        if (breachCloses >= 3 && excursion >= 3 * tolerance && fitAtBreak >= 0.8 && touchesAtBreak >= 2) broke = true
      } else {
        breachCloses = 0
      }
    }

    if (distance >= -tolerance) {
      respected++
      if (!bar.closeOnly && Math.abs(originalWick - price) <= tolerance) {
        if (index - lastTouch > swingRadius) touches++
        lastTouch = index
      }
    }
  }
}

function earlierSupport(bars: OhlcBar[], setup: Setup, anchors: Anchor[], direction: Direction, tolerance: number) {
  for (const anchor of anchors) {
    const span = setup.startIndex - anchor.index
    if (span < anchorSpacing) break
    const startPrice = setup.startPrice - setup.slope * span
    if (Math.abs(anchor.price - startPrice) > tolerance) continue
    let respected = 0
    for (let i = 0; i < span; i++) {
      if (direction * (bars[anchor.index + i].close - startPrice - i * setup.slope) >= -tolerance) respected++
    }
    if (respected / span >= 0.8) return { ...setup, startIndex: anchor.index, startPrice }
  }
  return setup
}

function collectSwings(bars: OhlcBar[]) {
  const candles: OhlcBar[] = []
  const chartIndices: number[] = []
  for (const [index, bar] of bars.entries()) {
    if (bar.closeOnly) continue
    candles.push(bar)
    chartIndices.push(index)
  }

  const lows: Anchor[] = [], highs: Anchor[] = []
  for (let i = swingRadius; i + swingRadius < candles.length; i++) {
    const { isLow, isHigh } = confirmedSwing(candles, i, swingRadius)
    if (!isLow && !isHigh) continue
    const range = localRange(candles, i)
    const index = chartIndices[i]
    const { open, close, low, high } = candles[i]
    if (isLow) lows.push({ index, price: low, body: Math.min(open, close), range })
    if (isHigh) highs.push({ index, price: high, body: Math.max(open, close), range })
  }
  return { lows, highs }
}

export function calculateMsv2(bars: OhlcBar[], priceStep: number): Setup | undefined {
  const minBars = 2 * anchorSpacing + 5
  if (bars.length < minBars) return
  const { lows, highs } = collectSwings(bars)

  let best: Setup | undefined
  let bestTolerance = 0
  for (const direction of [1, -1] as const) {
    const anchors = sampleAnchors(direction === 1 ? lows : highs, direction)
    for (let j = 1; j < anchors.length; j++) {
      const second = anchors[j]
      if (second.index + swingRadius + 5 >= bars.length) break
      for (let i = 0; i < j; i++) {
        const start = anchors[i]
        const span = second.index - start.index
        if (span < anchorSpacing) break
        const tolerance = Math.max(priceStep, (start.range + second.range) * 0.25)
        // A sweep at the second swing can leave the working boundary inside the wick.
        const insideWick = second.price + direction * Math.min(tolerance, Math.abs(second.body - second.price))
        for (const price of [second.price, insideWick]) {
          const change = price - start.price
          if (direction * change < tolerance) continue
          const slope = change / span
          const result = findRetest(bars, { start, second, slope, tolerance }, direction)
          if (!result || (best && result.score <= best.score)) continue
          bestTolerance = tolerance
          best = { startIndex: start.index, startPrice: start.price, slope, ...result }
        }
      }
    }
  }
  if (!best) return
  return best.slope > 0 ? earlierSupport(bars, best, lows, 1, bestTolerance) : earlierSupport(bars, best, highs, -1, bestTolerance)
}

export function calculateMsv2Guides(bars: OhlcBar[], setup: Setup, priceStep: number) {
  const { lows, highs } = collectSwings(bars)
  const tolerance = Math.max(priceStep, localRange(bars, setup.startIndex) * 0.25)
  const middleAt = (index: number) => setup.startPrice + setup.slope * (index - setup.startIndex)

  function guide(swings: Anchor[], direction: Direction) {
    const candidates = new Map<number, { index: number; offset: number }[]>()
    // Return the first confirmed pair so later swings cannot shift an established guide.
    for (const swing of swings) {
      const { index, price } = swing
      if (index < setup.startIndex || direction * (price - bars[index].close) < priceStep) continue
      const offset = direction * (price - middleAt(index))
      if (offset < 2 * tolerance) continue
      const bucket = Math.floor(offset / tolerance)
      for (let key = bucket - 1; key <= bucket + 1; key++) {
        for (const first of candidates.get(key) ?? []) {
          const span = index - first.index
          if (span < anchorSpacing || Math.abs(offset - first.offset) > tolerance) continue
          if (direction * (bars[index].close - middleAt(index)) >= first.offset) continue
          let violations = 0
          let i = first.index + 1
          for (; i < index; i++) {
            if (direction * (bars[i].close - middleAt(i)) > first.offset + tolerance && ++violations > span * 0.2) break
          }
          if (i === index) return direction * first.offset
        }
      }
      const bucketAnchors = candidates.get(bucket)
      if (bucketAnchors) bucketAnchors.push({ index, offset })
      else candidates.set(bucket, [{ index, offset }])
    }
  }

  return { upper: guide(highs, 1), lower: guide(lows, -1) }
}
