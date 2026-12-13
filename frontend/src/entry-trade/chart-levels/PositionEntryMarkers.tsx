import { useEffect, useRef } from 'react'
import { createSeriesMarkers, type ISeriesApi, type ISeriesMarkersPluginApi, type Time } from 'lightweight-charts'
import type { OhlcBar } from '../../market-data/contracts/OhlcBar'
import type { Position } from '../dock/use-mt5-trading'
import { positionEntryMarkers } from './position-entry-candle'

export function PositionEntryMarkers({ series, positions, bars, step }: {
  series: ISeriesApi<'Candlestick', Time>; positions: readonly Position[]; bars: OhlcBar[]; step: number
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
  return null
}
