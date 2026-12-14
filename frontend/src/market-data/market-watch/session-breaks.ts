import type { IChartApi, IPrimitivePaneRenderer, ISeriesApi, ISeriesPrimitive, Time, UTCTimestamp } from 'lightweight-charts'
import { chartClockToUtc, utcToChartClock, type ChartClockScope } from '../../appearance/time-display/chart-clock'
import { drawingCoordinates, type DrawingTimeline } from '../chart-drawings/drawing-coordinates'
import { timeframeToSeconds } from '../chart-drawings/position-drawing-geometry'
import type { ChartTimeframe } from '../contracts/ChartTimeframe'
import { forexSessionColors, forexSessionDay, forexSessionDayStart, forexSessionNames, forexSessions, type ForexSessionName } from './forex-sessions'

type SessionBreak = { utc: number; session: ForexSessionName; closing: boolean }
type BreakColors = Partial<Record<ForexSessionName, string>>

export function createSessionBreaks(chart: IChartApi, series: ISeriesApi<'Candlestick', Time>, horizon: () => number | undefined) {
  let timeline: DrawingTimeline = []
  let timeframe: ChartTimeframe | undefined
  let clock: ChartClockScope
  let sessions = forexSessionNames
  let colors: BreakColors | undefined
  let refresh: (() => void) | undefined
  const days = new Map<number, SessionBreak[]>()
  let visibleBreaks: { from: number; to: number; clock: ChartClockScope; times: (SessionBreak & { chart: UTCTimestamp })[] } | undefined
  function breaks(day: number) {
    let values = days.get(day)
    if (!values) {
      values = forexSessions(day).sessions.flatMap(({ name, windows }) =>
        windows.flatMap(({ open, close }) => [
          { utc: open, session: name, closing: false }, { utc: close, session: name, closing: true },
        ]).filter(({ utc, closing }) => closing
          ? utc > day && utc <= day + forexSessionDay
          : utc >= day && utc < day + forexSessionDay))
      days.set(day, values)
      if (days.size > 512) days.delete(days.keys().next().value!)
    }
    return values
  }
  function breaksInRange(from: number, to: number) {
    if (visibleBreaks?.from === from && visibleBreaks.to === to && visibleBreaks.clock === clock) return visibleBreaks.times
    const times: NonNullable<typeof visibleBreaks>['times'] = []
    for (let day = forexSessionDayStart(from - 1); day <= to; day += forexSessionDay) {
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
      const coordinates = drawingCoordinates(chart, series, timeline, timeframe)
      target.useMediaCoordinateSpace(({ context, mediaSize }) => {
        const positions = new Map<number, Map<string, { color: string; closing: boolean }>>()
        for (const time of breaksInRange(from, to)) {
          if (!sessions.includes(time.session)) continue
          const x = coordinates.timeToX(time.chart)
          if (x === null || x < 0 || x > mediaSize.width) continue
          const pixel = Math.round(x) + 0.5
          const color = colors?.[time.session] ?? forexSessionColors[time.session]
          const atPixel = positions.get(pixel) ?? new Map()
          atPixel.set(`${time.closing}/${color}`, { color, closing: time.closing })
          positions.set(pixel, atPixel)
        }
        if (!positions.size) return
        const opens = new Map<string, number[]>(), closes = new Map<string, number[]>()
        for (const [pixel, atPixel] of positions) {
          let x = pixel - (atPixel.size - 1) / 2
          for (const { color, closing } of atPixel.values()) {
            const group = closing ? closes : opens
            const lines = group.get(color) ?? []
            lines.push(x++)
            group.set(color, lines)
          }
        }
        context.save()
        context.lineWidth = 1
        context.globalAlpha = 0.8
        for (const [index, byColor] of [opens, closes].entries()) {
          context.setLineDash(index ? [4, 4] : [])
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
    update(bars: DrawingTimeline, frame: ChartTimeframe | undefined, scope: ChartClockScope,
      selectedSessions: readonly ForexSessionName[] = forexSessionNames, selectedColors?: BreakColors) {
      timeline = bars
      timeframe = frame
      clock = scope
      sessions = selectedSessions
      colors = selectedColors
      refresh?.()
    },
    destroy() { series.detachPrimitive(primitive) },
  }
}
