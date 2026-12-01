import type { IChartApi, IPrimitivePaneRenderer, ISeriesApi, ISeriesPrimitive, Time, UTCTimestamp } from 'lightweight-charts'
import { chartClockToUtc, utcToChartClock, type ChartClockScope } from '../../appearance/time-display/chart-clock'
import { drawingCoordinates, type DrawingTimeline } from '../chart-drawings/drawing-coordinates'
import { timeframeToSeconds } from '../chart-drawings/position-drawing-geometry'
import type { ChartTimeframe } from '../contracts/ChartTimeframe'
import { forexSessionDay, forexSessionDayStart, forexSessions } from './forex-sessions'

export function createSessionBreaks(chart: IChartApi, series: ISeriesApi<'Candlestick', Time>, horizon: () => number | undefined) {
  let timeline: DrawingTimeline = []
  let timeframe: ChartTimeframe | undefined
  let clock: ChartClockScope
  let replayEnd: number | null = null
  let refresh: (() => void) | undefined
  const days = new Map<number, number[]>()
  function breaks(day: number) {
    let values = days.get(day)
    if (!values) {
      values = [...new Set(forexSessions(day).sessions.flatMap(session =>
        session.windows.flatMap(window => [window.open, window.close])))]
        .filter(time => time >= day && time < day + forexSessionDay)
      days.set(day, values)
      if (days.size > 512) days.delete(days.keys().next().value!)
    }
    return values
  }
  const renderer: IPrimitivePaneRenderer = {
    draw(target) {
      const visible = chart.timeScale().getVisibleRange()
      if (!timeline.length || !visible || typeof visible.from !== 'number' || typeof visible.to !== 'number') return
      const from = chartClockToUtc(Math.max(visible.from, timeline[0].time) * 1000, clock)
      const to = chartClockToUtc(Math.min(visible.to, horizon() ?? timeline[timeline.length - 1].time + timeframeToSeconds(timeframe)) * 1000, clock)
      if (from === null || to === null || from >= to) return
      const elapsedThrough = replayEnd === null ? Date.now() : chartClockToUtc(replayEnd * 1000, clock)
      if (elapsedThrough === null) return
      const coordinates = drawingCoordinates(chart, series, timeline, timeframe)
      target.useMediaCoordinateSpace(({ context, mediaSize }) => {
        const elapsed: number[] = [], upcoming: number[] = []
        for (let day = forexSessionDayStart(from); day <= to; day += forexSessionDay) {
          for (const time of breaks(day)) {
            if (time < from || time > to) continue
            const at = utcToChartClock(time, clock)
            if (at === null) continue
            const x = coordinates.timeToX((at / 1000) as UTCTimestamp)
            if (x === null || x < 0 || x > mediaSize.width) continue
            const positions = time < elapsedThrough ? elapsed : upcoming
            positions.push(Math.round(x) + 0.5)
          }
        }
        context.save()
        context.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--text-muted').trim()
        context.lineWidth = 1
        for (const [index, positions] of [elapsed, upcoming].entries()) {
          if (!positions.length) continue
          context.globalAlpha = index ? 0.46 : 0.28
          context.setLineDash(index ? [4, 4] : [])
          context.beginPath()
          for (const x of positions) {
            context.moveTo(x, 0)
            context.lineTo(x, mediaSize.height)
          }
          context.stroke()
        }
        context.restore()
      })
    },
  }
  const views = [{ renderer: () => renderer, zOrder: () => 'bottom' as const }]
  const primitive: ISeriesPrimitive<Time> = {
    paneViews: () => views,
    attached: params => { refresh = params.requestUpdate },
  }
  series.attachPrimitive(primitive)
  return {
    update(bars: DrawingTimeline, frame: ChartTimeframe | undefined, scope: ChartClockScope, end: number | null) {
      timeline = bars
      timeframe = frame
      clock = scope
      replayEnd = end
      refresh?.()
    },
    destroy() { series.detachPrimitive(primitive) },
  }
}
