import type { LineData, UTCTimestamp, WhitespaceData } from 'lightweight-charts'
import type { OhlcBar } from '../../contracts/OhlcBar'
import { changedRecentBarStart } from '../../mt5-feed/market-snapshots'

export const defaultEfficiencyRatioLength = 20

export function efficiencyRatio(bars: OhlcBar[], end: number, lookback: number) {
  const start = end - lookback
  if (start < 0) return undefined
  let travel = 0
  for (let index = start + 1; index <= end; index++) {
    travel += Math.abs(bars[index].close - bars[index - 1].close)
  }
  return travel > 0 ? Math.min(1, Math.abs(bars[end].close - bars[start].close) / travel) : 0
}

export function createEfficiencyRatioCalculator() {
  let previous: OhlcBar[] = [], signature = ''
  const points: (LineData<UTCTimestamp> | WhitespaceData<UTCTimestamp>)[] = []
  return {
    sync(bars: OhlcBar[], length: number, scope: string) {
      const key = `${scope}:${length}`
      const changed = key === signature ? bars === previous ? bars.length : changedRecentBarStart(bars, previous) : null
      const previousLength = previous.length
      const rebuilt = changed === null || bars.length < previousLength
      const from = rebuilt ? 0 : changed
      points.length = bars.length
      for (let i = from; i < bars.length; i++) {
        const time = bars[i].time
        const value = efficiencyRatio(bars, i, length)
        points[i] = value === undefined ? { time } : { time, value }
      }
      previous = bars; signature = key
      return { points, from, rebuilt, previousLength }
    },
  }
}
