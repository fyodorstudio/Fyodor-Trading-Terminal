import type { LineData, UTCTimestamp, WhitespaceData } from 'lightweight-charts'
import type { OhlcBar } from '../../contracts/OhlcBar'
import { changedRecentBarStart } from '../../mt5-feed/market-snapshots'
import type { MaLine } from './ma-preferences'

type Point = LineData<UTCTimestamp> | WhitespaceData<UTCTimestamp>

export function createMaCalculator() {
  let previous: OhlcBar[] = [], signature = ''
  const states: number[] = [], points: Point[] = []
  return {
    sync(bars: OhlcBar[], { mode, length }: Pick<MaLine, 'mode' | 'length'>, scope: string) {
      const key = `${scope}:${mode}:${length}`
      const changed = key === signature ? bars === previous ? bars.length : changedRecentBarStart(bars, previous) : null
      const previousLength = previous.length
      const rebuilt = changed === null || bars.length < previousLength || bars[0]?.time !== previous[0]?.time
      const from = rebuilt ? 0 : changed
      const replace = rebuilt || from < previousLength - 1 || bars[previousLength - 1]?.time !== previous.at(-1)?.time
      states.length = bars.length
      points.length = bars.length
      const alpha = 2 / (length + 1)
      for (let i = from; i < bars.length; i++) {
        const { time, close } = bars[i]
        const prior = states[i - 1] ?? 0
        // Seed both modes with the first full window. Recalculate live ticks from
        // the previous closed average so repeated ticks never compound the EMA.
        if (length > 1 && mode === 'exponential' && i >= length) {
          states[i] = prior + alpha * (close - prior)
          points[i] = { time, value: states[i] }
        } else {
          const outgoing = i >= length ? bars[i - length].close : 0
          const sum = length === 1 ? close : prior + (close - outgoing)
          states[i] = mode === 'exponential' && i === length - 1 ? sum / length : sum
          points[i] = i < length - 1 ? { time } : { time, value: sum / length }
        }
      }
      previous = bars
      signature = key
      return { points, from, replace }
    },
  }
}
