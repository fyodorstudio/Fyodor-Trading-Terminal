import type { BandRole, PriceObservation } from './reaction-band-calculation'

export type Bounds = { lower: number; upper: number }
export const bandWidth = ({ lower, upper }: Bounds) => upper - lower

export function samePriceArea(a: Bounds, b: Bounds, tick: number) {
  const gap = Math.max(a.lower, b.lower) - Math.min(a.upper, b.upper)
  return gap <= Math.max(2 * tick, Math.min(bandWidth(a), bandWidth(b)) * 0.2)
}

export function createTurnTracker(minimumWidth: number, tick: number) {
  let rising: boolean | undefined
  let low: { price: number; at: number; exact: boolean; wick?: number } | undefined
  let high: { price: number; at: number; exact: boolean; wick?: number } | undefined
  let firstAt: number | undefined
  let leg = 0
  let bucket: { at: number; high: number; low: number } | undefined
  const ranges: number[] = []
  let typicalRange = 0

  return ({ at, price, open, high: upper = price, low: lower = price, touchAt }: PriceObservation) => {
    const exact = touchAt === undefined
    firstAt ??= at
    const hour = Math.floor((touchAt ?? at) / 3600)
    if (!bucket || bucket.at !== hour) {
      if (bucket && bucket.high > bucket.low) {
        ranges.push(bucket.high - bucket.low)
        if (ranges.length > 12) ranges.shift()
        typicalRange = [...ranges].sort((a, b) => a - b)[ranges.length >> 1]
      }
      bucket = { at: hour, high: upper, low: lower }
    } else {
      bucket.high = Math.max(bucket.high, upper)
      bucket.low = Math.min(bucket.low, lower)
    }
    if (rising !== true && (!low || lower < low.price)) {
      low = { price: lower, at: touchAt ?? at, exact, wick: open === undefined ? undefined : Math.min(open, price) - lower }
    }
    if (rising !== false && (!high || upper > high.price)) {
      high = { price: upper, at: touchAt ?? at, exact, wick: open === undefined ? undefined : upper - Math.max(open, price) }
    }
    const up = low ? price - low.price : 0
    const down = high ? high.price - price : 0
    const move = Math.max(typicalRange > 0 ? minimumWidth : minimumWidth * 2, typicalRange * 1.35, leg * 0.22)
    const role: BandRole = rising === true || (rising === undefined && down > up) ? 'resistance' : 'support'
    const support = role === 'support'
    const point = support ? low : high
    const departure = support ? up : down
    if (!point || departure < move) return
    const incoming = support ? high && high.price - point.price : low && point.price - low.price
    const footprint = typicalRange > 0 ? Math.max(2 * tick, Math.min(typicalRange * 0.55, move * 0.35,
      point.wick === undefined ? Infinity : point.wick + 2 * tick)) : minimumWidth
    const width = Math.max(2, Math.ceil(footprint / tick - 1e-8)) * tick
    if (incoming && incoming >= move) leg = leg ? leg * 0.65 + incoming * 0.35 : incoming
    rising = support
    high = low = { price, at, exact }
    // If the old extreme was in an earlier candle, this candle's opposite
    // wick is already after it. It can start the next leg immediately.
    if (touchAt !== undefined && point.at < touchAt) {
      if (support) high = { price: upper, at: touchAt, exact, wick: open === undefined ? undefined : upper - Math.max(open, price) }
      else low = { price: lower, at: touchAt, exact, wick: open === undefined ? undefined : Math.min(open, price) - lower }
    }
    if (point.exact && point.at === firstAt) return
    return { role, point, move, bounds: support ? { lower: point.price, upper: point.price + width }
      : { lower: point.price - width, upper: point.price } }
  }
}
