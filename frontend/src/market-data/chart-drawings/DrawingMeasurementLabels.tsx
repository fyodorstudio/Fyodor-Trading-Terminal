import { useLayoutEffect, useRef, useState, type Ref } from 'react'
import type { ChartDrawingRecord } from './chart-drawing-record'
import type { ChartDrawingScreenPoint } from './chart-drawing-screen-point'
import { useDisplayClock } from '../../appearance/time-display/useDisplayClock'
import { chartClockToUtc } from '../../appearance/time-display/chart-clock'
import { formatAppTimestamp } from '../../appearance/time-display/time-display-preference'

const rangeDateFormatter = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

const singleLineHeight = 24
const twoLineHeight = 40
const tagGap = 6

function measureTagWidth(tag: SVGGElement) {
  const lengths = [...tag.querySelectorAll('text')]
    .map(line => line.getComputedTextLength?.() || (line.textContent?.length ?? 0) * 7)
  return Math.max(0, ...lengths) + 16
}

function formatPrice(price: number, precision: number) {
  return price.toLocaleString('en-US', { minimumFractionDigits: precision, maximumFractionDigits: precision })
}

function DrawingTag({ text, secondLine, width, note = false, transform, tagRef }: {
  text: string; secondLine?: string; width: number; note?: boolean; transform?: string; tagRef?: Ref<SVGGElement>
}) {
  return <g ref={tagRef} className={note ? 'drawing-note-label' : 'drawing-range-measure'} transform={transform}>
    <rect className={note ? 'drawing-note-background' : 'drawing-range-background'} width={width} height={secondLine ? twoLineHeight : singleLineHeight} rx="4" />
    <text className={note ? 'drawing-note' : 'drawing-range-label'} x="8" y="16">{text}</text>
    {secondLine && <text className="drawing-range-label" x="8" y="32">{secondLine}</text>}
  </g>
}

export function PriceNoteDrawing({ points, precision }: { points: ChartDrawingScreenPoint[]; precision: number }) {
  const first = points[0], last = points.at(-1)
  const price = last ? formatPrice(last.price, precision) : ''
  const tagRef = useRef<SVGGElement>(null)
  const [tagWidth, setTagWidth] = useState(0)
  useLayoutEffect(() => {
    if (tagRef.current) setTagWidth(measureTagWidth(tagRef.current))
  }, [price])
  if (!first || !last) return null
  return <g>
    <line className="drawing-hit-area" x1={first.x} y1={first.y} x2={last.x} y2={last.y} />
    <line className="drawing-stroke" x1={first.x} y1={first.y} x2={last.x} y2={last.y} />
    <DrawingTag text={price} width={tagWidth} transform={`translate(${last.x} ${last.y - 12})`} tagRef={tagRef} note />
    <circle className="drawing-note-dot" cx={last.x} cy={last.y} r="3" />
  </g>
}

function RangeLabels({ dates, times, duration, movement, prices, center, top, width, height }: {
  dates: string; times: string; duration: string; movement: string; prices: string
  center: number; top: number; width: number; height: number
}) {
  const rowRef = useRef<SVGGElement>(null)
  const [tagWidths, setTagWidths] = useState<number[]>([])
  useLayoutEffect(() => {
    const tags = [...(rowRef.current?.querySelectorAll<SVGGElement>('.drawing-range-measure') ?? [])]
    setTagWidths(tags.map(measureTagWidth))
  }, [dates, times, duration, movement, prices])

  const tags = [
    { name: 'dates', title: 'Date and time horizon', text: dates, secondLine: times },
    { name: 'duration', title: 'Elapsed time', text: duration },
    { name: 'pips', title: 'Price distance in pips and percentage change from the first anchor', text: movement },
    { name: 'prices', title: 'Price from the first anchor to the last anchor', text: prices },
  ]
  const rowWidth = tagWidths.reduce((total, tagWidth) => total + tagWidth, tagGap * (tags.length - 1))
  const scaleX = Math.min(1, Math.max(0, width - 4) / rowWidth)
  const fittedWidth = rowWidth * scaleX
  const x = Math.max(2, Math.min(center - fittedWidth / 2, width - fittedWidth - 2))
  const y = Math.max(2, Math.min(top - twoLineHeight - tagGap, height - twoLineHeight - 2))
  let offset = 0
  return <g ref={rowRef} className="drawing-range-labels" transform={`translate(${x} ${y}) scale(${scaleX} 1)`}>
    {tags.map(({ name, title, text, secondLine }, index) => {
      const tagWidth = tagWidths[index] ?? 0
      const transform = `translate(${offset} ${secondLine ? 0 : (twoLineHeight - singleLineHeight) / 2})`
      offset += tagWidth + tagGap
      return <g key={name} className={`drawing-range-${name}`}>
        <title>{title}</title>
        <DrawingTag text={text} secondLine={secondLine} width={tagWidth} transform={transform} />
      </g>
    })}
  </g>
}

