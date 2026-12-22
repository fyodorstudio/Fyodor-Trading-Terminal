import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent } from 'react'
import { LineStyle, type IChartApi, type IPriceLine, type ISeriesApi, type Time } from 'lightweight-charts'
import { useDrawingCrosshair } from '../../market-data/chart-drawings/useDrawingCrosshair'
import { useDrawingViewport } from '../../market-data/chart-drawings/useDrawingViewport'
import type { TradeChartDraft, TradeMilestoneField, TradePriceField } from '../contracts/entry-trade-types'
import { snapTradePrice, stopCashLabel } from '../dock/trade-stop-units'
import { MilestoneChart, type MilestoneCandle } from './MilestoneChart'
import { useRevealTradePrices } from './use-reveal-trade-prices'
import './trade-level-handles.css'

const fields = [
  { field: 'entryPrice', label: 'Limit entry', color: '#0284c7', style: LineStyle.Dotted },
  { field: 'tpPrice', label: 'Take Profit', color: '#10b981', style: LineStyle.Dashed },
  { field: 'slPrice', label: 'Stop Loss', color: '#e11d48', style: LineStyle.Dashed },
] as const
type ChartField = TradePriceField | TradeMilestoneField
type LevelHandle = { field: ChartField; label: string; color: string; value: number; y: number }
const isMilestoneField = (field?: ChartField): field is TradeMilestoneField => field === 'trigger' || field === 'lock'
const tradeLineHitHeight = 18
const tradeLabelHeight = 24
const tradeLabelGap = 3

function tradeLabelCenters(levels: readonly { y: number }[], height: number, labelHeight: number) {
  const spacing = Math.min(labelHeight + tradeLabelGap, height / Math.max(1, levels.length))
  const half = labelHeight / 2
  let lower = half
  const centers = levels.map(({ y }) => {
    const center = Math.max(lower, y)
    lower = center + spacing
    return center
  })
  let upper = height - half
  for (let index = centers.length - 1; index >= 0; index--) {
    centers[index] = Math.min(centers[index], upper)
    upper = centers[index] - spacing
  }
  return centers
}

