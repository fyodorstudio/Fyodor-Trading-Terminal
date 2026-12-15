import { useMemo, useRef } from 'react'
import type { IChartApi, ISeriesApi, Logical, Time, UTCTimestamp } from 'lightweight-charts'
import { useRevealTradePrices } from '../entry-trade/chart-levels/use-reveal-trade-prices'
import type { TradeMilestone } from '../entry-trade/contracts/entry-trade-types'
import { useDrawingViewport } from '../market-data/chart-drawings/useDrawingViewport'
import type { OhlcBar } from '../market-data/contracts/OhlcBar'
import type { PaperTrailStep } from '../market-data/candlestick-chart/manual-replay-trades'
import { activeTradeStop, tradePriceMove, type TradeRisk } from './trade-risk'
import { useRiskLadderDrag, type RiskLadderEdit } from './use-risk-ladder-drag'
import './backtest.css'

type ChartTrade = Omit<TradeRisk, 'stopSteps'> & { id?: number | string; takeProfit?: number; exit?: { time: number; price: number; chartTime?: number };
  manualStop?: number; manualStopTime?: number; maxStop?: number; liveStop?: number; precision?: number;
  pendingMilestones?: readonly TradeMilestone[]; milestonesPaused?: boolean; draftLevels?: boolean;
  stopSteps?: (NonNullable<TradeRisk['stopSteps']>[number] & { rule?: PaperTrailStep; base?: true })[] }
type FormatMove = (price: number, field: 'stop' | 'target' | 'rung') => string
type ChartLabel = 'Backtest' | 'Replay' | 'Live paper' | 'Live Trade'

