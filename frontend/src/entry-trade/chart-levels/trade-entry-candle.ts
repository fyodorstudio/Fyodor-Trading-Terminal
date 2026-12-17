import type { OhlcBar } from '../../market-data/contracts/OhlcBar'

export function tradeEntryCandle(bars: readonly OhlcBar[], time: number, step: number) {
  if (!Number.isFinite(time) || time <= 0) return undefined
  let from = 0, to = bars.length
  while (from < to) {
    const mid = Math.floor((from + to) / 2)
    if (bars[mid].time <= time) from = mid + 1
    else to = mid
  }
  const bar = bars[from - 1]
  // Order, position and candle times are on the broker timeline. A time in a gap
  // should never be attached to an adjacent candle.
  return bar && !bar.closeOnly && time < bar.time + step ? bar : undefined
}
