import type { IChartApi, IPrimitivePaneRenderer, ISeriesApi, ISeriesPrimitive, Time, UTCTimestamp } from 'lightweight-charts'
import { chartClockToUtc, utcToChartClock, type ChartClockScope } from '../../appearance/time-display/chart-clock'
import { drawingCoordinates, type DrawingTimeline } from '../chart-drawings/drawing-coordinates'
import { timeframeToSeconds } from '../chart-drawings/position-drawing-geometry'
import type { ChartTimeframe } from '../contracts/ChartTimeframe'
import { forexSessionColors, forexSessionDay, forexSessionDayStart, forexSessionNames, forexSessions, type ForexSessionName } from './forex-sessions'

type SessionBreak = { utc: number; session: ForexSessionName }
type BreakColors = Partial<Record<ForexSessionName, string>>

export function createSessionBreaks(chart: IChartApi, series: ISeriesApi<'Candlestick', Time>, horizon: () => number | undefined) {
  let timeline: DrawingTimeline = []
  let timeframe: ChartTimeframe | undefined
  let clock: ChartClockScope
  let replayEnd: number | null = null
  let sessions = forexSessionNames
  let colors: BreakColors | undefined
  let refresh: (() => void) | undefined
  const days = new Map<number, SessionBreak[]>()
  let visibleBreaks: { from: number; to: number; clock: ChartClockScope; times: (SessionBreak & { chart: UTCTimestamp })[] } | undefined
  function breaks(day: number) {
    let values = days.get(day)
    if (!values) {
      values = forexSessions(day).sessions.flatMap(({ name, windows }) =>
        windows.flatMap(window => [window.open, window.close])
          .filter(time => time >= day && time < day + forexSessionDay)
          .map(utc => ({ utc, session: name })))
      days.set(day, values)
      if (days.size > 512) days.delete(days.keys().next().value!)
    }
    return values
  }
  function breaksInRange(from: number, to: number) {
    if (visibleBreaks?.from === from && visibleBreaks.to === to && visibleBreaks.clock === clock) return visibleBreaks.times
    const times: NonNullable<typeof visibleBreaks>['times'] = []
    for (let day = forexSessionDayStart(from); day <= to; day += forexSessionDay) {
      for (const boundary of breaks(day)) {
        const { utc } = boundary
        if (utc < from || utc > to) continue
        const at = utcToChartClock(utc, clock)
        if (at !== null) times.push({ ...boundary, chart: (at / 1000) as UTCTimestamp })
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
        const elapsed = new Map<number, Set<string>>(), upcoming = new Map<number, Set<string>>()
        for (const time of breaksInRange(from, to)) {
          if (!sessions.includes(time.session)) continue
          const x = coordinates.timeToX(time.chart)
          if (x === null || x < 0 || x > mediaSize.width) continue
          const positions = time.utc < elapsedThrough ? elapsed : upcoming
          const pixel = Math.round(x) + 0.5
          const atPixel = positions.get(pixel) ?? new Set<string>()
          atPixel.add(colors?.[time.session] ?? forexSessionColors[time.session])
          positions.set(pixel, atPixel)
        }
        if (!elapsed.size && !upcoming.size) return
        context.save()
        context.lineWidth = 1
        for (const [index, positions] of [elapsed, upcoming].entries()) {
          if (!positions.size) continue
          context.globalAlpha = index ? 0.85 : 0.65
          context.setLineDash(index ? [4, 4] : [])
          const byColor = new Map<string, number[]>()
          for (const [pixel, atPixel] of positions) {
            let x = pixel - (atPixel.size - 1) / 2
            for (const color of atPixel) {
              const lines = byColor.get(color) ?? []
              lines.push(x++)
              byColor.set(color, lines)
            }
          }
          for (const [color, lines] of byColor) {
            context.strokeStyle = color
            context.beginPath()
            for (const x of lines) {
              context.moveTo(x, 0)
              context.lineTo(x, mediaSize.height)
            }
            context.stroke()
          }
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
      selectedSessions: readonly ForexSessionName[] = forexSessionNames, selectedColors?: BreakColors) {
      timeline = bars
      timeframe = frame
      clock = scope
      replayEnd = end
      sessions = selectedSessions
      colors = selectedColors
      refresh?.()
    },
    destroy() { series.detachPrimitive(primitive) },
  }
}
