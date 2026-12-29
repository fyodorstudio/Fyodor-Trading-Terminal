import { useLayoutEffect, useMemo, useRef } from 'react'
import type { IChartApi, IPriceLine, ISeriesApi, PriceLineOptions, Time } from 'lightweight-charts'
import type { LinePriceAlert, PriceAlert } from './price-alert-store'
import { PriceAlertHandles } from './PriceAlertHandles'

export function PriceAlertLines({ chartApi, seriesApi, alerts, symbol, dragEnabled, onPriceChange, onDragChange, onDeleteAlert, selectedAlertId }: {
  chartApi: IChartApi; seriesApi: ISeriesApi<'Candlestick', Time>; alerts: PriceAlert[]; symbol: string
  dragEnabled: boolean; onPriceChange: (id: string, price: number) => void; onDragChange: (id: string | null) => void
  onDeleteAlert: (id: string) => void
  selectedAlertId: string | null
}) {
  const lines = useRef(new Map<string, IPriceLine>())
  const applied = useRef(new Map<string, Pick<PriceLineOptions, 'price' | 'color' | 'lineWidth'>>())
  const visible = useMemo(() => alerts.filter((alert): alert is LinePriceAlert => alert.symbol === symbol && !alert.ma && !alert.trend && !alert.zone), [alerts, symbol])
  useLayoutEffect(() => {
    const current = lines.current
    const options = applied.current
    return () => { for (const line of current.values()) seriesApi.removePriceLine(line); current.clear(); options.clear() }
  }, [seriesApi])
  useLayoutEffect(() => {
    const ids = new Set(visible.map(alert => alert.id))
    for (const [id, line] of lines.current) {
      if (!ids.has(id)) { seriesApi.removePriceLine(line); lines.current.delete(id); applied.current.delete(id) }
    }
    for (const alert of visible) {
      const selected = alert.id === selectedAlertId
      const options = { price: alert.price, color: alert.status === 'triggered' ? '#9333ea' : selected ? '#0891b2' : alert.status === 'armed' ? '#b45309' : '#4f46e5',
        lineWidth: selected ? 3 as const : 2 as const, lineStyle: 2, axisLabelVisible: true, title: '' }
      const existing = lines.current.get(alert.id)
      const last = applied.current.get(alert.id)
      if (existing) {
        if (last?.price === options.price && last.color === options.color && last.lineWidth === options.lineWidth) continue
        existing.applyOptions(options)
      }
      else lines.current.set(alert.id, seriesApi.createPriceLine(options))
      applied.current.set(alert.id, options)
    }
  }, [seriesApi, visible, selectedAlertId])
  return visible.length && dragEnabled ? <PriceAlertHandles chartApi={chartApi} seriesApi={seriesApi} alerts={visible}
    lines={lines} onPriceChange={onPriceChange} onDragChange={onDragChange} onDeleteAlert={onDeleteAlert} /> : null
}