export function BacktestChartLayer<T extends ChartTrade>({ chartApi, seriesApi, trades, bars, through, replaying, precision, expanded, onToggle,
  label = 'Backtest', formatMove, edit, externalEntryMarkers, eventTime, reveal }: {
  chartApi: IChartApi; seriesApi: ISeriesApi<'Candlestick', Time>; trades: T[]; through: number; precision: number
  bars: readonly OhlcBar[]; replaying: boolean
  expanded?: ReadonlySet<number>; onToggle?: (id: number) => void; label?: ChartLabel
  formatMove?: (trade: T, price: number, field: 'stop' | 'target' | 'rung') => string
  edit?: RiskLadderEdit<T>; externalEntryMarkers?: boolean; eventTime?: (time: number) => { candle: number; fraction: number } | undefined
  reveal?: number
}) {
  const overlay = useRef<SVGSVGElement>(null)
  const { width, height, revision } = useDrawingViewport(chartApi, seriesApi, overlay)
  const revealPrices = reveal ? trades.flatMap(trade =>
    (externalEntryMarkers || (typeof trade.id === 'number' && expanded?.has(trade.id))) && !trade.exit
      ? [trade.entry.price, trade.manualStop ?? trade.liveStop ?? activeTradeStop(trade) ?? 0, trade.takeProfit ?? 0,
        ...(trade.pendingMilestones?.flatMap(level => [level.trigger, level.stop]) ?? [])] : []) : []
  useRevealTradePrices(chartApi, seriesApi, revealPrices, revealPrices.length ? reveal : undefined, height, revision)
  const scale = chartApi.timeScale()
  const xAt = (time: number) => scale.timeToCoordinate(time as UTCTimestamp)
  const candleHalfWidth = Math.abs((scale.logicalToCoordinate(1 as Logical) ?? 0) - (scale.logicalToCoordinate(0 as Logical) ?? 0)) / 2
  const eventX = (time: number) => {
    if (!eventTime) return xAt(time)
    const event = eventTime(time)
    const coordinate = event ? xAt(event.candle) : null
    return event && coordinate !== null ? coordinate + (event.fraction * 2 - 1) * candleHalfWidth : null
  }
  const positions = new Map<string, number>()

  return <svg ref={overlay} className="backtest-chart-layer" width={width} height={height} aria-label={`${label} chart trades`}>
    {trades.map(trade => {
      const { entry, side, stop, exit } = trade
      const x = xAt(entry.time)
      const y = seriesApi.priceToCoordinate(entry.price)
      if (x === null || y === null || entry.time > through) return null
      const id = trade.id ?? entry.time
      const paperPosition = !exit && (label === 'Replay' || label === 'Live paper')
      const toggle = typeof id === 'number' && onToggle && (paperPosition || stop !== undefined || (label !== 'Backtest' &&
        (trade.takeProfit !== undefined || Boolean(trade.manualStop || trade.stopSteps?.length || trade.pendingMilestones?.length)))) ? () => onToggle(id) : undefined
      const open = externalEntryMarkers || (toggle && typeof id === 'number' && expanded?.has(id))
      const end = open ? exit ? eventX(exit.chartTime ?? exit.time) : xAt(through) : null
      const position = `${entry.time}:${entry.price}:${side}`
      const stacked = positions.get(position) ?? 0
      positions.set(position, stacked + 1)
      const markerX = x + stacked * (x < width / 2 ? 18 : -18)
      const markerVisible = x >= 0 && x < width && markerX >= 0 && markerX < width && y >= 0 && y < height
      return <g key={id}>
        {open && end !== null && end >= 0 && x < width && <RiskLadder
          trade={trade} stop={stop} bars={bars} seriesApi={seriesApi} xAt={eventX} edit={exit ? undefined : edit}
          x={x} y={y} right={Math.max(x + 2, end + (exit ? 0 : candleHalfWidth))}
          width={width} height={height} precision={trade.precision ?? precision} through={through} candleHalfWidth={eventTime ? 0 : candleHalfWidth}
          showNext={replaying && !exit} label={label} formatMove={formatMove && ((price, field) => formatMove(trade, price, field))} />}
        {!externalEntryMarkers && markerVisible && <path className="backtest-entry-arrow" data-side={side}
          transform={`translate(${markerX} ${y})${side === 'short' ? ' rotate(180)' : ''}`}
          d="M 0 0 L 8 9 H 3.5 V 18 H -3.5 V 9 H -8 Z" role={toggle ? 'button' : 'img'} tabIndex={toggle ? 0 : undefined}
          aria-label={`${side === 'long' ? 'Long' : 'Short'} ${label.toLowerCase()} entry at ${entry.price.toFixed(precision)}`}
          aria-pressed={toggle ? !!open : undefined} onPointerDown={toggle ? event => event.stopPropagation() : undefined}
          onClick={toggle ? event => { event.stopPropagation(); toggle() } : undefined}
          onKeyDown={toggle ? event => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggle() }
          } : undefined} />}
      </g>
    })}
  </svg>
}

