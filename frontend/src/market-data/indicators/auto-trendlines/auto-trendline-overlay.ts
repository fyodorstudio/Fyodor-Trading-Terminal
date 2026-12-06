import type { IChartApi, IPrimitivePaneRenderer, ISeriesApi, ISeriesPrimitive, Time } from 'lightweight-charts'
import type { OhlcBar } from '../../contracts/OhlcBar'
import { createAutoTrendlineCalculator } from './auto-trendline-calculation'
import { defaultAutoTrendlinePreferences, type AutoTrendlinePreferences } from './auto-trendline-preferences'

export function createAutoTrendlineOverlay(chart: IChartApi, series: ISeriesApi<'Candlestick', Time>) {
  const scale = chart.timeScale()
  const calculator = createAutoTrendlineCalculator()
  let lines: ReturnType<typeof calculator.sync> = { support: undefined, resistance: undefined }
  let style = defaultAutoTrendlinePreferences.style
  let requestUpdate: (() => void) | undefined

  const renderer: IPrimitivePaneRenderer = {
    draw(target) {
      target.useMediaCoordinateSpace(({ context, mediaSize }) => {
        context.save()
        context.lineWidth = style.width
        context.setLineDash(style.dashed ? [8, 4] : [])
        for (const side of ['support', 'resistance'] as const) {
          const line = lines[side]
          if (!line) continue
          const x1 = scale.timeToCoordinate(line.from)
          const x2 = scale.timeToCoordinate(line.to)
          if (x1 === null || x2 === null || x2 < 0 || x1 > mediaSize.width) continue
          const y1 = series.priceToCoordinate(line.fromPrice)
          const y2 = series.priceToCoordinate(line.toPrice)
          if (y1 === null || y2 === null) continue
          context.strokeStyle = side === 'support' ? style.supportColor : style.resistanceColor
          context.beginPath()
          context.moveTo(x1, y1)
          context.lineTo(x2, y2)
          context.stroke()
        }
        context.restore()
      })
    },
  }
  const views = [{ renderer: () => renderer }]
  const primitive: ISeriesPrimitive<Time> = {
    paneViews: () => views,
    attached: params => { requestUpdate = params.requestUpdate },
  }
  series.attachPrimitive(primitive)

  return {
    sync(bars: OhlcBar[], preferences: AutoTrendlinePreferences, replaying: boolean) {
      lines = calculator.sync(bars, preferences.input, replaying)
      style = preferences.style
      requestUpdate?.()
    },
    destroy() { series.detachPrimitive(primitive) },
  }
}
