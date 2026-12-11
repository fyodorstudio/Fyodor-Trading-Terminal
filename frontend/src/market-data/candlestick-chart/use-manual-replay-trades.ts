import { useCallback, useMemo, useRef, useState } from 'react'
import { useSimulatedLots } from '../../backtest/use-simulated-lots'
import { defaultAtrTrailSettings, type TradeRisk } from '../../backtest/trade-risk'
import { createAtrCalculator } from '../indicators/atr/atr-calculation'
import { completedCandle, projectManualTick, projectManualTrade, type ManualReplayOrder } from './manual-replay-trades'
import type { useChartReplay } from './use-chart-replay'

const noOrders: ManualReplayOrder[] = []
type Mode = 'live' | 'replay'
type Session = { scope: string } & Record<Mode, ManualReplayOrder[]>

export function useManualReplayTrades(open: boolean, scope: string, replay: ReturnType<typeof useChartReplay>,
  { symbol, generation, ticksAvailable }: { symbol: string; generation: number; ticksAvailable: boolean }) {
  const volume = useSimulatedLots(open && ticksAvailable && Boolean(symbol), generation, symbol)
  const [settings, setSettings] = useState(defaultAtrTrailSettings)
  const [session, setSession] = useState<Session>()
  const [picker, setPicker] = useState<{ scope: string; mode: Mode; side: TradeRisk['side'] }>()
  const [error, setError] = useState<string>()
  const [expanded, setExpanded] = useState<Partial<Record<Mode, ReadonlySet<number>>>>({})
  const nextId = useRef(0)
  if (session && session.scope !== scope) {
    setSession(undefined)
    setExpanded({})
  }
  const mode = replay.end === null ? 'live' : 'replay'
  const picking = open && picker?.scope === scope && picker.mode === mode ? picker.side : undefined
  if (picker && !picking) setPicker(undefined)
  const { stopAtrPeriod, stopAtrMultiplier, atrStepR, atrTrailMoveR } = settings
  const validSettings = Number.isInteger(stopAtrPeriod) && stopAtrPeriod >= 1 && stopAtrPeriod <= 1000 &&
    Number.isFinite(stopAtrMultiplier) && stopAtrMultiplier > 0 && Number.isFinite(atrStepR) && atrStepR > 0 &&
    (atrTrailMoveR === null || (Number.isFinite(atrTrailMoveR) && atrTrailMoveR > 0))
  const orders = session?.scope === scope ? session[mode] : noOrders
  const { bars, closedBars, partial: replayPartial, pause } = replay
  const closedCount = mode === 'replay' ? closedBars.length : replay.latest + 1
  const mark = bars.at(-1)
  const livePartial = mode === 'live' && closedCount < bars.length ? mark : undefined
  const partial = useMemo(() => replayPartial ?? (livePartial ? { bar: livePartial, frame: 0 } : undefined), [replayPartial, livePartial])
  const closedTrades = useMemo(() => orders.map(order => projectManualTrade(order, closedBars, closedCount)), [orders, closedBars, closedCount])
  const trades = useMemo(() => orders.flatMap((order, index) => {
    const trade = partial ? projectManualTick(order, partial, closedTrades[index]) : closedTrades[index]
    return trade ? [trade] : []
  }), [orders, closedTrades, partial])
  const { lots, validLots, metadataLoading, usd } = volume
  const canEnter = open && closedCount > 0 && validLots && !metadataLoading && validSettings

  const cancelPicking = useCallback(() => {
    setPicker(undefined)
    setError(undefined)
  }, [])
  const pickEntry = useCallback((time: number) => {
    if (!picking || !canEnter) return false
    const onTick = replayPartial?.time === time
    const candleIndex = onTick ? closedCount - 1 : closedBars.findIndex(bar => bar.time === time)
    const candle = onTick ? replayPartial.bar : candleIndex < closedCount ? closedBars[candleIndex] : undefined
    if (mode === 'live' && candleIndex >= closedCount) {
      setError('Choose a completed candle for the paper trade.')
      return true
    }
    if (!candle || candle.closeOnly) return false
    const atr = createAtrCalculator().sync(closedBars, stopAtrPeriod, scope).atr[candleIndex]
    const risk = atr && 'value' in atr ? atr.value * stopAtrMultiplier : 0
    const stop = candle.close + (picking === 'long' ? -risk : risk)
    if (risk <= 0 || !Number.isFinite(stop) || stop === candle.close) {
      setError('ATR is unavailable here. Pick a candle with more price history.')
      return true
    }
    const order: ManualReplayOrder = {
      id: ++nextId.current, side: picking, stop, lots, usd, settings,
      entry: { time, price: candle.close, frame: onTick ? replayPartial.frame : completedCandle },
      entryFrames: onTick ? replayPartial.frames : undefined,
    }
    setSession(current => {
      const scoped = current?.scope === scope ? current : { scope, live: noOrders, replay: noOrders }
      return { ...scoped, [mode]: [...scoped[mode], order] }
    })
    cancelPicking()
    return true
  }, [picking, canEnter, mode, replayPartial, closedBars, closedCount, stopAtrPeriod, stopAtrMultiplier, scope, lots, usd, settings, cancelPicking])

  const toggleTrade = useCallback((id: number) => setExpanded(previous => {
    const next = new Set(previous[mode])
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return { ...previous, [mode]: next }
  }), [mode])

  return {
    ...volume, mode, settings, setSettings, validSettings, trades, expanded: expanded[mode], toggleTrade,
    markPrice: mark?.close, markTime: mark?.time, picking, canEnter, error,
    cancelPicking, pickEntry,
    startPicking(side: TradeRisk['side']) {
      if (!canEnter) return
      pause()
      setError(undefined)
      setPicker({ scope, mode, side })
    },
    reset() {
      cancelPicking()
      setSession(current => current?.scope === scope ? { ...current, [mode]: noOrders } : current)
      setExpanded(current => ({ ...current, [mode]: undefined }))
    },
    exit(id: number) {
      if (!mark || !trades.some(trade => trade.id === id && !trade.exit)) return
      pause()
      cancelPicking()
      const manualExit = { time: mark.time, price: mark.close, frame: partial?.frame ?? completedCandle, bar: partial?.bar }
      setSession(current => current?.scope === scope
        ? { ...current, [mode]: current[mode].map(order =>
          order.id === id && (mode === 'replay' || !order.manualExit) ? { ...order, manualExit } : order) }
        : current)
    },
  }
}