function RiskLadder<T extends ChartTrade>({ trade, stop, bars, seriesApi, xAt, x, y, right, width, height, precision, through, candleHalfWidth,
  showNext, label, formatMove, edit }: {
  trade: T; stop?: number; bars: readonly OhlcBar[]; seriesApi: ISeriesApi<'Candlestick', Time>; edit?: RiskLadderEdit<T>
  xAt: (time: number) => number | null; x: number; y: number; right: number; width: number; height: number
  precision: number; through: number; candleHalfWidth: number; showNext: boolean; label: ChartLabel
  formatMove?: FormatMove
}) {
  const { entry, side, exit, favorableR } = trade
  const drag = useRiskLadderDrag(edit, trade, precision, height, coordinate => seriesApi.coordinateToPrice(coordinate), through)
  const risk = stop === undefined ? 0 : Math.abs(entry.price - stop)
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

  const stopY = stop === undefined ? null : seriesApi.priceToCoordinate(stop)
  if (label === 'Backtest' && (!risk || stopY === null)) return null
  const target = label === 'Backtest' ? undefined : (drag.change ?? trade).takeProfit
  const targetY = target === undefined || trade.draftLevels ? null : seriesApi.priceToCoordinate(target)
  const baseStop = trade.draftLevels ? undefined : (label === 'Backtest' ? stop : (drag.change ?? trade).maxStop ?? stop) || undefined
  const baseY = baseStop === undefined ? null : seriesApi.priceToCoordinate(baseStop)
  const priceAtR = (rung: number) => entry.price + direction * rung * risk
  const yAtR = (rung: number) => seriesApi.priceToCoordinate(priceAtR(rung))
  const rungLabel = (rung: number) => formatMove?.(priceAtR(rung), 'rung') || `+${rung}R`
  const levelLabel = (price: number, field: 'stop' | 'target') => {
    const move = formatMove?.(price, field)
    return `${price.toFixed(precision)}${move ? ` · ${move}` : ''}`
  }
  const labelX = Math.max(4, Math.min(x + 5, width - 95))
  const stops: { x: number; y: number; price: number; base?: true; rule?: PaperTrailStep }[] =
    stop === undefined || stopY === null ? [] : [{ x, y: stopY, price: stop, base: true }]
  for (const step of trade.stopSteps ?? []) {
    const stepX = xAt(step.time)
    const stepY = seriesApi.priceToCoordinate(step.price)
    if (stepX !== null && stepY !== null) stops.push({ ...step, x: Math.max(x, Math.min(right, stepX + candleHalfWidth)), y: stepY })
  }
  const manualX = trade.manualStopTime === undefined ? x : (xAt(trade.manualStopTime) ?? x) + candleHalfWidth
  const manualY = trade.manualStop ? seriesApi.priceToCoordinate(trade.manualStop) : null
  const paperEditable = !!edit && (label === 'Replay' || label === 'Live paper')
  const active = drag.change ?? trade
  const currentStop = paperEditable ? active.manualStop ?? activeTradeStop(active) : trade.liveStop ?? trade.manualStop
  const currentStopY = currentStop ? seriesApi.priceToCoordinate(currentStop) : null
  const milestones = active.pendingMilestones ?? []
  const paperHandles = paperEditable ? [{ id: 'sl', y: currentStopY }, { id: 'tp', y: targetY },
    ...milestones.map(level => ({ id: String(level.index), y: seriesApi.priceToCoordinate(level.stop) }))] : []
  function paperHandleSpan(id: string, y: number) {
    const nearby = paperHandles.filter(handle => handle.y !== null && handle.y >= 0 && handle.y <= height && Math.abs(handle.y - y) < 10)
    const lane = nearby.findIndex(handle => handle.id === id)
    const span = width / Math.max(1, nearby.length)
    return { x1: Math.max(0, lane) * span, x2: (Math.max(0, lane) + 1) * span }
  }
  const previewStop = drag.change?.stopSteps?.at(-1)
  const revisedStop = previewStop && previewStop !== trade.stopSteps?.at(-1) && drag.draft?.field !== 'max-stop' ? previewStop.price : undefined
  const guide = drag.draft && (!drag.change || (typeof drag.draft.field === 'object' && drag.draft.field.kind === 'repeat')) ? drag.draft.price : undefined
  const previewPrice = guide ?? revisedStop
  const previewY = previewPrice === undefined ? null : seriesApi.priceToCoordinate(previewPrice)
  const revisedY = revisedStop === undefined || revisedStop === previewPrice ? null : seriesApi.priceToCoordinate(revisedStop)
  const stopLabelY = (at: number) => Math.max(12, Math.min(at - 5, height - 4))

  // Limit work to the visible price range and group bands when zoomed too far out to distinguish them.
  const top = seriesApi.coordinateToPrice(0)
  const bottom = seriesApi.coordinateToPrice(height)
  const topR = top === null || !risk ? 0 : tradePriceMove(trade, top) / risk
  const bottomR = bottom === null || !risk ? 0 : tradePriceMove(trade, bottom) / risk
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
  const nextFrom = risk && showNext ? yAtR(reached) : null
  const nextTo = risk && showNext ? yAtR(reached + 1) : null

  return <g aria-label={`${label} risk ladder`} data-risk-ladder="" {...drag.pointer}>
    {baseY !== null && baseStop !== undefined && (baseStop - entry.price) * direction < 0 &&
      <rect className="backtest-risk" x={x} y={Math.min(y, baseY)} width={right - x} height={Math.abs(baseY - y)} />}
    {targetY !== null && <rect className="risk-ladder-target-fill" x={x} y={Math.min(y, targetY)} width={right - x} height={Math.abs(targetY - y)} />}
    {bands}
    {nextFrom !== null && nextTo !== null && <rect className="backtest-risk-next" x={x} y={Math.min(nextFrom, nextTo)}
      width={right - x} height={Math.abs(nextTo - nextFrom)} />}
    {nextTo !== null && nextTo >= 12 && nextTo <= height && Math.abs(nextTo - previousLabel) >= 14 &&
      <text className="backtest-risk-label" x={labelX} y={nextTo - 4}>{rungLabel(reached + 1)}</text>}
    <line className="backtest-risk-rung" x1={x} x2={right} y1={y} y2={y} />
    {y >= 12 && y <= height && <text className="backtest-risk-label" x={labelX} y={y - 4}>BE</text>}
    {milestones.map((level, index, levels) => {
      const triggerY = seriesApi.priceToCoordinate(level.trigger)
      const fromY = seriesApi.priceToCoordinate(level.start ?? levels[index - 1]?.trigger ?? entry.price)
      if (triggerY === null || fromY === null) return null
      const top = Math.max(0, Math.min(fromY, triggerY))
      const bottom = Math.min(height, Math.max(fromY, triggerY))
      const visible = triggerY >= 0 && triggerY <= height
      const alignRight = labelX > width - 250
      const lockY = paperEditable ? seriesApi.priceToCoordinate(level.stop) : null
      const lockIndex = levels.slice(0, index).filter(other => {
        const y = seriesApi.priceToCoordinate(other.stop)
        return y !== null && lockY !== null && Math.abs(y - lockY) < 10
      }).length
      return <g key={level.index}>
        {level.pending !== false && <g className="risk-ladder-pending-milestone">
        {bottom > top && <rect className="risk-ladder-pending-fill" x={Math.max(0, x)} y={top}
          width={width - Math.max(0, x)} height={bottom - top} />}
        {visible && <><line x1={Math.max(0, x)} x2={width} y1={triggerY} y2={triggerY} />
          <text x={alignRight ? width - 4 : labelX} textAnchor={alignRight ? 'end' : 'start'} y={stopLabelY(triggerY)}>
          {`SL+ ${level.index} ${trade.milestonesPaused ? 'paused' : 'pending'} · ${level.trigger.toFixed(precision)} → SL ${level.stop.toFixed(precision)}`}
          </text></>}
        </g>}
        {lockY !== null && lockY >= 0 && lockY <= height && <g className="risk-ladder-milestone-lock">
          <line x1={0} x2={width} y1={lockY} y2={lockY} />
          <text x={width - 4} textAnchor="end" y={stopLabelY(lockY - Math.max(0, lockIndex) * 12)}>
            {`SL+ ${level.index} lock · ${levelLabel(level.stop, 'stop')}`}
          </text>
          <line {...paperHandleSpan(String(level.index), lockY)} y1={lockY} y2={lockY}
            {...drag.handle({ kind: 'milestone', index: level.index - 1 }, level.stop, lockY, `Drag SL+ milestone ${level.index} lock`)} />
        </g>}
      </g>
    })}
    {baseY !== null && (label !== 'Backtest' || stops.length > 1) &&
      <line className="backtest-stop-initial" x1={x} x2={right} y1={baseY} y2={baseY} />}
    {stops.map((point, index) => {
      const next = stops[index + 1]
      if ((trade.draftLevels || paperEditable) && !next) return null
      const end = Math.min(next?.x ?? right, trade.manualStop === undefined ? right : manualX)
      const justArmed = !next && !!edit && !!point.rule && trade.manualStop === undefined && end === point.x
      const start = justArmed ? Math.max(x, end - 14) : point.x
      if (end <= start) return null
      return <g key={index}>
        <line className="backtest-stop" data-trailing={point.base ? undefined : true} x1={start} x2={end} y1={point.y} y2={point.y}>
          <title>{`${point.base ? 'Base stop' : 'Trailing stop'} ${point.price.toFixed(precision)}`}</title>
        </line>
        {next && <line className="backtest-stop" data-trailing={next.base ? undefined : true} x1={end} x2={end} y1={point.y} y2={next.y} />}
        {edit && point.rule && (point.rule.kind === 'repeat' || !trade.pendingMilestones?.length) && <line x1={start} x2={end} y1={point.y} y2={point.y} {...drag.handle(point.rule,
          point.price, point.y, point.rule.kind === 'milestone' ? `Drag SL+ milestone ${point.rule.index + 1}` : 'Drag SL+ repeat step')} />}
      </g>
    })}
    {manualY !== null && !paperEditable && <line className="backtest-stop" x1={Math.min(manualX, right)} x2={right} y1={manualY} y2={manualY} />}
    {!paperEditable && baseStop !== undefined && baseY !== null && <text className="backtest-stop-label" x={labelX} y={stopLabelY(baseY)}>
      {`${label === 'Backtest' ? 'SL' : 'MAX SL'} ${levelLabel(baseStop, 'stop')}`}
    </text>}
    {!trade.draftLevels && currentStop !== undefined && (paperEditable || currentStop !== baseStop) &&
      <g className="risk-ladder-current-stop" data-editable={paperEditable || undefined}>
        {currentStopY !== null && (paperEditable || (trade.liveStop !== undefined && stops.at(-1)?.price !== currentStop)) &&
          <line x1={paperEditable ? 0 : x} x2={paperEditable ? width : right} y1={currentStopY} y2={currentStopY} />}
        <text x={labelX} y={stopLabelY(currentStopY ?? y)}>{currentStop === 0 ? 'SL off' : `SL ${levelLabel(currentStop, 'stop')}`}</text>
        {paperEditable && currentStopY !== null && <line {...paperHandleSpan('sl', currentStopY)} y1={currentStopY} y2={currentStopY}
          {...drag.handle('max-stop', currentStop, currentStopY, 'Drag Stop Loss price')} />}
      </g>}
    {target !== undefined && targetY !== null && targetY >= 0 && targetY <= height && <g className="paper-trade-target">
      <line x1={paperEditable ? 0 : x} x2={paperEditable ? width : right} y1={targetY} y2={targetY} />
      <text x={labelX} y={stopLabelY(targetY)}>MAX TP {levelLabel(target, 'target')}</text>
      {edit && <line {...(paperEditable ? paperHandleSpan('tp', targetY) : { x1: x, x2: right })}
        y1={targetY} y2={targetY} {...drag.handle('max-target', target, targetY, 'Drag MAX TP')} />}
    </g>}
    {previewY !== null && previewPrice !== undefined && <g className="risk-ladder-preview" data-invalid={drag.draft && !drag.change || undefined}>
      <line x1={x} x2={right} y1={previewY} y2={previewY} />
      <text x={labelX} y={stopLabelY(previewY)}>{drag.change ? 'SL+' : 'Invalid level'} {levelLabel(previewPrice,
        drag.draft?.field === 'max-target' ? 'target' : 'stop')}</text>
    </g>}
    {revisedY !== null && revisedStop !== undefined && <g className="risk-ladder-preview">
      <line x1={x} x2={right} y1={revisedY} y2={revisedY} />
      <text x={labelX} y={stopLabelY(revisedY)}>Active SL+ {levelLabel(revisedStop, 'stop')}</text>
    </g>}
  </g>
}
