import type { OhlcBar } from '../../contracts/OhlcBar'

export type Boundary = { lower: number; upper: number; from: OhlcBar['time']; revisitedAt: OhlcBar['time'] }
export type RangeCandidate = { support: Boundary; resistance: Boundary; span: number }
type Turn = { side: 'low' | 'high'; price: number; time: OhlcBar['time'] }

const opposite = (side: Turn['side']) => side === 'low' ? 'high' : 'low'
const reactionFraction = 1 / 3
const matchFraction = 0.12
const bandFraction = 0.08

function extreme(bar: OhlcBar, side: Turn['side']): Turn {
  return { side, price: bar[side], time: bar.time }
}

function makeRange(turns: Turn[], bar: OhlcBar, minimumWidth: number, tickSize: number): RangeCandidate | undefined {
  if (turns.length !== 4) return
  const [firstLow, lastLow] = turns.filter(turn => turn.side === 'low')
  const [firstHigh, lastHigh] = turns.filter(turn => turn.side === 'high')
  const low = Math.min(firstLow.price, lastLow.price), high = Math.max(firstHigh.price, lastHigh.price)
  const span = (firstHigh.price + lastHigh.price - firstLow.price - lastLow.price) / 2
  const tolerance = span * matchFraction
  if (span < minimumWidth * 4 || Math.abs(firstLow.price - lastLow.price) > tolerance ||
    Math.abs(firstHigh.price - lastHigh.price) > tolerance) return
  if (bar.close < low || bar.close > high) return

  const padding = Math.max(minimumWidth, Math.ceil(span * bandFraction / tickSize) * tickSize)
  const support = { lower: low, upper: Math.max(low + padding, firstLow.price, lastLow.price),
    from: firstLow.time, revisitedAt: lastLow.time }
  const resistance = { lower: Math.min(high - padding, firstHigh.price, lastHigh.price), upper: high,
    from: firstHigh.time, revisitedAt: lastHigh.time }
  const latest = turns[3]
  const departure = latest.side === 'low' ? bar.close - support.upper : resistance.lower - bar.close
  if (departure < span * reactionFraction) return
  return { support, resistance, span }
}

function createTurnTracker(distance: number, minimumWidth: number, tickSize: number) {
  let initialHigh: Turn | undefined
  let initialLow: Turn | undefined
  let candidate: Turn | undefined
  const turns: Turn[] = []

  function confirm(turn: Turn, bar: OhlcBar) {
    turns.push(turn)
    if (turns.length > 4) turns.shift()
    candidate = extreme(bar, opposite(turn.side))
    return makeRange(turns, bar, minimumWidth, tickSize)
  }

  return (bar: OhlcBar) => {
    if (!candidate) {
      if (!initialHigh || bar.high > initialHigh.price) initialHigh = extreme(bar, 'high')
      if (!initialLow || bar.low < initialLow.price) initialLow = extreme(bar, 'low')
      const up = bar.close - initialLow.price, down = initialHigh.price - bar.close
      if (initialLow.time < bar.time && up >= distance && (up >= down || initialHigh.time === bar.time)) {
        return confirm(initialLow, bar)
      }
      if (initialHigh.time < bar.time && down >= distance) return confirm(initialHigh, bar)
      return
    }
    const next = bar[candidate.side]
    const farther = candidate.side === 'low' ? next < candidate.price : next > candidate.price
    if (farther) {
      candidate = extreme(bar, candidate.side)
      return
    }
    const away = candidate.side === 'low' ? bar.close - candidate.price : candidate.price - bar.close
    if (away >= distance) return confirm(candidate, bar)
  }
}

export function createReactionRangeFinder(minimumWidth: number, tickSize: number, observedSpan: number) {
  const trackers: ReturnType<typeof createTurnTracker>[] = []
  // Each scale uses a price reversal to confirm a turn. A scale wider than the
  // loaded span cannot contribute a turn, even if the last candle sets that span.
  for (let distance = minimumWidth; distance <= observedSpan; distance *= 1.5) {
    trackers.push(createTurnTracker(distance, minimumWidth, tickSize))
  }
  return (bar: OhlcBar) => {
    let best: RangeCandidate | undefined
    for (const track of trackers) {
      const range = track(bar)
      if (range && (!best || range.span > best.span)) best = range
    }
    return best
  }
}
