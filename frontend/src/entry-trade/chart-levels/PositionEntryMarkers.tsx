import { useEffect, useRef } from 'react'
import { createSeriesMarkers, type IChartApi, type ISeriesApi, type ISeriesMarkersPluginApi, type MouseEventParams, type Time } from 'lightweight-charts'
import type { OhlcBar } from '../../market-data/contracts/OhlcBar'
import type { Position } from '../dock/use-mt5-trading'
import { positionEntryMarkers } from './position-entry-candle'

export function PositionEntryMarkers({ chart, series, positions, bars, step, onToggle }: {
  chart?: IChartApi; series: ISeriesApi<'Candlestick', Time>; positions: readonly Position[]; bars: OhlcBar[]; step: number
  onToggle?: (position: Position) => void
}) {
  const markers = useRef<ISeriesMarkersPluginApi<Time> | null>(null)
  useEffect(() => {
    const plugin = createSeriesMarkers(series, [], { autoScale: false, zOrder: 'top' })
    markers.current = plugin
    return () => { plugin.detach(); markers.current = null }
  }, [series])
  useEffect(() => {
    markers.current?.setMarkers(positionEntryMarkers(positions, bars, step))
  }, [series, positions, bars, step])
  useEffect(() => {
    if (!chart || !onToggle) return
    const click = ({ hoveredInfo, hoveredObjectId }: MouseEventParams<Time>) => {
      if (hoveredInfo?.series && hoveredInfo.series !== series) return
      const id = hoveredInfo?.objectId ?? hoveredObjectId
      const position = positions.find(row => row.ticket === id)
      if (position) onToggle(position)
    }
    chart.subscribeClick(click)
    return () => chart.unsubscribeClick(click)
  }, [chart, onToggle, positions, series])
  return null
}
