import type { IChartApi, IPrimitivePaneRenderer, ISeriesApi, ISeriesPrimitive, Time, UTCTimestamp } from 'lightweight-charts'
import { chartClockToUtc, utcToChartClock, type ChartClockScope } from '../../appearance/time-display/chart-clock'
import { drawingCoordinates, type DrawingTimeline } from '../chart-drawings/drawing-coordinates'
import { timeframeToSeconds } from '../chart-drawings/position-drawing-geometry'
import type { ChartTimeframe } from '../contracts/ChartTimeframe'
import { forexSessionDay, forexSessionDayStart, forexSessionNames, forexSessions, type ForexSessionName } from './forex-sessions'

export function createSessionBreaks(chart: IChartApi, series: ISeriesApi<'Candlestick', Time>, horizon: () => number | undefined) {
  let timeline: DrawingTimeline = []
  let timeframe: ChartTimeframe | undefined
  let clock: ChartClockScope
  let replayEnd: number | null = null
  let sessions = forexSessionNames
  let refresh: (() => void) | undefined
  const days = new Map<number, number[]>()
  let visibleBreaks: { from: number; to: number; clock: ChartClockScope; times: { utc: number; chart: UTCTimestamp }[] } | undefined
  function breaks(day: number) {
    let values = days.get(day)
    if (!values) {
      values = [...new Set(forexSessions(day).sessions.filter(session => sessions.includes(session.name))
        .flatMap(session => session.windows.flatMap(window => [window.open, window.close])))]
        .filter(time => time >= day && time < day + forexSessionDay)
      days.set(day, values)
      if (days.size > 512) days.delete(days.keys().next().value!)
    }
    return values
  }
  function breaksInRange(from: number, to: number) {
    if (visibleBreaks?.from === from && visibleBreaks.to === to && visibleBreaks.clock === clock) return visibleBreaks.times
    const times: NonNullable<typeof visibleBreaks>['times'] = []
    for (let day = forexSessionDayStart(from); day <= to; day += forexSessionDay) {
      for (const utc of breaks(day)) {
        if (utc < from || utc > to) continue
        const at = utcToChartClock(utc, clock)
        if (at !== null) times.push({ utc, chart: (at / 1000) as UTCTimestamp })
      }
    }
    visibleBreaks = { from, to, clock, times }
    return times
  }
  const renderer: IPrimitivePaneRenderer = {
    draw(target) {
      if (!sessions.length) return
      const visible = chart.timeScale().getVisibleRange()
      if (!timeline.length || !visible || typeof visible.from !== 'number' || typeof visible.to !== 'number') return
      const from = chartClockToUtc(Math.max(visible.from, timeline[0].time) * 1000, clock)
      const to = chartClockToUtc(Math.min(visible.to, horizon() ?? timeline[timeline.length - 1].time + timeframeToSeconds(timeframe)) * 1000, clock)
      if (from === null || to === null || from >= to) return
      const elapsedThrough = replayEnd === null ? Date.now() : chartClockToUtc(replayEnd * 1000, clock)
      if (elapsedThrough === null) return
      const coordinates = drawingCoordinates(chart, series, timeline, timeframe)
      target.useMediaCoordinateSpace(({ context, mediaSize }) => {
        const elapsed = new Set<number>(), upcoming = new Set<number>()
        for (const time of breaksInRange(from, to)) {
          const x = coordinates.timeToX(time.chart)
          if (x === null || x < 0 || x > mediaSize.width) continue
          const positions = time.utc < elapsedThrough ? elapsed : upcoming
          positions.add(Math.round(x) + 0.5)
        }
        if (!elapsed.size && !upcoming.size) return
        context.save()
        context.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--text-muted').trim()
        context.lineWidth = 1
        for (const [index, positions] of [elapsed, upcoming].entries()) {
          if (!positions.size) continue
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
    update(bars: DrawingTimeline, frame: ChartTimeframe | undefined, scope: ChartClockScope, end: number | null,
      selectedSessions: readonly ForexSessionName[] = forexSessionNames) {
      timeline = bars
      timeframe = frame
      clock = scope
      replayEnd = end
      if (sessions !== selectedSessions) {
        sessions = selectedSessions
        days.clear()
        visibleBreaks = undefined
      }
      refresh?.()
    },
    destroy() { series.detachPrimitive(primitive) },
  }
}
