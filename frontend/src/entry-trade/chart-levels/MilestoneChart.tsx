import { useMemo } from 'react'
import type { ISeriesApi, ITimeScaleApi, Time, UTCTimestamp } from 'lightweight-charts'
import type { TradeMilestoneLadder } from '../contracts/entry-trade-types'

export type MilestoneCandle = (time: number) => number | 'before-history' | undefined

export function MilestoneChart({ ladder, candleAt, scale, series, width, height, selectedId }: {
  ladder: TradeMilestoneLadder; candleAt: MilestoneCandle; scale: ITimeScaleApi<Time>
  series: ISeriesApi<'Candlestick', Time>; width: number; height: number; selectedId?: string
}) {
  const entry = useMemo(() => candleAt(ladder.time), [candleAt, ladder.time])
  const anchors = useMemo(() => ladder.steps?.map(step => ({ ...step, candle: candleAt(step.time) })), [ladder.steps, candleAt])
  function xAt(anchor: ReturnType<MilestoneCandle>) {
    if (anchor === 'before-history') return 0
    return anchor === undefined ? null : scale.timeToCoordinate(anchor as UTCTimestamp)
  }
  const entryX = xAt(entry)
  if (entryX === null || entryX >= width) return null
  const startX = Math.max(0, entryX)
  let lastLabel = -Infinity
  const points = anchors?.flatMap(({ candle, price }) => {
    const x = xAt(candle), y = series.priceToCoordinate(price)
    return x === null || y === null || x >= width ? [] : [{ x: Math.max(startX, x), y }]
  }) ?? []
  const path = points.map(({ x, y }, index) => index ? `H ${x} V ${y}` : `M ${x} ${y}`).join(' ')
  const armedY = ladder.armedStop ? series.priceToCoordinate(ladder.armedStop) : null
  const bands = []
  for (const [index, { id, start, end, label }] of ladder.bands.entries()) {
    const from = series.priceToCoordinate(start), to = series.priceToCoordinate(end)
    if (from === null || to === null) continue
    const top = Math.max(0, Math.min(from, to)), bottom = Math.min(height, Math.max(from, to))
    const labelY = Math.min(height - 4, Math.max(12, to + (to < from ? 12 : -4)))
    const triggerVisible = to >= 0 && to <= height
    const showLabel = id !== selectedId && triggerVisible && width - startX >= 52 && Math.abs(labelY - lastLabel) >= 13
    if (showLabel) lastLabel = labelY
    bands.push(<g key={id}>
      {bottom > top && <rect data-alternate={index % 2 === 1 || undefined} x={startX} y={top} width={width - startX} height={bottom - top} />}
      {id !== selectedId && triggerVisible && bottom - top < 2 && <line className="trade-milestone-edge" x1={startX} x2={width} y1={to} y2={to} />}
      {showLabel && <text x={width - 8} y={labelY} textAnchor="end">{label}</text>}
    </g>)
  }
  return <g className="trade-milestone-ladder" aria-label="SL+ milestone ladder">
    {bands}
    {points.length > 0 && <path className="trade-milestone-steps" d={`${path} H ${width}`} />}
    {armedY !== null && armedY >= 0 && armedY <= height && <>
      {!ladder.steps?.length && <line className="trade-milestone-guide" x1={startX} x2={width} y1={armedY} y2={armedY} />}
      {(points.length > 0 || !ladder.steps?.length) && <text className="trade-milestone-stop-label"
        x={width - 8} y={Math.max(12, armedY - 4)} dx={width - startX >= 170 ? -80 : 0} textAnchor="end">SL+ stop</text>}
    </>}
  </g>
}
