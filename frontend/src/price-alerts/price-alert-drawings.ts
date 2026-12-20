import type { ChartDrawingPoint, ChartDrawingRecord } from '../market-data/chart-drawings/chart-drawing-record'
import type { ChartTimeframe } from '../market-data/contracts/ChartTimeframe'
import type { PriceAlert } from './price-alert-store'
import type { TrendAlertScale } from './trend-alert-scale'

export function priceAlertDrawings(alerts: PriceAlert[], symbol: string, timeframe: ChartTimeframe,
  preview?: { id: string; points: ChartDrawingPoint[]; scale?: TrendAlertScale } | null) {
  return alerts.flatMap((alert): ChartDrawingRecord[] => {
    if (alert.symbol !== symbol) return []
    const draft = preview?.id === alert.id && alert.status !== 'triggered' ? preview : null
    if (alert.zone) return [{ id: alert.id, tool: 'zone-price-alert', symbol, timeframe: alert.zone.timeframe,
      points: draft?.points ?? [...alert.zone.points], createdAt: alert.createdAt, text: alert.name || 'Zone Alert', alertStatus: alert.status }]
    if (!alert.trend) return []
    const label = alert.label === 'supply' ? 'Supply' : alert.label === 'demand' ? 'Demand' : ''
    const text = [alert.name || 'Trend Price Alert', label].filter(Boolean).join(' · ')
    return [{ id: alert.id, tool: 'trend-price-alert', symbol, timeframe: alert.trendScale?.timeframe ?? timeframe,
      points: draft?.points ?? [...alert.trend], trendScale: draft?.scale ?? alert.trendScale, ...(alert.trendRay ? { trendRay: true } : {}),
      createdAt: alert.createdAt, text, alertStatus: alert.status }]
  })
}
