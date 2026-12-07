import type { OhlcBar } from '../../contracts/OhlcBar'
import { confirmedSwing } from '../confirmed-swing'

type Pivot = { index: number; price: number }
type Setup = { first: Pivot; span: number; slope: number }
type Anchor = Pivot & { halfWidth: number; setups: Setup[] }
type Band = { start: number; end: number; price: number; slope: number; halfWidth: number; visits: number; maxGap: number }

const priceAt = (band: Band, index: number) => band.price + band.slope * (index - band.start)

function wickDepth(candles: OhlcBar[], index: number, radius: number, rising: boolean) {
  const depths = []
  for (let i = index - radius; i <= index + radius; i++) {
    const { open, close, high, low } = candles[i]
    depths.push(rising ? Math.min(open, close) - low : high - Math.max(open, close))
  }
  depths.sort((a, b) => a - b)
  return depths[radius]
}

function anchorIndices(end: number) {
  const indices: number[] = []
  // Check recent pivots densely, then sample older pivots at successively wider spans.
  for (let lag = 1; lag <= end; lag += lag < 6 ? 1 : Math.floor(lag / 2)) indices.push(end - lag)
  if (end && indices.at(-1) !== 0) indices.push(0)
  return indices
}

function heldBetweenAnchors(bars: OhlcBar[], first: Pivot, span: number, slope: number, halfWidth: number) {
  let misses = 0
  // Sample closes along the initial leg to reject lines cutting across an unrelated move.
  for (let sample = 1; sample <= 7; sample++) {
    const offset = Math.round(span * sample / 8)
    const distance = bars[first.index + offset].close - (first.price + slope * offset)
    if ((slope > 0 ? distance < -halfWidth : distance > halfWidth) && ++misses > 1) return false
  }
  return true
}

function addAnchor(bars: OhlcBar[], anchors: Anchor[], pivot: Pivot, halfWidth: number, spacing: number, rising: boolean) {
  const setups: Setup[] = []
  for (const firstIndex of anchorIndices(anchors.length)) {
    const first = anchors[firstIndex]
    const span = pivot.index - first.index
    if (span < spacing) continue
    const slope = (pivot.price - first.price) / span
    if (rising ? slope <= 0 : slope >= 0) continue
    if (heldBetweenAnchors(bars, first, span, slope, halfWidth)) setups.push({ first, span, slope })
  }
  anchors.push({ ...pivot, halfWidth, setups })
}

function pickBand(anchors: Anchor[], third: Pivot, spacing: number) {
  let best: Band | undefined
  for (const secondIndex of anchorIndices(anchors.length)) {
    const second = anchors[secondIndex]
    const lastGap = third.index - second.index
    if (lastGap < spacing) continue
    for (const { first, span, slope } of second.setups) {
      // Keep the first two anchors at least a fifth of the way across the setup.
      if ((best && first.index >= best.start) || lastGap > span * 4) continue
      const projected = second.price + slope * lastGap
      if (Math.abs(third.price - projected) > second.halfWidth) continue
      best = {
        start: first.index, end: third.index, price: first.price, slope, halfWidth: second.halfWidth,
        visits: 3, maxGap: Math.max(span, lastGap) * 3,
      }
    }
  }
  return best
}

function overlapsBand(a: Band, b: Band) {
  const from = Math.max(a.start, b.start)
  const to = Math.min(a.end, b.end)
  if (to - from < Math.min(a.end - a.start, b.end - b.start) / 2) return false
  const tolerance = a.halfWidth + b.halfWidth
  return Math.abs(priceAt(a, from) - priceAt(b, from)) <= tolerance &&
    Math.abs(priceAt(a, to) - priceAt(b, to)) <= tolerance
}

function keepDistinctBands(bands: Band[]) {
  const selected: Band[] = []
  const rising: Band[][] = [[], []]
  const falling: Band[][] = [[], []]
  bands.sort((a, b) => b.visits - a.visits || (b.end - b.start) - (a.end - a.start) || a.start - b.start)
  for (const band of bands) {
    if (selected.some(other => overlapsBand(other, band))) continue
    const lanes = band.slope > 0 ? rising : falling
    // Keep the most tested bands when many candidates cover the same dates.
    const lane = lanes.find(placed => placed.every(other => other.end < band.start || band.end < other.start))
    if (!lane) continue
    lane.push(band)
    selected.push(band)
  }
  return selected.sort((a, b) => a.start - b.start)
}

export function calculatePctl(bars: OhlcBar[], strength: number, priceStep: number, replaying: boolean) {
  const closedCount = bars.length - Number(!replaying)
  const data: OhlcBar[] = []
  const indices: number[] = []
  for (let i = 0; i < closedCount; i++) {
    if (bars[i].closeOnly) continue
    data.push(bars[i])
    indices.push(i)
  }
  const bands: Band[] = []
  const active = new Set<Band>()
  const lows: Anchor[] = []
  const highs: Anchor[] = []
  const spacing = Math.max(8, strength * 3)
  const radius = Math.min(strength, 3)

  function visit(pivot: Pivot) {
    let matchedRising = false
    let matchedFalling = false
    for (const band of active) {
      const gap = pivot.index - band.end
      if (gap > band.maxGap) {
        active.delete(band)
        continue
      }
      if (Math.abs(pivot.price - priceAt(band, pivot.index)) > band.halfWidth) continue
      if (gap >= spacing) {
        band.end = pivot.index
        band.visits++
      }
      if (band.slope > 0) matchedRising = true
      else matchedFalling = true
    }

    for (const candidate of [matchedRising ? undefined : pickBand(lows, pivot, spacing),
      matchedFalling ? undefined : pickBand(highs, pivot, spacing)]) {
      if (!candidate || [...active].some(band => overlapsBand(band, candidate))) continue
      bands.push(candidate)
      active.add(candidate)
    }
  }

  for (let i = strength; i + strength < data.length; i++) {
    const { isHigh, isLow } = confirmedSwing(data, i, strength)
    const index = indices[i]
    if (isLow) {
      const pivot = { index, price: data[i].low }
      visit(pivot)
      addAnchor(bars, lows, pivot, Math.max(priceStep, wickDepth(data, i, radius, true)), spacing, true)
    }
    if (isHigh) {
      const pivot = { index, price: data[i].high }
      visit(pivot)
      addAnchor(bars, highs, pivot, Math.max(priceStep, wickDepth(data, i, radius, false)), spacing, false)
    }
  }

  return keepDistinctBands(bands).map(band => ({
    from: bars[band.start].time, fromPrice: band.price,
    to: bars[band.end].time, toPrice: priceAt(band, band.end),
    halfWidth: band.halfWidth,
  }))
}
