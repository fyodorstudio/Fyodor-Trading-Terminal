import type { OhlcBar } from '../../contracts/OhlcBar'
import { changedRecentBarStart } from '../../mt5-feed/market-snapshots'
import { createAtrCalculator } from '../atr/atr-calculation'
import { confirmedSwing } from '../confirmed-swing'
import type { TrendlineInputs } from './auto-trendline-preferences'

type Pivot = { index: number; price: number }
type Line = { start: Pivot; slope: number }
type Side = { pivots: Pivot[]; line?: Line; closes: number }

const priceAt = (line: Line, index: number) => line.start.price + line.slope * (index - line.start.index)
const rounding = (price: number) => Number.EPSILON * Math.abs(price) * 4

export function createAutoTrendlineCalculator() {
  const atrCalculator = createAtrCalculator()
  let previous: OhlcBar[] = []
  let input: TrendlineInputs | undefined
  let processed = 0
  let support: Side = { pivots: [], closes: 0 }
  let resistance: Side = { pivots: [], closes: 0 }

  return {
    sync(bars: OhlcBar[], next: TrendlineInputs, replaying: boolean) {
      // Live snapshots can revise their final candle. Replay supplies a closed candle at its cursor.
      const closedCount = Math.max(0, bars.length - Number(!replaying))
      const changed = bars === previous ? bars.length : changedRecentBarStart(bars, previous)
      if (input !== next || closedCount < processed || changed === null || changed < processed) {
        support = { pivots: [], closes: 0 }
        resistance = { pivots: [], closes: 0 }
        processed = 0
      }
      previous = bars
      input = next

      if (processed < closedCount) {
        const { atr } = atrCalculator.sync(bars, 14, 'auto-trendlines')
        const previousAtr = (index: number) => {
          const point = atr[index - 1]
          return point && 'value' in point ? point.value : 0
        }
        const { swingStrength, touchSpacing, lookback, touchAtrPercent, breakAtrPercent, breakCloses } = next

        function beyond(line: Line, index: number, direction: 1 | -1) {
          const price = priceAt(line, index)
          return direction * (bars[index].close - price) > previousAtr(index) * breakAtrPercent / 100 + rounding(price)
        }

        function confirmLine(pivots: Pivot[], third: Pivot, index: number, direction: 1 | -1) {
          const tolerance = previousAtr(third.index) * touchAtrPercent / 100
          // Try the longest-spanning clean anchors first for this third touch.
          for (let i = 0; i < pivots.length - 1; i++) {
            const first = pivots[i]
            if (third.index - first.index < 2 * touchSpacing) break
            for (let j = pivots.length - 1; j > i; j--) {
              const second = pivots[j]
              if (second.index - first.index < touchSpacing) break
              if (third.index - second.index < touchSpacing) continue
              const slope = (second.price - first.price) / (second.index - first.index)
              if (slope * direction >= 0) continue
              const line = { start: first, slope }
              const price = priceAt(line, third.index)
              if (Math.abs(third.price - price) > tolerance + rounding(price)) continue

              let candle = first.index + 1
              while (candle <= index && !beyond(line, candle, direction)) candle++
              if (candle > index) return line
            }
          }
        }

        function advance(side: Side, index: number, direction: 1 | -1, pivot?: Pivot) {
          if (side.line) {
            side.closes = beyond(side.line, index, direction) ? side.closes + 1 : 0
            if (side.closes >= breakCloses || index - side.line.start.index >= lookback) {
              side.line = undefined
              side.closes = 0
            }
          }
          if (!pivot) return
          while (side.pivots.length && index - side.pivots[0].index >= lookback) side.pivots.shift()
          if (!side.line) side.line = confirmLine(side.pivots, pivot, index, direction)
          side.pivots.push(pivot)
        }

        for (let index = Math.max(processed, 2 * swingStrength); index < closedCount; index++) {
          const pivot = index - swingStrength
          const { isHigh, isLow } = confirmedSwing(bars, pivot, swingStrength)
          advance(support, index, -1, isLow ? { index: pivot, price: bars[pivot].low } : undefined)
          advance(resistance, index, 1, isHigh ? { index: pivot, price: bars[pivot].high } : undefined)
        }
        processed = closedCount
      }

      const last = bars.length - 1
      const project = (line: Line | undefined) => line && ({
        from: bars[line.start.index].time, fromPrice: line.start.price,
        to: bars[last].time, toPrice: priceAt(line, last),
      })
      return { support: project(support.line), resistance: project(resistance.line) }
    },
  }
}
