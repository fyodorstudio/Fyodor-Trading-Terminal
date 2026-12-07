import type { UTCTimestamp, WhitespaceData } from 'lightweight-charts'
import type { OhlcBar } from '../contracts/OhlcBar'
import { changedRecentBarStart } from '../mt5-feed/market-snapshots'
import type { ChartDateWindow } from './chart-viewport'

export type SharedChartTimeline = readonly WhitespaceData<UTCTimestamp>[]

export function createSharedChartTimeline() {
  let previous: OhlcBar[][] = []
  let timeline: SharedChartTimeline = []
  return (panes: OhlcBar[][]): SharedChartTimeline => {
    const sameSlots = panes.length === previous.length && panes.every((bars, i) => {
      const old = previous[i]
      if (bars === old) return true
      if (bars.length !== old.length) return false
      const changed = changedRecentBarStart(bars, old) ?? 0
      for (let index = changed; index < bars.length; index++) {
        if (bars[index].time !== old[index].time) return false
      }
      return true
    })
    previous = panes
    if (!sameSlots) {
      const times = new Set<UTCTimestamp>()
      for (const bars of panes) for (const { time } of bars) times.add(time)
      const sorted = [...times].sort((a, b) => a - b)
      if (sorted.length !== timeline.length || sorted.some((time, i) => time !== timeline[i].time))
        timeline = sorted.map(time => ({ time }))
    }
    return timeline
  }
}

export function candlesOnSharedTimeline(timeline: SharedChartTimeline, bars: OhlcBar[], closeOnlyHistory: boolean) {
  let index = 0
  return timeline.map(slot => {
    const bar = bars[index]
    if (bar?.time !== slot.time) return slot
    index++
    return closeOnlyHistory && bar.closeOnly ? slot : bar
  })
}

export function commonClosedPrices(panes: OhlcBar[][], dates: ChartDateWindow, step: number, closedThrough: number) {
  if (!panes.length) return
  const through = Math.min(dates.to, closedThrough) - step
  const positions = panes.map(bars => {
    let left = 0, right = bars.length
    while (left < right) {
      const middle = (left + right) >>> 1
      if (bars[middle].time <= through) left = middle + 1
      else right = middle
    }
    return left - 1
  })

  while (positions.every(index => index >= 0)) {
    const current = panes.map((bars, i) => bars[positions[i]])
    const earliest = Math.min(...current.map(bar => bar.time))
    if (earliest + step < dates.from) return
    if (current.every(bar => bar.time === earliest && Number.isFinite(bar.close) && bar.close !== 0))
      return current.map(bar => bar.close)
    for (const [i, bar] of current.entries()) {
      if (bar.time > earliest || !Number.isFinite(bar.close) || bar.close === 0) positions[i]--
    }
  }
}
