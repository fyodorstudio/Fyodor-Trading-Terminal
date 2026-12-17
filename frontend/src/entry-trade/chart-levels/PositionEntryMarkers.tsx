import { useRef } from 'react'
import type { IChartApi, ISeriesApi, Time, UTCTimestamp } from 'lightweight-charts'
import { useDrawingViewport } from '../../market-data/chart-drawings/useDrawingViewport'
import type { OhlcBar } from '../../market-data/contracts/OhlcBar'
import type { Position } from '../dock/use-mt5-trading'
import { positionEntryCandle } from './position-entry-candle'
import './trade-level-handles.css'

type CaptionBounds = { left: number; right: number; top: number; bottom: number }
const captionHeight = 16

function placeCaption(placed: CaptionBounds[], x: number, y: number, buy: boolean, text: string, width: number, height: number) {
  const halfWidth = Math.min(width / 2, Math.max(12, text.length * 3.5))
  const center = Math.max(halfWidth, Math.min(width - halfWidth, x))
  const left = center - halfWidth, right = center + halfWidth
  const nearby = placed.filter(item => item.left < right && item.right > left)
  const arrowTop = y - (buy ? 3 : 18), arrowBottom = y + (buy ? 18 : 3)
  const preferredTop = buy ? arrowBottom : arrowTop - captionHeight - 1
  const top = [preferredTop, arrowBottom, arrowTop - captionHeight,
    ...nearby.flatMap(item => [item.top - captionHeight - 3, item.bottom + 3])]
    .filter(candidate => candidate >= 0 && candidate + captionHeight <= height)
    .sort((a, b) => Math.abs(a - preferredTop) - Math.abs(b - preferredTop))
    .find(candidate => (candidate >= arrowBottom || candidate + captionHeight <= arrowTop) &&
      nearby.every(item => candidate >= item.bottom || candidate + captionHeight <= item.top))
  if (top === undefined) return
  const bounds = { left, right, top, bottom: top + captionHeight }
  placed.push(bounds)
  return { ...bounds, center, shifted: Math.abs(center - x) > 1 || Math.abs(top - preferredTop) > 1 }
}

export function PositionEntryMarkers({ chart, series, positions, bars, step, expanded, onToggle }: {
  chart: IChartApi; series: ISeriesApi<'Candlestick', Time>; positions: readonly Position[]; bars: OhlcBar[]; step: number
  expanded: ReadonlySet<string>
  onToggle?: (position: Position) => void
}) {
  const overlay = useRef<SVGSVGElement>(null)
  const { width, height } = useDrawingViewport(chart, series, overlay)
  const scale = chart.timeScale()
  const placed: CaptionBounds[] = []

  return <svg ref={overlay} className="live-position-markers" width={width} height={height} aria-label="Trade Entry positions">
    {positions.map(position => {
      const bar = positionEntryCandle(bars, position.time, step)
      if (!bar) return null
      const x = scale.timeToCoordinate(bar.time as UTCTimestamp)
      const y = series.priceToCoordinate(position.entry)
      if (x === null || x < 0 || x >= width || y === null || !Number.isFinite(y) || y < 0 || y > height) return null
      const buy = position.side === 'buy'
      const side = buy ? 'Long' : 'Short'
      const caption = `${side} ${position.entry.toFixed(position.digits)}`
      const label = placeCaption(placed, x, y, buy, caption, width, height)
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
        {label?.shifted &&
          <line className="live-position-caption-line" x1={0} y1={0} x2={label.center - x}
            y2={(label.top >= y ? label.top : label.bottom) - y} />}
        <path className="live-position-arrow" transform={buy ? undefined : 'rotate(180)'} d="M 0 0 L 8 9 H 3.5 V 18 H -3.5 V 9 H -8 Z" />
        <circle className="live-position-entry-point" r={2} />
        {label && <>
          <rect className="live-position-entry-hit" x={label.left - x} y={label.top - y}
            width={label.right - label.left} height={captionHeight} rx={3} />
          <text x={label.center - x} y={label.top - y + 12} textAnchor="middle" aria-hidden="true">{caption}</text>
        </>}
      </g>
    })}
  </svg>
}
