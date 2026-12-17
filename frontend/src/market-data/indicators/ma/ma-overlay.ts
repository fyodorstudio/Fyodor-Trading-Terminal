import { LineSeries, LineType, type IChartApi, type ISeriesApi, type LineData, type Time, type UTCTimestamp } from 'lightweight-charts'
import { timeframeToSeconds } from '../../chart-drawings/position-drawing-geometry'
import type { OhlcBar } from '../../contracts/OhlcBar'
import { candleIndex } from '../../mt5-feed/market-snapshots'
import { createMaCalculator } from './ma-calculation'
import type { MaLine, MaPreferences } from './ma-preferences'
import type { MaHistoryRows } from './use-ma-history'

type Projection = { rows: MaHistoryRows; cutoff: number; from: number; through: number; chartStep: number }
type SourcePoints = ReturnType<ReturnType<typeof createMaCalculator>['sync']>['points']
const emptyBars: OhlcBar[] = []

function projectClosedMa(points: SourcePoints, bars: OhlcBar[], sourceStep: number, window: Projection, availableThrough: number) {
  const first = candleIndex(bars, window.from)
  const end = candleIndex(bars, window.through)
  if (!points.length || first >= end) return []
  // A point uses the last source candle closed by the end of its chart candle.
  const cutoff = Math.min(window.cutoff, availableThrough)
  let sourceIndex = candleIndex(points, Math.min(cutoff, bars[first].time + window.chartStep) - sourceStep) - 1
  const projected: LineData<UTCTimestamp>[] = []
  for (let i = first; i < end; i++) {
    const time = bars[i].time
    const through = Math.min(time + window.chartStep, cutoff)
    while (sourceIndex + 1 < points.length && points[sourceIndex + 1].time + sourceStep <= through) sourceIndex++
    const point = points[sourceIndex]
    if (point && 'value' in point) projected.push({ time, value: point.value })
  }
  return projected
}

export function createMaOverlay(chart: IChartApi) {
  const entries = new Map<number, {
    series: ISeriesApi<'Line', Time>
    style: Pick<MaLine, 'color' | 'lineWidth'>
    lineType: LineType
    calculator: ReturnType<typeof createMaCalculator>
    projected?: LineData<UTCTimestamp>[]
  }>()
  return {
    sync(bars: OhlcBar[], preferences: MaPreferences | undefined, scope: string, projection?: Projection) {
      const lines = preferences?.enabled ? preferences.lines : []
      const ids = new Set(lines.map(line => line.id))
      for (const [id, entry] of entries) {
        if (ids.has(id)) continue
        chart.removeSeries(entry.series)
        entries.delete(id)
      }
      for (const line of lines) {
        const { color, lineWidth, timeframe } = line
        const step = timeframeToSeconds(timeframe)
        const lineType = timeframe && projection && step > projection.chartStep ? LineType.WithSteps : LineType.Simple
        let entry = entries.get(line.id)
        if (!entry) {
          const series = chart.panes()[0].addSeries(LineSeries, {
            color, lineWidth, lineType, priceScaleId: 'right',
            priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
          })
          entry = { series, style: line, lineType, calculator: createMaCalculator() }
          entries.set(line.id, entry)
        } else if (entry.style.color !== color || entry.style.lineWidth !== lineWidth || entry.lineType !== lineType) {
          entry.series.applyOptions({ color, lineWidth, lineType })
          entry.style = line
          entry.lineType = lineType
        }
        if (timeframe) {
          const history = projection?.rows[timeframe]
          const { points } = entry.calculator.sync(history?.bars ?? emptyBars, line, `${scope}:${timeframe}`)
          const projected = history && projection ? projectClosedMa(points, bars, step, projection, history.through) : []
          const previous = entry.projected
          if (previous?.length !== projected.length ||
            projected.some((point, i) => point.time !== previous[i].time || point.value !== previous[i].value)) {
            entry.series.setData(projected)
            entry.projected = projected
          }
          continue
        }
        entry.projected = undefined
        const { points, from, replace } = entry.calculator.sync(bars, line, `${scope}:chart`)
        if (replace) entry.series.setData(points)
        else for (let i = from; i < points.length; i++) entry.series.update(points[i])
      }
    },
    clearData() {
      for (const entry of entries.values()) {
        entry.series.setData([])
        entry.calculator = createMaCalculator()
        entry.projected = undefined
      }
    },
  }
}
