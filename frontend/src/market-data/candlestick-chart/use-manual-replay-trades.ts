import { useCallback, useMemo, useRef, useState } from 'react'
import { useSimulatedLots } from '../../backtest/use-simulated-lots'
import type { TradeRisk } from '../../backtest/trade-risk'
import { getPipMultiplier } from '../../entry-trade/contracts/entry-trade-types'
import type { OhlcBar } from '../contracts/OhlcBar'
import { createAtrCalculator } from '../indicators/atr/atr-calculation'
import { candleIndex, completedCandle, projectManualTick, projectManualTrade, type ManualReplayOrder } from './manual-replay-trades'
import { defaultPaperStrategy, paperStrategyUsesAtr, paperStrategyValid, resolvePaperStrategy, type PaperStrategy } from './paper-strategy'
import type { ReplayInstrument } from './replay-candle-frames'
import type { useChartReplay } from './use-chart-replay'

const noOrders: ManualReplayOrder[] = []
type Mode = 'live' | 'replay'
type Session = { scope: string } & Record<Mode, ManualReplayOrder[]>

export function useManualReplayTrades(open: boolean, scope: string, replay: ReturnType<typeof useChartReplay>,
  source: OhlcBar[], { symbol, generation, precision, ticksAvailable }: ReplayInstrument) {
  const volume = useSimulatedLots(open && ticksAvailable && Boolean(symbol), generation, symbol)
  const [settings, setSettings] = useState(defaultPaperStrategy)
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
  // Keep an observed tick fill when the candle later becomes OHLC. A later
  // touch of the other level must not reverse an already observed outcome.
  if (partial && session?.scope === scope) {
    const fills = trades.filter(trade => trade.exit?.time === partial.bar.time && trade.exit.reason !== 'manual')
    if (fills.length) {
      const next = orders.map(order => {
        const exit = fills.find(trade => trade.id === order.id)?.exit
        const known = order.observedExit
        if (!exit || (known && (known.time < exit.time || (known.time === exit.time && known.frame <= partial.frame)))) return order
        return { ...order, observedExit: { ...exit, frame: partial.frame } }
      })
      if (next.some((order, index) => order !== orders[index])) setSession({ ...session, [mode]: next })
    }
  }
  const { lots, validLots, metadataLoading, usd } = volume
  const canEnter = open && closedCount > 0 && validLots && !metadataLoading && paperStrategyValid(settings)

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
    const needsAtr = paperStrategyUsesAtr(settings)
    const atr = needsAtr ? createAtrCalculator().sync(closedBars, settings.atrPeriod, scope).atr[candleIndex] : undefined
    const atrValue = atr && 'value' in atr && typeof atr.value === 'number' ? atr.value : 0
    if (needsAtr && !(atrValue > 0 && Number.isFinite(atrValue))) {
      setError('ATR is unavailable here. Pick a candle with more price history.')
      return true
    }
    const levels = resolvePaperStrategy(settings, picking, candle.close, 1 / getPipMultiplier(symbol, precision), atrValue)
    if (!levels) {
      setError('The strategy distances do not produce valid prices for this candle.')
      return true
    }
    const order: ManualReplayOrder = {
      id: ++nextId.current, side: picking, ...levels, lots, usd,
      entry: { time, price: candle.close, frame: onTick ? replayPartial.frame : completedCandle },
      entryFrames: onTick ? replayPartial.frames : undefined,
    }
    setSession(current => {
      const scoped = current?.scope === scope ? current : { scope, live: noOrders, replay: noOrders }
      return { ...scoped, [mode]: [...scoped[mode], order] }
    })
    cancelPicking()
    return true
  }, [picking, canEnter, mode, replayPartial, closedBars, closedCount, symbol, precision, scope, lots, usd, settings, cancelPicking])

  const toggleTrade = useCallback((id: number) => setExpanded(previous => {
    const next = new Set(previous[mode])
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return { ...previous, [mode]: next }
  }), [mode])

  function updateStrategy(next: PaperStrategy) {
    if (!paperStrategyValid(next)) return
    setSettings(next)
    setSession(current => {
      if (current?.scope !== scope || !current[mode].length) return current
      const atr = paperStrategyUsesAtr(next) ? createAtrCalculator().sync(source, next.atrPeriod, scope).atr : undefined
      const pip = 1 / getPipMultiplier(symbol, precision)
      const reprice = (order: ManualReplayOrder): ManualReplayOrder => {
        const index = atr ? candleIndex(source, order.entry.time) : -1
        const sample = source[index]?.time === order.entry.time ? atr?.[index - Number(order.entry.frame !== completedCandle)] : undefined
        const entryAtr = sample && 'value' in sample && typeof sample.value === 'number' ? sample.value : 0
        const levels = resolvePaperStrategy(next, order.side, order.entry.price, pip, entryAtr)
        if (!levels) return order.strategyUnavailable ? order : { ...order, strategyUnavailable: true }
        const sameLevels = levels.stop === order.stop && levels.takeProfit === order.takeProfit &&
          JSON.stringify(levels.trail) === JSON.stringify(order.trail)
        if (sameLevels && !order.strategyUnavailable) return order
        // A tick fill belongs to the levels that produced it. The entry,
        // manual exit and entry frames can still be used with the new levels.
        return { ...order, ...levels, strategyUnavailable: undefined, observedExit: sameLevels ? order.observedExit : undefined }
      }
      return { ...current, [mode]: current[mode].map(reprice) }
    })
  }

  return {
    ...volume, mode, settings, updateStrategy, trades, expanded: expanded[mode], toggleTrade,
    strategyEntriesUnavailable: orders.some(order => order.strategyUnavailable),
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
    deleteClosedTrade(id: number) {
      if (!trades.some(trade => trade.id === id && trade.exit)) return
      setSession(current => current?.scope === scope
        ? { ...current, [mode]: current[mode].filter(order => order.id !== id) }
        : current)
      setExpanded(previous => {
        const next = new Set(previous[mode])
        return next.delete(id) ? { ...previous, [mode]: next } : previous
      })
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
