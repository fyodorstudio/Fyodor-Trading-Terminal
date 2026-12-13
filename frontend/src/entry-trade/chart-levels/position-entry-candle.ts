import type { SeriesMarker, UTCTimestamp } from 'lightweight-charts'
import type { OhlcBar } from '../../market-data/contracts/OhlcBar'
import type { Position } from '../dock/use-mt5-trading'

export function positionEntryCandle(bars: readonly OhlcBar[], time: number, step: number) {
  if (!Number.isFinite(time) || time <= 0) return undefined
  let from = 0, to = bars.length
  while (from < to) {
    const mid = Math.floor((from + to) / 2)
    if (bars[mid].time <= time) from = mid + 1
    else to = mid
  }
  const bar = bars[from - 1]
  // Position and candle times are on the broker timeline. A time in a gap
  // should never be attached to an adjacent candle.
  return bar && !bar.closeOnly && time < bar.time + step ? bar : undefined
}

export function positionEntryMarkers(positions: readonly Position[], bars: OhlcBar[], step: number) {
  const markers: SeriesMarker<UTCTimestamp>[] = []
  for (const position of positions) {
    const bar = positionEntryCandle(bars, position.time, step)
    if (!bar) continue
    const buy = position.side === 'buy'
    markers.push({ time: bar.time, id: position.ticket, position: buy ? 'belowBar' : 'aboveBar',
      shape: buy ? 'arrowUp' : 'arrowDown', color: buy ? '#10b981' : '#e11d48',
      text: `${buy ? 'Long' : 'Short'} ${position.entry.toFixed(position.digits)}` })
  }
  return markers.sort((left, right) => left.time - right.time)
}
