import { useRef } from 'react'
import type { IChartApi, ISeriesApi, Time, UTCTimestamp } from 'lightweight-charts'
import { useDrawingViewport } from '../../market-data/chart-drawings/useDrawingViewport'
import type { OhlcBar } from '../../market-data/contracts/OhlcBar'
import type { Position } from '../dock/use-mt5-trading'
import { positionEntryCandle } from './position-entry-candle'
import './trade-level-handles.css'

export function PositionEntryMarkers({ chart, series, positions, bars, step, expanded, onToggle }: {
  chart: IChartApi; series: ISeriesApi<'Candlestick', Time>; positions: readonly Position[]; bars: OhlcBar[]; step: number
  expanded: ReadonlySet<string>
  onToggle?: (position: Position) => void
}) {
  const overlay = useRef<SVGSVGElement>(null)
  const { width, height } = useDrawingViewport(chart, series, overlay)
  const scale = chart.timeScale()
  const placed: { left: number; right: number; top: number; bottom: number }[] = []

  return <svg ref={overlay} className="live-position-markers" width={width} height={height} aria-label="Trade Entry positions">
    {positions.map(position => {
      const bar = positionEntryCandle(bars, position.time, step)
      if (!bar) return null
      const x = scale.timeToCoordinate(bar.time as UTCTimestamp)
      const high = series.priceToCoordinate(bar.high), low = series.priceToCoordinate(bar.low)
      if (x === null || x < 0 || x >= width || high === null || low === null) return null
      const buy = position.side === 'buy'
      const side = buy ? 'Long' : 'Short'
      const direction = buy ? 1 : -1
      const edge = buy ? Math.max(high, low) : Math.min(high, low)
      const caption = `${side} ${position.entry.toFixed(position.digits)}`
      const halfWidth = Math.max(12, caption.length * 3.5)
      const hitTop = buy ? -3 : -35
      const hitHeight = 38
      let y = edge + direction * 5
      const bounds = { left: x - halfWidth, right: x + halfWidth, top: y + hitTop, bottom: y + hitTop + hitHeight }
      // Offset overlapping targets vertically so nearby fills keep their own click area and candle alignment.
      while (bounds.bottom >= 0 && bounds.top <= height && placed.some(item =>
        item.left < bounds.right && item.right > bounds.left && item.top < bounds.bottom && item.bottom > bounds.top)) {
        const offset = direction * (hitHeight + 2)
        y += offset
        bounds.top += offset
        bounds.bottom += offset
      }
      if (bounds.bottom < 0 || bounds.top > height) return null
      placed.push(bounds)
      return <g key={position.ticket} className="live-position-entry" data-side={position.side}
        transform={`translate(${x} ${y})`} role={onToggle ? 'button' : 'img'} tabIndex={onToggle ? 0 : undefined}
        aria-label={`${side} ${position.symbol} entry at ${position.entry.toFixed(position.digits)}, position #${position.ticket}`}
        aria-pressed={onToggle ? expanded.has(position.ticket) : undefined}
        onPointerDown={onToggle ? event => event.stopPropagation() : undefined}
        onClick={onToggle ? event => { event.stopPropagation(); onToggle(position) } : undefined}
        onKeyDown={onToggle ? event => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          event.stopPropagation()
          onToggle(position)
        } : undefined}>
        <rect className="live-position-entry-hit" x={-halfWidth} y={hitTop} width={halfWidth * 2} height={hitHeight} rx={3} />
        <path className="live-position-arrow" transform={buy ? undefined : 'rotate(180)'} d="M 0 0 L 8 9 H 3.5 V 18 H -3.5 V 9 H -8 Z" />
        <text x={0} y={buy ? 30 : -23} textAnchor="middle" aria-hidden="true">{caption}</text>
      </g>
    })}
  </svg>
}
