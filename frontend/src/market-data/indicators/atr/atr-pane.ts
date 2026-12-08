import type { IChartApi } from 'lightweight-charts'
import { createLineIndicatorPane } from '../line-indicator-pane'
import { createAtrCalculator } from './atr-calculation'

export function createAtrPane(chart: IChartApi) {
  const calculator = createAtrCalculator()
  return createLineIndicatorPane(chart, {
    label: 'ATR',
    title: length => `ATR ${length} RMA`,
    warmupCandles: length => length,
    calculate(bars, length, scope) {
      const { atr: points, ...update } = calculator.sync(bars, length, scope)
      return { points, ...update }
    },
  })
}
