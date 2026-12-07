import type { ChartDrawingPoint, ChartDrawingRecord } from '../market-data/chart-drawings/chart-drawing-record'
import type { ChartTimeframe } from '../market-data/contracts/ChartTimeframe'
import type { PriceAlert } from './price-alert-store'
import type { TrendAlertScale } from './trend-alert-scale'

export function priceAlertDrawings(alerts: PriceAlert[], symbol: string, timeframe: ChartTimeframe,
  preview?: { id: string; points: ChartDrawingPoint[]; scale?: TrendAlertScale } | null) {
  return alerts.flatMap((alert): ChartDrawingRecord[] => {
    if (alert.symbol !== symbol || !alert.trend) return []
    const label = alert.label === 'supply' ? 'Supply' : alert.label === 'demand' ? 'Demand' : ''
    const text = [alert.name || 'Trend Price Alert', label].filter(Boolean).join(' · ')
    const draft = preview?.id === alert.id && alert.status !== 'triggered' ? preview : null
    return [{ id: alert.id, tool: 'trend-price-alert', symbol, timeframe: alert.trendScale?.timeframe ?? timeframe,
      points: draft?.points ?? [...alert.trend], trendScale: draft?.scale ?? alert.trendScale, ...(alert.trendRay ? { trendRay: true } : {}),
      createdAt: alert.createdAt, text, alertStatus: alert.status }]
  })
}
