import { LineSeries, type IChartApi, type ISeriesApi, type Time } from 'lightweight-charts'
import type { OhlcBar } from '../../contracts/OhlcBar'
import { createMaCalculator } from './ma-calculation'
import type { MaPreferences } from './ma-preferences'

export function createMaOverlay(chart: IChartApi) {
  const entries = new Map<number, { series: ISeriesApi<'Line', Time>; color: string; calculator: ReturnType<typeof createMaCalculator> }>()
  return {
    sync(bars: OhlcBar[], preferences: MaPreferences | undefined, scope: string) {
      const lines = preferences?.enabled ? preferences.lines : []
      const ids = new Set(lines.map(line => line.id))
      for (const [id, entry] of entries) {
        if (ids.has(id)) continue
        chart.removeSeries(entry.series)
        entries.delete(id)
      }
      for (const line of lines) {
        let entry = entries.get(line.id)
        if (!entry) {
          const series = chart.panes()[0].addSeries(LineSeries, {
            color: line.color, lineWidth: 1, priceScaleId: 'right',
            priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
          })
          entry = { series, color: line.color, calculator: createMaCalculator() }
          entries.set(line.id, entry)
        } else if (entry.color !== line.color) {
          entry.series.applyOptions({ color: line.color })
          entry.color = line.color
        }
        const { points, from, replace } = entry.calculator.sync(bars, line, scope)
        if (replace) entry.series.setData(points)
        else for (let i = from; i < points.length; i++) entry.series.update(points[i])
      }
    },
    clearData() {
      for (const entry of entries.values()) {
        entry.series.setData([])
        entry.calculator = createMaCalculator()
      }
    },
  }
}
