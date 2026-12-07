import type { IChartApi, IPrimitivePaneRenderer, ISeriesApi, ISeriesPrimitive, Time } from 'lightweight-charts'
import type { ColorTheme } from '../../../appearance/color-theme/color-theme-preference'
import type { OhlcBar } from '../../contracts/OhlcBar'
import { changedRecentBarStart } from '../../mt5-feed/market-snapshots'
import { calculatePctl } from './pctl-calculation'

export function createPctlOverlay(chart: IChartApi, series: ISeriesApi<'Candlestick', Time>) {
  const scale = chart.timeScale()
  let bands: ReturnType<typeof calculatePctl> = []
  let previous: OhlcBar[] = []
  let previousStrength: number | undefined
  let previousPrecision: number | undefined
  let previousReplay = false
  let previousTheme: ColorTheme | undefined
  let requestUpdate: (() => void) | undefined

  const renderer: IPrimitivePaneRenderer = {
    draw(target) {
      const range = scale.getVisibleRange()
      if (!range || !bands.length) return
      const from = Number(range.from), to = Number(range.to)
      target.useMediaCoordinateSpace(({ context }) => {
        context.save()
        context.strokeStyle = context.fillStyle = previousTheme === 'light' ? '#5368e8' : '#7182ff'
        context.lineWidth = 1
        for (const band of bands) {
          if (band.to < from || band.from > to) continue
          const x1 = scale.timeToCoordinate(band.from), x2 = scale.timeToCoordinate(band.to)
          const top1 = series.priceToCoordinate(band.fromPrice + band.halfWidth)
          const bottom1 = series.priceToCoordinate(band.fromPrice - band.halfWidth)
          const top2 = series.priceToCoordinate(band.toPrice + band.halfWidth)
          const bottom2 = series.priceToCoordinate(band.toPrice - band.halfWidth)
          if (x1 === null || x2 === null || top1 === null || top2 === null || bottom1 === null || bottom2 === null) continue
          context.beginPath()
          context.moveTo(x1, top1)
          context.lineTo(x2, top2)
          context.lineTo(x2, bottom2)
          context.lineTo(x1, bottom1)
          context.closePath()
          context.globalAlpha = 0.10
          context.fill()
          context.globalAlpha = 0.85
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
    sync(bars: OhlcBar[], strength: number, precision: number, replaying: boolean, theme: ColorTheme) {
      const liveTick = !replaying && bars.length === previous.length &&
        changedRecentBarStart(bars, previous) === bars.length - 1
      const changed = (bars !== previous && !liveTick) || strength !== previousStrength ||
        precision !== previousPrecision || replaying !== previousReplay
      if (changed) bands = calculatePctl(bars, strength, 10 ** -precision, replaying)
      previous = bars
      previousStrength = strength
      previousPrecision = precision
      previousReplay = replaying
      if (changed || theme !== previousTheme) {
        previousTheme = theme
        requestUpdate?.()
      }
    },
    destroy() { series.detachPrimitive(primitive) },
  }
}
