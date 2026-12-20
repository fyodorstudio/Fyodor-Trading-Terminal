import type { ChartDrawingPoint } from '../market-data/chart-drawings/chart-drawing-record'
import { chartTimeframes, type ChartTimeframe } from '../market-data/contracts/ChartTimeframe'
import { trendAlertPoints } from './trend-alert'

export type ZoneAlert = { timeframe: ChartTimeframe; points: readonly [ChartDrawingPoint, ChartDrawingPoint] }

export function createZoneAlert(points: readonly ChartDrawingPoint[], timeframe: ChartTimeframe, precision: number): ZoneAlert | undefined {
  const ordered = trendAlertPoints(points)
  if (!ordered) return
  const rounded = ordered.map(point => ({ ...point, price: Number(point.price.toFixed(precision)) }))
  if (!validZonePoints(rounded)) return
  return { timeframe, points: rounded }
}

function validZonePoints(points: ChartDrawingPoint[]): points is [ChartDrawingPoint, ChartDrawingPoint] {
  const ordered = trendAlertPoints(points)
  return !!ordered && ordered[0] === points[0] && ordered[0].price !== ordered[1].price
}

export function validZoneAlert(zone: ZoneAlert) {
  return !!zone && chartTimeframes.includes(zone.timeframe) && Array.isArray(zone.points) && validZonePoints(zone.points)
}

export function zonePriceBounds(zone: ZoneAlert) {
  const [first, second] = zone.points
  return [Math.min(first.price, second.price), Math.max(first.price, second.price)] as const
}

export function zoneContainsPrice(zone: ZoneAlert, bid: number) {
  const [low, high] = zonePriceBounds(zone)
  return bid >= low && bid <= high
}