export function TradeChartLevels({ chartApi, seriesApi, draft, dragEnabled, milestoneCandle }: {
  chartApi: IChartApi; seriesApi: ISeriesApi<'Candlestick', Time>; draft: TradeChartDraft; dragEnabled: boolean
  milestoneCandle?: MilestoneCandle
}) {
  const { entryPrice = 0, entryLabel, entryLineWidth = 1, protectionLineWidth = 2, slPrice, tpPrice, stopLabels, side, ticket, priceStep, precision, draggable, onPriceChange, onPreview, reveal, cash,
    slGuide, tpGuide, onOffscreenLevels, milestoneLadder, milestoneGuides, onMilestoneDrag } = draft
  const lines = useRef(new Map<TradePriceField, IPriceLine>())
  const levels = useMemo(() => {
    const prices = { entryPrice, slPrice, tpPrice }
    const guides = { entryPrice: 0, slPrice: slGuide, tpPrice: tpGuide }
    return fields.map(level => {
      const guide = !(prices[level.field] > 0) ? guides[level.field] : undefined
      return { ...level, price: guide || prices[level.field], color: guide ? '#64748b' : level.color,
        style: guide ? LineStyle.Dotted : level.style }
    })
  }, [entryPrice, slPrice, tpPrice, slGuide, tpGuide])
  const overlay = useRef<SVGSVGElement>(null)
  const viewport = useDrawingViewport(chartApi, seriesApi, overlay)
  useRevealTradePrices(chartApi, seriesApi, [...levels.map(level => level.price),
    ...milestoneLadder?.bands.flatMap(band => [band.start, band.end]) ?? [], milestoneLadder?.armedStop ?? 0,
    ...milestoneGuides?.levels.map(level => level.price) ?? []].filter(price => price > 0),
    reveal, viewport.height, viewport.revision)
  useEffect(() => {
    if (!onOffscreenLevels || viewport.height <= 0) return
    onOffscreenLevels(levels.flatMap(({ field, price }) => {
      if (!Number.isFinite(price) || price <= 0) return []
      const y = seriesApi.priceToCoordinate(price)
      return y !== null && (y < 0 || y > viewport.height) ? [field] : []
    }))
  }, [levels, onOffscreenLevels, seriesApi, viewport])
  const crosshair = useDrawingCrosshair(chartApi)
  const [preview, setPreview] = useState<{ field: ChartField; price: number } | null>(null)
  const frame = useRef<number | null>(null)
  const drag = useRef<{ element: SVGSVGElement; pointerId: number; field: ChartField; original: number;
    startY: number; startClientY: number; clientY: number } | null>(null)
  const enabled = draggable && dragEnabled && Number.isFinite(priceStep) && priceStep > 0
  const title = useCallback((field: TradePriceField, value: number) => {
    const name = field === 'entryPrice' ? entryLabel ?? `${side.toUpperCase()} LIMIT ${ticket ? '#' + ticket : 'DRAFT'}`
      : field === 'slPrice' ? stopLabels?.sl ?? 'SL' : stopLabels?.tp ?? 'TP'
    const guide = field === 'slPrice' ? !(slPrice > 0) && slGuide : field === 'tpPrice' && !(tpPrice > 0) && tpGuide
    if (guide) return `${name} guide (Off): ${value.toFixed(precision)}`
    const estimate = field === 'entryPrice' ? undefined : stopCashLabel(value, side, priceStep, cash)
    return `${name}: ${value.toFixed(precision)}${estimate ? ` · ${estimate}` : ''}`
  }, [side, ticket, precision, priceStep, cash, entryLabel, stopLabels, slPrice, tpPrice, slGuide, tpGuide])
  const latestTitle = useRef(title)
  useLayoutEffect(() => { latestTitle.current = title }, [title])
  const setLevel = useCallback((field: TradePriceField, price: number) =>
    lines.current.get(field)?.applyOptions({ price, title: latestTitle.current(field, price) }), [])

  const cancel = useCallback((render = true) => {
    if (frame.current !== null) window.cancelAnimationFrame(frame.current)
    frame.current = null
    const current = drag.current
    drag.current = null
    if (!current) return
    if (isMilestoneField(current.field)) onMilestoneDrag?.(false)
    else {
      setLevel(current.field, current.original)
      onPreview(null)
    }
    if (current.element.hasPointerCapture(current.pointerId)) current.element.releasePointerCapture(current.pointerId)
    if (render) setPreview(null)
  }, [onMilestoneDrag, onPreview, setLevel])

  useLayoutEffect(() => {
    return () => { cancel() }
  }, [cancel, entryPrice, slPrice, tpPrice, slGuide, tpGuide, enabled, priceStep, seriesApi])
  const milestoneId = milestoneGuides?.id
  const milestoneDragKey = milestoneGuides?.dragKey
  const hasTrigger = milestoneGuides?.levels.some(level => level.field === 'trigger')
  const hasLock = milestoneGuides?.levels.some(level => level.field === 'lock')
  useLayoutEffect(() => () => {
    if (isMilestoneField(drag.current?.field)) cancel()
  }, [cancel, milestoneDragKey, hasTrigger, hasLock])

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
      const lineWidth = field === 'entryPrice' ? entryLineWidth : protectionLineWidth
      if (line) {
        if (field !== drag.current?.field) line.applyOptions({ price, color, lineWidth, lineStyle: style, title: title(field, price) })
      }
      else lines.current.set(field, seriesApi.createPriceLine({ price, color, lineWidth,
        lineStyle: style, axisLabelVisible: false, lineVisible: true, title: title(field, price) }))
    }
  }, [levels, seriesApi, entryLineWidth, protectionLineWidth, title])
  useEffect(() => {
    const currentLines = lines.current
    return () => {
      for (const line of currentLines.values()) seriesApi.removePriceLine(line)
      currentLines.clear()
    }
  }, [seriesApi])

  const round = (value: number) => snapTradePrice(value, priceStep, precision)
  const canMove = (field: ChartField, price: number) => price > 0 &&
    (!isMilestoneField(field) || milestoneGuides?.amountAt(field, price) !== undefined)
  const commit = (field: ChartField, price: number) => {
    if (isMilestoneField(field)) milestoneGuides?.onMove(field, price)
    else onPriceChange(field, price)
  }
  const priceAt = () => {
    const current = drag.current
    if (!current) return null
    const y = Math.max(0, Math.min(viewport.height, current.startY + current.clientY - current.startClientY))
    const value = seriesApi.coordinateToPrice(y)
    if (value === null || !Number.isFinite(value)) return null
    const price = round(value)
    return canMove(current.field, price) ? price : null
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
      if (price === null) {
        if (isMilestoneField(current.field)) setPreview(null)
        return
      }
      const { field } = current
      const value = { field, price }
      if (!isMilestoneField(field)) {
        setLevel(field, price)
        onPreview({ field, price })
      }
      setPreview(value)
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
    const original = isMilestoneField(current.field) ? round(current.original) : current.original
    if (price !== null && price !== original && current.clientY !== current.startClientY) commit(current.field, price)
  }
  const start = (event: PointerEvent, { field, value, y }: LevelHandle) => {
    if (event.button !== 0 || !overlay.current) return
    event.preventDefault()
    event.stopPropagation()
    cancel()
    drag.current = { element: overlay.current, pointerId: event.pointerId, field, startY: y,
      startClientY: event.clientY, clientY: event.clientY, original: value }
    overlay.current.setPointerCapture(event.pointerId)
    if (isMilestoneField(field)) onMilestoneDrag?.(true)
  }
  const nudge = (event: ReactKeyboardEvent, { field, value }: LevelHandle) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    event.stopPropagation()
    const price = round(value + (event.key === 'ArrowUp' ? priceStep : -priceStep))
    if (canMove(field, price)) commit(field, price)
  }

  const guides = milestoneGuides?.levels.flatMap(({ field, label, price, amount }) => {
    const candidate = preview?.field === field ? preview.price : undefined
    const value = candidate ?? price
    const y = seriesApi.priceToCoordinate(value)
    return y !== null && y >= 0 && y <= viewport.height ? [{ field, label, value, y,
      amount: candidate === undefined ? amount : milestoneGuides.amountAt(field, value) ?? amount }] : []
  }) ?? []
  const shownLevels = levels.flatMap(({ field, label, color, price }) => {
    const value = preview?.field === field ? preview.price : price
    const y = value > 0 ? seriesApi.priceToCoordinate(value) : null
    const interactive = enabled && (!draft.draggableFields || draft.draggableFields.includes(field))
    return y !== null && y >= 0 && y <= viewport.height ? [{ field, label, color, value, y, interactive }] : []
  })
  const labels = [...shownLevels].sort((first, second) => first.y - second.y)
  const labelHeight = Math.min(tradeLabelHeight, viewport.height / Math.max(1, labels.length))
  const labelCenters = tradeLabelCenters(labels, viewport.height, labelHeight)
  const labelRight = Math.max(0, viewport.width - 8)
  const tradeHandles = shownLevels.filter(level => level.interactive)
  const milestoneHandles = enabled ? guides.map(guide => ({ ...guide, color: 'var(--text-strong)' })) : []
  const handles: LevelHandle[] = [...tradeHandles, ...milestoneHandles]
  const lineHandles = tradeHandles.filter(handle => !handles.some(other =>
    handle.field !== other.field && Math.abs(handle.y - other.y) < tradeLineHitHeight))
  const milestoneHits = milestoneHandles.map((handle, index) => {
    const crowded = handles.some(other => handle.field !== other.field && Math.abs(handle.y - other.y) < 10)
    const width = crowded ? viewport.width / handles.length : viewport.width
    const left = crowded ? (tradeHandles.length + index) * width : 0
    return { ...handle, crowded, left, right: left + width }
  })
  let ladder = milestoneLadder
  if (ladder && preview?.field === 'trigger' && ladder.bands.some(band => band.id === milestoneId)) {
    const entry = ladder.bands[0].start
    const bands = ladder.bands.map(band => band.id === milestoneId ? { ...band, end: preview.price } : band)
      .sort((a, b) => Math.abs(a.end - entry) - Math.abs(b.end - entry))
    ladder = { ...ladder, bands: bands.map((band, index) => ({ ...band, start: bands[index - 1]?.end ?? entry })) }
  }
  return <svg ref={overlay} className="trade-level-handles" width={viewport.width} height={viewport.height}
    onPointerMove={move} onPointerLeave={crosshair.leave} onPointerUp={finish} onPointerCancel={() => cancel()} onLostPointerCapture={() => cancel()}>
    {ladder && milestoneCandle && <MilestoneChart ladder={ladder} candleAt={milestoneCandle} selectedId={milestoneId}
      scale={chartApi.timeScale()} series={seriesApi} width={viewport.width} height={viewport.height} />}
    {guides.map(({ field, label, amount, y }) => {
      const hit = milestoneHits.find(handle => handle.field === field)
      const labelY = Math.max(12, Math.min(viewport.height - 4, y + (field === 'trigger' ? -5 : 13)))
      return <g key={field} className="trade-milestone-draft" data-field={field}>
        <line x1={0} x2={viewport.width} y1={y} y2={y} />
        <text x={(hit?.right ?? viewport.width) - 8} y={labelY} textAnchor="end">{label} · {amount}</text>
      </g>
    })}
    {lineHandles.map(handle => <line key={handle.field} className="trade-level-handle trade-price-line-hit" aria-hidden="true"
      x1={0} x2={viewport.width} y1={handle.y} y2={handle.y} onPointerDown={event => start(event, handle)} />)}
    {milestoneHits.map(hit => <line key={hit.field} className="trade-level-handle" x1={hit.left} x2={hit.right} y1={hit.y} y2={hit.y}
      data-crowded={hit.crowded || undefined} color={hit.color}
      role="slider" tabIndex={0} aria-label={`Drag ${hit.label} price`} aria-valuenow={hit.value} aria-valuemin={0} aria-orientation="vertical"
      onPointerDown={event => start(event, hit)} onKeyDown={event => nudge(event, hit)} />)}
    {labels.map((level, index) => {
      const center = labelCenters[index]
      const { field, label, value, color, y, interactive } = level
      const text = title(field, value)
      return <g key={field} className="trade-level-caption" data-field={field} style={{ color }}>
        {Math.abs(center - y) > 0.5 && <path className="trade-level-caption-leader"
          d={`M ${labelRight} ${center} H ${labelRight + 4} V ${y}`} />}
        <foreignObject x={0} y={center - labelHeight / 2} width={labelRight} height={labelHeight}>
          <div className="trade-level-caption-row">
            <span className={interactive ? 'trade-level-label trade-level-handle' : 'trade-level-label'} title={text} style={{ borderColor: color }}
              role={interactive ? 'slider' : undefined} tabIndex={interactive ? 0 : undefined}
              aria-label={interactive ? `Drag ${label} price` : undefined} aria-valuenow={interactive ? value : undefined}
              aria-valuemin={interactive ? 0 : undefined} aria-orientation={interactive ? 'vertical' : undefined}
              onPointerDown={interactive ? event => start(event, level) : undefined}
              onKeyDown={interactive ? event => nudge(event, level) : undefined}>{text}</span>
          </div>
        </foreignObject>
      </g>
    })}
  </svg>
}
