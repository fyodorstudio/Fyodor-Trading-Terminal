import type { OhlcBar } from '../../contracts/OhlcBar'

export type RetestSnapshot = { time: OhlcBar['time']; visits: number; weakRetests: number }
type Bounce = { endsAt: number; edge: number; requiredMove: number; bestMove: number }

const responseCandles = 3
const bounceAtr = 0.5

export function createSweepRetests(side: 'high' | 'low', history: RetestSnapshot[]) {
  const away = side === 'low' ? 1 : -1
  const measuring: Bounce[] = []
  let visits = 0
  let weakRetests = 0
  let needsClear = false

  return {
    update(bar: OhlcBar, index: number, innerEdge: number, sweep?: { atr: number | undefined }) {
      if (sweep && !needsClear) {
        visits++
        needsClear = true
        if (sweep.atr !== undefined && sweep.atr > 0) {
          measuring.push({ endsAt: index + responseCandles, edge: innerEdge, requiredMove: sweep.atr * bounceAtr, bestMove: 0 })
        }
      } else if (((side === 'low' ? bar.low : bar.high) - innerEdge) * away > 0) {
        needsClear = false
      }

      for (const bounce of measuring) {
        bounce.bestMove = Math.max(bounce.bestMove, (bar.close - bounce.edge) * away)
      }
      const finished = measuring[0]
      if (finished?.endsAt === index) {
        weakRetests = finished.bestMove < finished.requiredMove ? weakRetests + 1 : 0
        measuring.shift()
      }

      const last = history.at(-1)
      if (!last || last.visits !== visits || last.weakRetests !== weakRetests) history.push({ time: bar.time, visits, weakRetests })
    },
  }
}

export function retestsAt(history: RetestSnapshot[] | undefined, time: number) {
  if (!history) return undefined
  let low = 0, high = history.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (history[middle].time <= time) low = middle + 1
    else high = middle
  }
  return history[low - 1]
}
