import { useRef } from 'react'
import type { IChartApi, ISeriesApi, Time, UTCTimestamp } from 'lightweight-charts'
import { useDrawingViewport } from '../../market-data/chart-drawings/useDrawingViewport'
import type { OhlcBar } from '../../market-data/contracts/OhlcBar'
import type { Position } from '../dock/use-mt5-trading'
import { limitNames, positionNames, rowKey, type TradeEntryChartRow } from '../trade-entry/trade-entry-model'
import { tradeEntryCandle } from './trade-entry-candle'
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

export function TradeEntryMarkers({ chart, series, rows, bars, step, expanded, onToggle }: {
  chart: IChartApi; series: ISeriesApi<'Candlestick', Time>; rows: readonly TradeEntryChartRow[]; bars: OhlcBar[]; step: number
  expanded: ReadonlySet<string>
  onToggle?: (position: Position) => void
}) {
  const overlay = useRef<SVGSVGElement>(null)
  const { width, height } = useDrawingViewport(chart, series, overlay)
  const scale = chart.timeScale()
  const placed: CaptionBounds[] = []

  return <svg ref={overlay} className="live-trade-markers" width={width} height={height} aria-label="Trade Entry arrows">
    {rows.map(row => {
      const { time, entry, digits, side, symbol, ticket } = row.trade
      const bar = tradeEntryCandle(bars, time, step)
      if (!bar) return null
      const x = scale.timeToCoordinate(bar.time as UTCTimestamp)
      const y = series.priceToCoordinate(entry)
      if (x === null || x < 0 || x >= width || y === null || !Number.isFinite(y) || y < 0 || y > height) return null
      const buy = side === 'buy'
      const name = row.kind === 'closed' ? `Closed ${positionNames[side]}` : (row.kind === 'limit' ? limitNames : positionNames)[side]
      const record = row.kind === 'closed' ? `trade #${ticket}, exit #${row.trade.exit_deal}`
        : `${row.kind === 'limit' ? 'order' : 'position'} #${ticket}`
      const formattedPrice = entry.toFixed(digits)
      const caption = `${name} ${formattedPrice}`
      const label = placeCaption(placed, x, y, buy, caption, width, height)
      const toggle = row.kind === 'position' && onToggle ? () => onToggle(row.trade) : undefined
      return <g key={rowKey(row)} className="live-trade-entry" data-kind={row.kind} data-side={side}
        transform={`translate(${x} ${y})`} role={toggle ? 'button' : 'img'} tabIndex={toggle ? 0 : undefined}
        aria-label={`${name} ${symbol} entry at ${formattedPrice}, ${record}`}
        aria-pressed={toggle ? expanded.has(ticket) : undefined}
        onPointerDown={toggle ? event => event.stopPropagation() : undefined}
        onClick={toggle ? event => { event.stopPropagation(); toggle() } : undefined}
        onKeyDown={toggle ? event => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          event.stopPropagation()
          toggle()
        } : undefined}>
        {label?.shifted &&
          <line className="live-trade-caption-line" x1={0} y1={0} x2={label.center - x}
            y2={(label.top >= y ? label.top : label.bottom) - y} />}
        <path className="live-trade-arrow" transform={buy ? undefined : 'rotate(180)'} d="M 0 0 L 8 9 H 3.5 V 18 H -3.5 V 9 H -8 Z" />
        <circle className="live-trade-entry-point" r={2} />
        {label && <>
          <rect className="live-trade-entry-hit" x={label.left - x} y={label.top - y}
            width={label.right - label.left} height={captionHeight} rx={3} />
          <text x={label.center - x} y={label.top - y + 12} textAnchor="middle" aria-hidden="true">{caption}</text>
        </>}
      </g>
    })}
  </svg>
}
