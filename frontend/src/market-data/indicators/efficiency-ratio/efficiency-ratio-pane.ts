import type { IChartApi } from 'lightweight-charts'
import { createLineIndicatorPane } from '../line-indicator-pane'
import { createEfficiencyRatioCalculator } from './efficiency-ratio-calculation'

export function createEfficiencyRatioPane(chart: IChartApi) {
  return createLineIndicatorPane(chart, {
    label: 'Efficiency Ratio',
    title: length => `ER ${length}`,
    warmupCandles: length => length + 1,
    calculate: createEfficiencyRatioCalculator().sync,
    priceRange: { minValue: 0, maxValue: 1 },
  })
}
