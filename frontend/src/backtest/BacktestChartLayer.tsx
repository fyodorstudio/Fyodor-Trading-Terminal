import { useMemo, useRef } from 'react'
import type { IChartApi, ISeriesApi, Logical, Time, UTCTimestamp } from 'lightweight-charts'
import { useDrawingViewport } from '../market-data/chart-drawings/useDrawingViewport'
import type { OhlcBar } from '../market-data/contracts/OhlcBar'
import { tradePriceMove, type TradeRisk } from './trade-risk'
import './backtest.css'

type ChartTrade = TradeRisk & { id?: number; takeProfit?: number; exit?: { time: number; price: number };
  manualStop?: number; manualStopTime?: number }
type FormatMove = (price: number, field: 'stop' | 'target' | 'rung') => string

export function BacktestChartLayer<T extends ChartTrade>({ chartApi, seriesApi, trades, bars, through, replaying, precision, expanded, onToggle, label = 'Backtest', formatMove }: {
  chartApi: IChartApi; seriesApi: ISeriesApi<'Candlestick', Time>; trades: T[]; through: number; precision: number
  bars: readonly OhlcBar[]; replaying: boolean
  expanded?: ReadonlySet<number>; onToggle: (id: number) => void; label?: 'Backtest' | 'Replay' | 'Live paper'
  formatMove?: (trade: T, price: number, field: 'stop' | 'target' | 'rung') => string
}) {
  const overlay = useRef<SVGSVGElement>(null)
  const { width, height } = useDrawingViewport(chartApi, seriesApi, overlay)
  const scale = chartApi.timeScale()
  const xAt = (time: number) => scale.timeToCoordinate(time as UTCTimestamp)
  const candleHalfWidth = Math.abs((scale.logicalToCoordinate(1 as Logical) ?? 0) - (scale.logicalToCoordinate(0 as Logical) ?? 0)) / 2
  const positions = new Map<string, number>()

  return <svg ref={overlay} className="backtest-chart-layer" width={width} height={height} aria-label={`${label} chart trades`}>
    {trades.map(trade => {
      const { entry, side, stop, exit } = trade
      const x = xAt(entry.time)
      const y = seriesApi.priceToCoordinate(entry.price)
      if (x === null || y === null || entry.time > through) return null
      const id = trade.id ?? entry.time
      const open = stop !== undefined && (expanded?.has(id) ?? false)
      const end = open ? xAt(exit?.time ?? through) : null
      const position = `${entry.time}:${entry.price}:${side}`
      const stacked = positions.get(position) ?? 0
      positions.set(position, stacked + 1)
      const markerX = x + stacked * (x < width / 2 ? 18 : -18)
      const markerVisible = x >= 0 && x < width && markerX >= 0 && markerX < width && y >= 0 && y < height
      return <g key={id}>
        {open && stop !== undefined && end !== null && end >= 0 && x < width && <RiskLadder
          trade={trade} stop={stop} bars={bars} seriesApi={seriesApi} xAt={xAt}
          x={x} y={y} right={Math.max(x + 2, end + (exit ? 0 : candleHalfWidth))}
          width={width} height={height} precision={precision} through={through} candleHalfWidth={candleHalfWidth}
          showNext={replaying && !exit} label={label} formatMove={formatMove && ((price, field) => formatMove(trade, price, field))} />}
        {markerVisible && <path className="backtest-entry-arrow" data-side={side}
          transform={`translate(${markerX} ${y})${side === 'short' ? ' rotate(180)' : ''}`}
          d="M 0 0 L 8 9 H 3.5 V 18 H -3.5 V 9 H -8 Z" role={stop === undefined ? 'img' : 'button'} tabIndex={stop === undefined ? undefined : 0}
          aria-label={`${side === 'long' ? 'Long' : 'Short'} ${label.toLowerCase()} entry at ${entry.price.toFixed(precision)}`}
          aria-pressed={stop === undefined ? undefined : open} onPointerDown={stop === undefined ? undefined : event => event.stopPropagation()}
          onClick={stop === undefined ? undefined : event => { event.stopPropagation(); onToggle(id) }}
          onKeyDown={stop === undefined ? undefined : event => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onToggle(id) }
          }} />}
      </g>
    })}
  </svg>
}

