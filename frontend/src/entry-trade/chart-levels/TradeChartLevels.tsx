import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { LineStyle, type IChartApi, type IPriceLine, type ISeriesApi, type Time, type UTCTimestamp } from 'lightweight-charts'
import { useDrawingCrosshair } from '../../market-data/chart-drawings/useDrawingCrosshair'
import { useDrawingViewport } from '../../market-data/chart-drawings/useDrawingViewport'
import type { TradeChartDraft, TradePriceField } from '../contracts/entry-trade-types'
import { stopCashLabel } from '../dock/trade-stop-units'
import { useRevealTradePrices } from './use-reveal-trade-prices'
import './trade-level-handles.css'

const fields = [
  { field: 'entryPrice', label: 'Limit entry', color: '#0284c7', style: LineStyle.Dotted },
  { field: 'tpPrice', label: 'Take Profit', color: '#10b981', style: LineStyle.Dashed },
  { field: 'slPrice', label: 'Stop Loss', color: '#e11d48', style: LineStyle.Dashed },
] as const
type LevelField = TradePriceField | number

export function TradeChartLevels({ chartApi, seriesApi, draft, dragEnabled, ladderStart }: {
  chartApi: IChartApi; seriesApi: ISeriesApi<'Candlestick', Time>; draft: TradeChartDraft; dragEnabled: boolean
  ladderStart?: number | 'before-history'
}) {
  const { entryPrice = 0, entryLabel, entryLineWidth = 1, slPrice, tpPrice, stopLabels, side, ticket, priceStep, precision, draggable, onPriceChange, onPreview, reveal, cash,
    slGuide, tpGuide, milestones, onMilestoneChange, onOffscreenLevels, milestoneLadder } = draft
  const lines = useRef(new Map<LevelField, IPriceLine>())
  const levels = useMemo(() => {
    const prices = { entryPrice, slPrice, tpPrice }
    const guides = { entryPrice: 0, slPrice: slGuide, tpPrice: tpGuide }
    return [...fields.map(level => {
      const guide = !(prices[level.field] > 0) ? guides[level.field] : undefined
      return { ...level, price: guide || prices[level.field], color: guide ? '#64748b' : level.color,
        style: guide ? LineStyle.Dotted : level.style }
    }),
      ...milestones?.map(level => ({ field: level.index, label: `SL+ milestone ${level.index} lock`, price: level.stop,
        color: '#3b82f6', style: LineStyle.Dashed })) ?? []]
  }, [entryPrice, slPrice, tpPrice, slGuide, tpGuide, milestones])
  const overlay = useRef<SVGSVGElement>(null)
  const viewport = useDrawingViewport(chartApi, seriesApi, overlay)
  useRevealTradePrices(chartApi, seriesApi, [...levels.map(level => level.price), ...milestones?.map(level => level.trigger) ?? [],
    ...milestoneLadder?.bands.flatMap(band => [band.start, band.end]) ?? [], milestoneLadder?.armedStop ?? 0],
    reveal, viewport.height, viewport.revision)
  useEffect(() => {
    if (!onOffscreenLevels || viewport.height <= 0) return
    onOffscreenLevels(levels.flatMap(({ field, price }) => {
      if (typeof field === 'number' || !Number.isFinite(price) || price <= 0) return []
      const y = seriesApi.priceToCoordinate(price)
      return y !== null && (y < 0 || y > viewport.height) ? [field] : []
    }))
  }, [levels, onOffscreenLevels, seriesApi, viewport])
  const crosshair = useDrawingCrosshair(chartApi)
  const [preview, setPreview] = useState<{ field: LevelField; price: number } | null>(null)
  const frame = useRef<number | null>(null)
  const drag = useRef<{ element: SVGSVGElement; pointerId: number; field: LevelField; original: number;
    startY: number; startClientY: number; clientY: number } | null>(null)
  const enabled = draggable && dragEnabled && Number.isFinite(priceStep) && priceStep > 0
  const title = useCallback((field: LevelField, value: number) => {
    const name = field === 'entryPrice' ? entryLabel ?? `${side.toUpperCase()} LIMIT ${ticket ? '#' + ticket : 'DRAFT'}`
      : field === 'slPrice' ? stopLabels?.sl ?? 'SL' : field === 'tpPrice' ? stopLabels?.tp ?? 'TP' : `SL+ ${field} lock`
    const guide = field === 'slPrice' ? !(slPrice > 0) && slGuide : field === 'tpPrice' && !(tpPrice > 0) && tpGuide
    if (guide) return `${name} guide (Off): ${value.toFixed(precision)}`
    const estimate = field === 'entryPrice' ? undefined : stopCashLabel(value, side, priceStep, cash)
    return `${name}: ${value.toFixed(precision)}${estimate ? ` · ${estimate}` : ''}`
  }, [side, ticket, precision, priceStep, cash, entryLabel, stopLabels, slPrice, tpPrice, slGuide, tpGuide])
  const latestTitle = useRef(title)
  useLayoutEffect(() => { latestTitle.current = title }, [title])
  const setLevel = useCallback((field: LevelField, price: number) =>
    lines.current.get(field)?.applyOptions({ price, title: latestTitle.current(field, price) }), [])

  const cancel = useCallback((render = true) => {
    if (frame.current !== null) window.cancelAnimationFrame(frame.current)
    frame.current = null
    const current = drag.current
    drag.current = null
    if (!current) return
    setLevel(current.field, current.original)
    onPreview(null)
    if (current.element.hasPointerCapture(current.pointerId)) current.element.releasePointerCapture(current.pointerId)
    if (render) setPreview(null)
  }, [onPreview, setLevel])

  useLayoutEffect(() => {
    return () => { cancel() }
  }, [cancel, entryPrice, slPrice, tpPrice, slGuide, tpGuide, enabled, priceStep, seriesApi])

  useEffect(() => {
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && drag.current) { event.preventDefault(); cancel() } }
    const blur = () => cancel()
    window.addEventListener('keydown', escape)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('keydown', escape)
      window.removeEventListener('blur', blur)
    }
  }, [cancel])

  useEffect(() => {
    const visible = levels.filter(({ price }) => Number.isFinite(price) && price > 0)
    for (const [field, line] of lines.current) {
      if (visible.some(level => level.field === field)) continue
      seriesApi.removePriceLine(line)
      lines.current.delete(field)
    }
    for (const { field, price, color, style } of visible) {
      const line = lines.current.get(field)
      const lineWidth = field === 'entryPrice' ? entryLineWidth : 2
      if (line) {
        if (field !== drag.current?.field) line.applyOptions({ price, color, lineWidth, lineStyle: style, title: title(field, price) })
      }
      else lines.current.set(field, seriesApi.createPriceLine({ price, color, lineWidth,
        lineStyle: style, axisLabelVisible: true, lineVisible: true, title: title(field, price) }))
    }
  }, [levels, seriesApi, entryLineWidth, title])
  useEffect(() => {
    const currentLines = lines.current
    return () => {
      for (const line of currentLines.values()) seriesApi.removePriceLine(line)
      currentLines.clear()
    }
  }, [seriesApi])

  const round = (value: number) => Number((Math.round(value / priceStep) * priceStep).toFixed(precision))
  const priceAt = () => {
    const current = drag.current
    if (!current) return null
    const y = Math.max(0, Math.min(viewport.height, current.startY + current.clientY - current.startClientY))
    const value = seriesApi.coordinateToPrice(y)
    if (value === null || !Number.isFinite(value)) return null
    const price = round(value)
    return price > 0 ? price : null
  }
  const move = (event: PointerEvent<SVGSVGElement>) => {
    crosshair.move(event)
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) return
    event.preventDefault()
    event.stopPropagation()
    current.clientY = event.clientY
    if (frame.current !== null) return
    frame.current = window.requestAnimationFrame(() => {
      frame.current = null
      const price = priceAt()
      if (price === null) return
      const value = { field: current.field, price }
      setLevel(value.field, price)
      setPreview(value)
      if (typeof current.field !== 'number') onPreview({ field: current.field, price })
    })
  }
  const finish = (event: PointerEvent<SVGSVGElement>) => {
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) return
    event.preventDefault()
    event.stopPropagation()
    current.clientY = event.clientY
    const price = priceAt()
    cancel()
    if (price !== null && price !== current.original && current.clientY !== current.startClientY) commit(current.field, price)
  }

  function commit(field: LevelField, price: number) {
    if (typeof field === 'number') onMilestoneChange?.(field, price)
    else onPriceChange(field, price)
  }

  const handles = enabled ? levels.flatMap(({ field, label, color, price }) => {
    if (typeof field === 'number' ? !onMilestoneChange : draft.draggableFields && !draft.draggableFields.includes(field)) return []
    const value = preview?.field === field ? preview.price : price
    const y = value > 0 ? seriesApi.priceToCoordinate(value) : null
    return y !== null && y >= 0 && y <= viewport.height ? [{ field, label, color, value, y }] : []
  }) : []
  const ladderX = ladderStart === 'before-history' ? 0
    : ladderStart === undefined ? null : chartApi.timeScale().timeToCoordinate(ladderStart as UTCTimestamp)
  const armedY = milestoneLadder?.armedStop ? seriesApi.priceToCoordinate(milestoneLadder.armedStop) : null

  return <svg ref={overlay} className="trade-level-handles" width={viewport.width} height={viewport.height}
    onPointerMove={move} onPointerLeave={crosshair.leave} onPointerUp={finish} onPointerCancel={() => cancel()} onLostPointerCapture={() => cancel()}>
    {milestoneLadder && ladderX !== null && ladderX < viewport.width && <g className="trade-milestone-ladder" aria-label="SL+ milestone ladder">
      {milestoneLadder.bands.map(({ start, end }, index) => {
        const from = seriesApi.priceToCoordinate(start), to = seriesApi.priceToCoordinate(end)
        if (from === null || to === null) return null
        const top = Math.max(0, Math.min(from, to)), bottom = Math.min(viewport.height, Math.max(from, to))
        return bottom > top ? <rect key={index} x={Math.max(0, ladderX)} y={top}
          width={viewport.width - Math.max(0, ladderX)} height={bottom - top} /> : null
      })}
      {armedY !== null && armedY >= 0 && armedY <= viewport.height && <>
        <line x1={Math.max(0, ladderX)} x2={viewport.width} y1={armedY} y2={armedY} />
        <text x={viewport.width - 7} y={Math.max(12, armedY - 5)} textAnchor="end">SL+ stop</text>
      </>}
    </g>}
    {handles.map(({ field, label, color, value, y }, index) => {
      const crowded = handles.some(other => field !== other.field && Math.abs(y - other.y) < 10)
      const width = crowded ? viewport.width / handles.length : viewport.width
      const left = crowded ? index * width : 0
      return <line key={field} className="trade-level-handle" x1={left} x2={left + width} y1={y} y2={y}
        data-crowded={crowded || undefined} color={color}
        role="slider" tabIndex={0} aria-label={`Drag ${label} price`} aria-valuenow={value} aria-valuemin={0}
        onPointerDown={event => {
          if (event.button !== 0 || !overlay.current) return
          event.preventDefault()
          event.stopPropagation()
          cancel()
          drag.current = { element: overlay.current, pointerId: event.pointerId, field, startY: y,
            startClientY: event.clientY, clientY: event.clientY, original: value }
          overlay.current.setPointerCapture(event.pointerId)
        }}
        onKeyDown={event => {
          if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
          event.preventDefault()
          event.stopPropagation()
          const price = round(value + (event.key === 'ArrowUp' ? priceStep : -priceStep))
          if (price > 0) commit(field, price)
        }} />
    })}
  </svg>
}
