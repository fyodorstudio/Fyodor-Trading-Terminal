import { useRef, useState } from 'react'
import type { IChartApi, ISeriesApi, Time, UTCTimestamp } from 'lightweight-charts'
import { useDrawingViewport } from '../market-data/chart-drawings/useDrawingViewport'
import type { BacktestTrade } from './market-structure-backtest'
import './backtest.css'

export function BacktestChartLayer({ chartApi, seriesApi, trades, through, precision }: {
  chartApi: IChartApi; seriesApi: ISeriesApi<'Candlestick', Time>; trades: BacktestTrade[]; through: number; precision: number
}) {
  const overlay = useRef<SVGSVGElement>(null)
  const { width, height } = useDrawingViewport(chartApi, seriesApi, overlay)
  const [shown, setShown] = useState<ReadonlySet<number>>(() => new Set())
  const scale = chartApi.timeScale()
  const xAt = (time: number) => scale.timeToCoordinate(time as UTCTimestamp)

  function toggle(time: number) {
    setShown(current => {
      const next = new Set(current)
      if (next.has(time)) next.delete(time)
      else next.add(time)
      return next
    })
  }

  return <svg ref={overlay} className="backtest-chart-layer" width={width} height={height} aria-label="Backtest chart trades">
    {trades.map(({ entry, side, stop, exit }) => {
      const x = xAt(entry.time)
      const y = seriesApi.priceToCoordinate(entry.price)
      if (x === null || y === null || entry.time > through) return null
      const open = shown.has(entry.time)
      const stopY = open ? seriesApi.priceToCoordinate(stop) : null
      const end = open ? xAt(exit?.time ?? through) : null
      const markerVisible = x >= 0 && x < width && y >= 0 && y < height
      return <g key={entry.time}>
        {stopY !== null && end !== null && end >= 0 && x < width && <>
          <rect className="backtest-risk" x={x} y={Math.min(y, stopY)} width={Math.max(2, end - x)} height={Math.abs(stopY - y)} />
          <line className="backtest-stop" x1={x} y1={stopY} x2={Math.max(x + 2, end)} y2={stopY} />
          <text className="backtest-stop-label" x={Math.max(4, Math.min(x + 5, width - 95))}
            y={Math.max(12, Math.min(stopY - 5, height - 4))}>SL {stop.toFixed(precision)}</text>
        </>}
        {markerVisible && <circle className="backtest-entry-dot" data-side={side} cx={x} cy={y} r={5} role="button" tabIndex={0}
          aria-label={`${side === 'long' ? 'Long' : 'Short'} backtest entry at ${entry.price.toFixed(precision)}`}
          aria-pressed={open} onPointerDown={event => event.stopPropagation()}
          onClick={event => { event.stopPropagation(); toggle(entry.time) }}
          onKeyDown={event => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggle(entry.time) }
          }} />}
      </g>
    })}
  </svg>
}
