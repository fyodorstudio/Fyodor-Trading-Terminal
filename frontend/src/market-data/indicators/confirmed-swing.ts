import type { OhlcBar } from '../contracts/OhlcBar'

export function confirmedSwing(bars: readonly OhlcBar[], index: number, strength: number) {
  const pivot = bars[index]
  let isHigh = true
  let isLow = true
  // Prefer the last candle of an equal-price plateau.
  for (let offset = 1; offset <= strength && (isHigh || isLow); offset++) {
    const left = bars[index - offset]
    const right = bars[index + offset]
    isHigh = isHigh && pivot.high >= left.high && pivot.high > right.high
    isLow = isLow && pivot.low <= left.low && pivot.low < right.low
  }
  return { isHigh, isLow }
}
