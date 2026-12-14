import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { LineStyle, type IChartApi, type IPriceLine, type IRange, type ISeriesApi, type Time } from 'lightweight-charts'
import { useDrawingCrosshair } from '../../market-data/chart-drawings/useDrawingCrosshair'
import { useDrawingViewport } from '../../market-data/chart-drawings/useDrawingViewport'
import type { TradeChartDraft, TradePriceField, TradePricePreview } from '../contracts/entry-trade-types'
import { stopCashLabel } from '../dock/trade-stop-units'
import './trade-level-handles.css'

const fields = [
  { field: 'entryPrice', label: 'Limit entry', color: '#0284c7', style: LineStyle.Dotted },
  { field: 'tpPrice', label: 'Take Profit', color: '#10b981', style: LineStyle.Dashed },
  { field: 'slPrice', label: 'Stop Loss', color: '#e11d48', style: LineStyle.Dashed },
] as const

const sameRange = (left: IRange<number>, right: IRange<number> | null) => left.from === right?.from && left.to === right.to

export function TradeChartLevels({ chartApi, seriesApi, draft, dragEnabled }: {
  chartApi: IChartApi; seriesApi: ISeriesApi<'Candlestick', Time>; draft: TradeChartDraft; dragEnabled: boolean
}) {
  const { entryPrice = 0, slPrice, tpPrice, side, ticket, priceStep, precision, draggable, onPriceChange, onPreview, reveal, cash } = draft
  const lines = useRef<Partial<Record<TradePriceField, IPriceLine>>>({})
  const revealed = useRef<number | undefined>(undefined)
  const fit = useRef<{ applied: IRange<number>; previous: IRange<number>; auto: boolean } | null>(null)
  const overlay = useRef<SVGSVGElement>(null)
  const viewport = useDrawingViewport(chartApi, seriesApi, overlay)
  const crosshair = useDrawingCrosshair(chartApi)
  const [preview, setPreview] = useState<TradePricePreview | null>(null)
  const frame = useRef<number | null>(null)
  const drag = useRef<{ element: SVGSVGElement; pointerId: number; field: TradePriceField; original: number;
    startY: number; startClientY: number; clientY: number } | null>(null)
  const enabled = draggable && dragEnabled && Number.isFinite(priceStep) && priceStep > 0
  const title = useCallback((field: TradePriceField, value: number) => {
    const name = field === 'entryPrice' ? `${side.toUpperCase()} LIMIT ${ticket ? '#' + ticket : 'DRAFT'}`
      : field === 'slPrice' ? 'SL' : 'TP'
    const estimate = field === 'entryPrice' ? undefined : stopCashLabel(value, side, priceStep, cash)
    return `${name}: ${value.toFixed(precision)}${estimate ? ` · ${estimate}` : ''}`
  }, [side, ticket, precision, priceStep, cash])
  const setLevel = useCallback((field: TradePriceField, price: number) =>
    lines.current[field]?.applyOptions({ price, title: title(field, price) }), [title])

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
  }, [cancel, entryPrice, slPrice, tpPrice, enabled, priceStep, seriesApi])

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
    const levels = { entryPrice, slPrice, tpPrice }
    for (const { field, color, style } of fields) {
      const price = levels[field], existing = lines.current[field]
      if (Number.isFinite(price) && price > 0) {
        if (existing) setLevel(field, price)
        else lines.current[field] = seriesApi.createPriceLine({ price, color, lineWidth: field === 'entryPrice' ? 1 : 2,
          lineStyle: style, axisLabelVisible: true, lineVisible: true, title: title(field, price) })
      } else if (existing) {
        seriesApi.removePriceLine(existing)
        delete lines.current[field]
      }
    }
  }, [entryPrice, slPrice, tpPrice, seriesApi, setLevel, title])
  useEffect(() => {
    const currentLines = lines.current
    return () => {
      for (const line of Object.values(currentLines)) seriesApi.removePriceLine(line)
      for (const { field } of fields) delete currentLines[field]
    }
  }, [seriesApi])

  useLayoutEffect(() => () => {
    const fitted = fit.current
    fit.current = null
    revealed.current = undefined
    if (!fitted || !chartApi.chartElement().isConnected) return
    const scale = chartApi.priceScale('right')
    if (scale.options().autoScale || !sameRange(fitted.applied, scale.getVisibleRange())) return
    if (fitted.auto) scale.setAutoScale(true)
    else scale.setVisibleRange(fitted.previous)
  }, [chartApi, seriesApi])

  useEffect(() => {
    if (!reveal || revealed.current === reveal || viewport.height <= 0) return
    const prices = [entryPrice, slPrice, tpPrice].filter(price => Number.isFinite(price) && price > 0)
    if (!prices.length) return
    const id = window.requestAnimationFrame(() => {
      const scale = chartApi.priceScale('right')
      const range = scale.getVisibleRange()
      const coords = prices.map(price => seriesApi.priceToCoordinate(price))
      if (!range || coords.some(y => y === null)) return
      revealed.current = reveal
      if (coords.every(y => y !== null && y >= 12 && y <= viewport.height - 12)) return
      const from = Math.min(range.from, ...prices), to = Math.max(range.to, ...prices)
      const padding = (to - from) * 0.08
      if (padding <= 0) return
      const applied = { from: from - padding, to: to + padding }
      if (!Number.isFinite(applied.from) || !Number.isFinite(applied.to)) return
      const auto = scale.options().autoScale
      const existing = fit.current
      fit.current = !auto && existing && sameRange(existing.applied, range) ? { ...existing, applied } : { applied, previous: range, auto }
      scale.setVisibleRange(applied)
    })
    return () => window.cancelAnimationFrame(id)
  }, [reveal, viewport.height, viewport.revision, chartApi, seriesApi, entryPrice, slPrice, tpPrice])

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
      onPreview(value)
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
    if (price !== null && price !== current.original && current.clientY !== current.startClientY) onPriceChange(current.field, price)
  }

  const handles = enabled ? fields.flatMap(({ field, label, color }) => {
    const value = preview?.field === field ? preview.price : draft[field] ?? 0
    const y = value > 0 ? seriesApi.priceToCoordinate(value) : null
    return y !== null && y >= 0 && y <= viewport.height ? [{ field, label, color, value, y }] : []
  }) : []

  return <svg ref={overlay} className="trade-level-handles" width={viewport.width} height={viewport.height}
    onPointerMove={move} onPointerLeave={crosshair.leave} onPointerUp={finish} onPointerCancel={() => cancel()} onLostPointerCapture={() => cancel()}>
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
          if (price > 0) onPriceChange(field, price)
        }} />
    })}
  </svg>
}
