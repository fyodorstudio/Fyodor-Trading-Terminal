import { useCallback, useMemo, useRef, useState } from 'react'
import { useSimulatedLots } from '../../backtest/use-simulated-lots'
import { defaultAtrTrailSettings, type TradeRisk } from '../../backtest/trade-risk'
import { createAtrCalculator } from '../indicators/atr/atr-calculation'
import { completedCandle, projectManualTick, projectManualTrade, type ManualReplayOrder } from './manual-replay-trades'
import type { useChartReplay } from './use-chart-replay'

const noOrders: ManualReplayOrder[] = []

export function useManualReplayTrades(open: boolean, scope: string, replay: ReturnType<typeof useChartReplay>,
  { symbol, generation, ticksAvailable }: { symbol: string; generation: number; ticksAvailable: boolean }) {
  const volume = useSimulatedLots(open && ticksAvailable && Boolean(symbol), generation, symbol)
  const [settings, setSettings] = useState(defaultAtrTrailSettings)
  const [session, setSession] = useState<{ scope: string; orders: ManualReplayOrder[] }>()
  const [picker, setPicker] = useState<{ scope: string; side: TradeRisk['side'] }>()
  const [error, setError] = useState<string>()
  const [expanded, setExpanded] = useState<ReadonlySet<number>>()
  const nextId = useRef(0)
  if (session && session.scope !== scope) {
    setSession(undefined)
    setExpanded(undefined)
  }
  const active = replay.end !== null
  const picking = open && active && picker?.scope === scope ? picker.side : undefined
  if (picker && !picking) setPicker(undefined)
  const { stopAtrPeriod, stopAtrMultiplier, atrStepR, atrTrailMoveR } = settings
  const validSettings = Number.isInteger(stopAtrPeriod) && stopAtrPeriod >= 1 && stopAtrPeriod <= 1000 &&
    Number.isFinite(stopAtrMultiplier) && stopAtrMultiplier > 0 && Number.isFinite(atrStepR) && atrStepR > 0 &&
    (atrTrailMoveR === null || (Number.isFinite(atrTrailMoveR) && atrTrailMoveR > 0))
  const orders = active && session?.scope === scope ? session.orders : noOrders
  const { bars, closedBars, partial, pause } = replay
  const closedTrades = useMemo(() => orders.map(order => projectManualTrade(order, closedBars)), [orders, closedBars])
  const trades = useMemo(() => orders.flatMap((order, index) => {
    const trade = partial ? projectManualTick(order, partial, closedTrades[index]) : closedTrades[index]
    return trade ? [trade] : []
  }), [orders, closedTrades, partial])
  const mark = active ? bars.at(-1) : undefined
  const { lots, validLots, metadataLoading, usd } = volume
  const canEnter = active && Boolean(mark) && validLots && !metadataLoading && validSettings

  const cancelPicking = useCallback(() => {
    setPicker(undefined)
    setError(undefined)
  }, [])
  const pickEntry = useCallback((time: number) => {
    if (!picking || !canEnter) return false
    const onTick = partial?.time === time
    const candleIndex = onTick ? closedBars.length - 1 : closedBars.findIndex(bar => bar.time === time)
    const candle = onTick ? partial.bar : closedBars[candleIndex]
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
      entry: { time, price: candle.close, frame: onTick ? partial.frame : completedCandle },
      entryFrames: onTick ? partial.frames : undefined,
    }
    setSession(current => ({ scope, orders: [...(current?.scope === scope ? current.orders : noOrders), order] }))
    cancelPicking()
    return true
  }, [picking, canEnter, partial, closedBars, stopAtrPeriod, stopAtrMultiplier, scope, lots, usd, settings, cancelPicking])

  const toggleTrade = useCallback((id: number) => setExpanded(previous => {
    const next = new Set(previous)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  }), [])

  return {
    ...volume, settings, setSettings, validSettings, trades, expanded, toggleTrade, markPrice: mark?.close, picking, canEnter, error,
    cancelPicking, pickEntry,
    startPicking(side: TradeRisk['side']) {
      if (!canEnter) return
      pause()
      setError(undefined)
      setPicker({ scope, side })
    },
    reset() {
      cancelPicking()
      setSession(undefined)
      setExpanded(undefined)
    },
    exit(id: number) {
      if (!mark || !trades.some(trade => trade.id === id && !trade.exit)) return
      pause()
      cancelPicking()
      const manualExit = { time: mark.time, price: mark.close, frame: partial?.frame ?? completedCandle, bar: partial?.bar }
      setSession(current => current?.scope === scope
        ? { ...current, orders: current.orders.map(order => order.id === id ? { ...order, manualExit } : order) }
        : current)
    },
  }
}
