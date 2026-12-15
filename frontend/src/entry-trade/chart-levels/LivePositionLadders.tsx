import { useEffect, useMemo, useState } from 'react'
import type { IChartApi, ISeriesApi, Time } from 'lightweight-charts'
import { BacktestChartLayer } from '../../backtest/BacktestChartLayer'
import type { OhlcBar } from '../../market-data/contracts/OhlcBar'
import type { Position } from '../dock/use-mt5-trading'
import { PositionEntryMarkers } from './PositionEntryMarkers'
import { positionEntryCandle } from './position-entry-candle'

export function LivePositionLadders({ chart, series, bars, step, positions, interactive, onExpandedChange, editingTicket }: {
  chart: IChartApi; series: ISeriesApi<'Candlestick', Time>; bars: OhlcBar[]; step: number; positions: readonly Position[]
  interactive: boolean; onExpandedChange?: (tickets: ReadonlySet<string>) => void
  editingTicket?: string
}) {
  const [selected, setSelected] = useState<string>()
  const [reveal, setReveal] = useState(0)
  const positionKey = (position: Position) => `${position.ticket}:${position.identifier}:${position.side}`
  const viewed = positions.find(position => positionKey(position) === selected)?.ticket
  if (selected && (!viewed || editingTicket)) setSelected(undefined)
  useEffect(() => {
    if (!viewed) return
    let start: PointerEvent | undefined
    let dragged = false
    const down = (event: PointerEvent) => { start = event; dragged = false }
    const move = (event: PointerEvent) => {
      if (start?.pointerId === event.pointerId && Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) > 5) dragged = true
    }
    const outside = (event: MouseEvent) => {
      if ((event.detail === 0 || !dragged) && !(event.target instanceof Element && event.target.closest('.live-position-entry'))) setSelected(undefined)
    }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setSelected(undefined) }
    document.addEventListener('pointerdown', down, true)
    document.addEventListener('pointermove', move, true)
    document.addEventListener('pointerup', move, true)
    document.addEventListener('click', outside, true)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', down, true)
      document.removeEventListener('pointermove', move, true)
      document.removeEventListener('pointerup', move, true)
      document.removeEventListener('click', outside, true)
      document.removeEventListener('keydown', escape)
    }
  }, [viewed])
  const ticket = editingTicket ?? viewed
  const expanded = useMemo(() => new Set(ticket ? [ticket] : []), [ticket])
  useEffect(() => { onExpandedChange?.(expanded) }, [expanded, onExpandedChange])
  const through = bars.at(-1)?.time
  const eventTime = (time: number) => {
    const candle = positionEntryCandle(bars, time, step)?.time
    if (candle !== undefined) return { candle, fraction: (time - candle) / step }
  }
  const trades = positions.flatMap(position => {
    if (position.ticket !== ticket) return []
    const candle = positionEntryCandle(bars, position.time, step)
    if (!candle) return []
    const initial = position.strategy_initial_sl ?? (position.strategy ? undefined : position.sl)
    const fixed = position.strategy_fixed_sl ?? initial
    const baseline = position.strategy_stop_steps?.length ? initial ?? fixed : fixed
    const side = position.side === 'buy' ? 'long' as const : 'short' as const
    const stop = baseline && (side === 'long' ? baseline < position.entry : baseline > position.entry) ? baseline : undefined
    return [{ id: position.ticket, entry: { time: candle.time, price: position.entry }, side, stop,
      maxStop: fixed, takeProfit: position.tp || undefined, liveStop: position.sl || undefined,
      stopSteps: position.strategy_stop_steps?.filter(point => point.time >= position.time),
      pendingMilestones: position.strategy_pending_milestones,
      milestonesPaused: position.strategy?.slPaused, draftLevels: editingTicket === position.ticket,
      precision: position.digits }]
  })

  return <>
    {positions.length > 0 && <PositionEntryMarkers chart={chart} series={series} positions={positions} bars={bars} step={step}
      expanded={expanded} onToggle={interactive && !editingTicket ? position => {
        const key = positionKey(position)
        if (selected !== key) setReveal(value => value + 1)
        setSelected(selected === key ? undefined : key)
      } : undefined} />}
    {interactive && through !== undefined && trades.length > 0 &&
      <BacktestChartLayer chartApi={chart} seriesApi={series} trades={trades} bars={bars} through={through}
        precision={0} replaying={false} label="Live Trade" externalEntryMarkers eventTime={eventTime} reveal={reveal} />}
  </>
}