function RiskLadder({ trade, stop, bars, seriesApi, xAt, x, y, right, width, height, precision, through, candleHalfWidth, showNext, label, formatMove }: {
  trade: ChartTrade; stop: number; bars: readonly OhlcBar[]; seriesApi: ISeriesApi<'Candlestick', Time>
  xAt: (time: number) => number | null; x: number; y: number; right: number; width: number; height: number
  precision: number; through: number; candleHalfWidth: number; showNext: boolean; label: string
  formatMove?: FormatMove
}) {
  const { entry, side, exit, favorableR } = trade
  const risk = Math.abs(entry.price - stop)
  const direction = side === 'long' ? 1 : -1
  const reached = useMemo(() => {
    if (!risk) return 0
    if (favorableR !== undefined) return Math.floor(favorableR)
    // Replay supplies only completed candles here. Older saved runs use the available chart history.
    let move = exit ? Math.max(0, (exit.price - entry.price) * direction) : 0
    for (let index = bars.findIndex(bar => bar.time >= entry.time); index >= 0 && index < bars.length; index++) {
      const bar = bars[index]
      if (bar.time > through || (exit && bar.time >= exit.time)) break
      move = Math.max(move, ((side === 'long' ? bar.high : bar.low) - entry.price) * direction)
    }
    const rounding = Number.EPSILON * Math.abs(entry.price) * 4
    return Math.floor((move + rounding) / risk)
  }, [bars, direction, entry, exit, favorableR, risk, side, through])

  const stopY = seriesApi.priceToCoordinate(stop)
  if (!risk || stopY === null) return null
  const target = label === 'Backtest' ? undefined : trade.takeProfit
  const targetY = target === undefined ? null : seriesApi.priceToCoordinate(target)
  const priceAtR = (rung: number) => entry.price + direction * rung * risk
  const yAtR = (rung: number) => seriesApi.priceToCoordinate(priceAtR(rung))
  const rungLabel = (rung: number) => formatMove?.(priceAtR(rung), 'rung') || `+${rung}R`
  const levelLabel = (price: number, field: 'stop' | 'target') => {
    const move = formatMove?.(price, field)
    return `${price.toFixed(precision)}${move ? ` · ${move}` : ''}`
  }
  const labelX = Math.max(4, Math.min(x + 5, width - 95))
  const stops = [{ x, y: stopY, price: stop }]
  for (const step of trade.stopSteps ?? []) {
    const stepX = xAt(step.time)
    const stepY = seriesApi.priceToCoordinate(step.price)
    if (stepX !== null && stepY !== null) stops.push({ x: Math.min(right, stepX + candleHalfWidth), y: stepY, price: step.price })
  }
  const manualX = trade.manualStopTime === undefined ? x : (xAt(trade.manualStopTime) ?? x) + candleHalfWidth
  const manualY = trade.manualStop ? seriesApi.priceToCoordinate(trade.manualStop) : null

  // Limit work to the visible price range and group bands when zoomed too far out to distinguish them.
  const top = seriesApi.coordinateToPrice(0)
  const bottom = seriesApi.coordinateToPrice(height)
  const topR = top === null ? 0 : tradePriceMove(trade, top) / risk
  const bottomR = bottom === null ? 0 : tradePriceMove(trade, bottom) / risk
  const first = Math.max(1, Math.floor(Math.min(topR, bottomR)) + 1)
  const last = Math.min(reached, Math.ceil(Math.max(topR, bottomR)))
  const stride = Math.max(1, Math.ceil((last - first + 1) / Math.max(1, height / 4)))
  const bands = []
  let previousLabel = y
  for (let rung = first; Number.isSafeInteger(rung) && rung <= last; rung += stride) {
    const upper = Math.min(rung + stride - 1, last)
    const from = yAtR(rung - 1)
    const to = yAtR(upper)
    if (from === null || to === null) continue
    const labelVisible = to >= 12 && to <= height && Math.abs(to - previousLabel) >= 14
    if (labelVisible) previousLabel = to
    bands.push(<g key={rung}>
      <rect className="backtest-risk-band" x={x} y={Math.min(from, to)} width={right - x}
        height={Math.abs(to - from)} fillOpacity={0.1 + 0.2 * upper / (upper + 3)} />
      <line className="backtest-risk-rung" x1={x} x2={right} y1={to} y2={to} />
      {labelVisible && <text className="backtest-risk-label" x={labelX} y={to - 4}>{rungLabel(upper)}</text>}
    </g>)
  }
  const nextFrom = showNext ? yAtR(reached) : null
  const nextTo = showNext ? yAtR(reached + 1) : null

  return <g aria-label={`${label} risk ladder`}>
    <rect className="backtest-risk" x={x} y={Math.min(y, stopY)} width={right - x} height={Math.abs(stopY - y)} />
    {bands}
    {nextFrom !== null && nextTo !== null && <rect className="backtest-risk-next" x={x} y={Math.min(nextFrom, nextTo)}
      width={right - x} height={Math.abs(nextTo - nextFrom)} />}
    {nextTo !== null && nextTo >= 12 && nextTo <= height && Math.abs(nextTo - previousLabel) >= 14 &&
      <text className="backtest-risk-label" x={labelX} y={nextTo - 4}>{rungLabel(reached + 1)}</text>}
    <line className="backtest-risk-rung" x1={x} x2={right} y1={y} y2={y} />
    {y >= 12 && y <= height && <text className="backtest-risk-label" x={labelX} y={y - 4}>BE</text>}
    {stops.length > 1 && <line className="backtest-stop-initial" x1={x} x2={right} y1={stopY} y2={stopY} />}
    {stops.map((point, index) => {
      const next = stops[index + 1]
      const end = Math.min(next?.x ?? right, trade.manualStop === undefined ? right : manualX)
      if (end <= point.x) return null
      return <g key={index}>
        <line className="backtest-stop" data-trailing={index > 0 || undefined} x1={point.x} x2={end} y1={point.y} y2={point.y}>
          <title>{`${index ? 'Trailing stop' : 'Initial stop'} ${point.price.toFixed(precision)}`}</title>
        </line>
        {next && <line className="backtest-stop" data-trailing x1={end} x2={end} y1={point.y} y2={next.y} />}
      </g>
    })}
    {manualY !== null && <line className="backtest-stop" x1={Math.min(manualX, right)} x2={right} y1={manualY} y2={manualY} />}
    <text className="backtest-stop-label" x={labelX} y={Math.max(12, Math.min((manualY ?? stopY) - 5, height - 4))}>
      {trade.manualStop === 0 ? 'SL off' : `SL ${levelLabel(trade.manualStop ?? stop, 'stop')}`}
    </text>
    {target !== undefined && targetY !== null && targetY >= 0 && targetY <= height && <g className="paper-trade-target">
      <line x1={x} x2={right} y1={targetY} y2={targetY} />
      <text x={labelX} y={Math.max(12, targetY - 5)}>TP {levelLabel(target, 'target')}</text>
    </g>}
  </g>
}