export function DatePriceRangeDrawing({ drawing, points, precision, width, height }: {
  drawing: ChartDrawingRecord; points: ChartDrawingScreenPoint[]; precision: number; width: number; height: number
}) {
  const clock = useDisplayClock()
  const first = points[0], last = points.at(-1)
  const start = drawing.points[0], end = drawing.points.at(-1)
  if (!first || !last || !start || !end) return null
  const left = Math.min(first.x, last.x), right = Math.max(first.x, last.x)
  const top = Math.min(first.y, last.y), bottom = Math.max(first.y, last.y)
  if (right < 0 || left > width || bottom < 0 || top > height) return null
  const labelCenter = (Math.max(0, left) + Math.min(width, right)) / 2
  // Measure elapsed timestamps, including session gaps, rather than candle count.
  const seconds = Math.abs(end.time - start.time)
  const minutes = Math.floor(seconds / 60)
  const duration = seconds > 0 && seconds < 60 ? '<1m' : `${Math.floor(minutes / 1440)}d ${Math.floor(minutes / 60) % 24}h ${minutes % 60}m`
  const symbol = drawing.symbol.toUpperCase()
  const pipSize = symbol.includes('XAU') ? 0.1 : symbol.includes('BTC') ? 1
    : symbol.includes('JPY') || precision === 3 || precision === 2 ? 0.01 : 0.0001
  const pips = `${(Math.abs(end.price - start.price) / pipSize).toFixed(1)} pips`
  const change = (end.price - start.price) / Math.abs(start.price) * 100
  const roundedChange = Number(change.toFixed(2))
  const percentage = start.price === 0 || !Number.isFinite(change) ? '% unavailable'
    : `${roundedChange > 0 ? '+' : ''}${roundedChange.toFixed(2)}%`
  const from = chartClockToUtc(Math.min(start.time, end.time) * 1000, clock.scope)
  const to = chartClockToUtc(Math.max(start.time, end.time) * 1000, clock.scope)
  const date = (utc: number) => rangeDateFormatter.format(new Date(`${clock.date(utc)}T00:00:00Z`))
  const dates = from === null || to === null ? 'Dates unavailable'
    : clock.date(from) === clock.date(to) ? date(from) : `${date(from)} - ${date(to)}`
  const time = (utc: number) => formatAppTimestamp(utc, { ...clock.preference, hour12: true }, 'time-short').toUpperCase()
  const times = from === null || to === null ? 'Times unavailable' : `${time(from)} - ${time(to)}`
  const prices = `${formatPrice(start.price, precision)} → ${formatPrice(end.price, precision)}`
  return <g>
    <rect className="drawing-range" x={left} y={top} width={right - left} height={bottom - top} />
    <RangeLabels dates={dates} times={times} duration={duration} movement={`${pips} · ${percentage}`} prices={prices}
      center={labelCenter} top={top} width={width} height={height} />
  </g>
}
