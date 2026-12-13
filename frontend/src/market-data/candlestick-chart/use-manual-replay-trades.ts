import { useCallback, useMemo, useRef, useState } from 'react'
import { useSimulatedLots } from '../../backtest/use-simulated-lots'
import type { TradeRisk } from '../../backtest/trade-risk'
import { getPipMultiplier } from '../../entry-trade/contracts/entry-trade-types'
import { isTradePriceAligned } from '../../entry-trade/dock/trade-stop-units'
import type { OhlcBar } from '../contracts/OhlcBar'
import { createAtrCalculator } from '../indicators/atr/atr-calculation'
import { candleIndex, completedCandle, projectManualTick, projectManualTrade, type ManualReplayOrder, type PaperLevels } from './manual-replay-trades'
import { findPaperLimitFill, limitTermsAt, type PaperLimit, type WorkingPaperLimit } from './paper-limit-orders'
import { defaultPaperStrategy, paperStrategyUsesAtr, paperStrategyUsesUsd, paperStrategyValid, resolvePaperStrategy, type PaperStrategy } from './paper-strategy'
import type { ReplayInstrument } from './replay-candle-frames'
import type { useChartReplay } from './use-chart-replay'

const noOrders: ManualReplayOrder[] = []
const noLimits: PaperLimit[] = []
type Mode = 'live' | 'replay'
type Book = { orders: ManualReplayOrder[]; limits: PaperLimit[] }
const emptyBook: Book = { orders: noOrders, limits: noLimits }
type Session = { scope: string } & Record<Mode, Book>

export function validPaperLevels(side: TradeRisk['side'], reference: number, levels: PaperLevels, step: number) {
  const direction = side === 'long' ? 1 : -1
  const valid = (price: number | undefined, sign: number) => price === undefined || price === 0 ||
    (price > 0 && isTradePriceAligned(price, step) && (price - reference) * sign > 0)
  return valid(levels.sl, -direction) && valid(levels.tp, direction)
}

export function useManualReplayTrades(open: boolean, scope: string, replay: ReturnType<typeof useChartReplay>,
  source: OhlcBar[], { symbol, generation, precision, ticksAvailable }: ReplayInstrument) {
  const volume = useSimulatedLots(open && ticksAvailable && Boolean(symbol), generation, symbol)
  const [settings, setSettings] = useState(defaultPaperStrategy)
  const [session, setSession] = useState<Session>()
  const [picker, setPicker] = useState<{ scope: string; mode: Mode; side: TradeRisk['side']; comment: string }>()
  const [error, setError] = useState<string>()
  const [expanded, setExpanded] = useState<Partial<Record<Mode, ReadonlySet<number>>>>({})
  const [limitAtr] = useState(createAtrCalculator)
  const nextId = useRef(0)
  if (session && session.scope !== scope) {
    setSession(undefined)
    setExpanded({})
  }
  const mode = replay.end === null ? 'live' : 'replay'
  const picking = open && picker?.scope === scope && picker.mode === mode ? picker.side : undefined
  if (picker && !picking) setPicker(undefined)
  const book = session?.scope === scope ? session[mode] : emptyBook
  const { bars, closedBars, partial: replayPartial, pause } = replay
  const closedCount = mode === 'replay' ? closedBars.length : replay.latest + 1
  const mark = bars.at(-1)
  const livePartial = mode === 'live' && closedCount < bars.length ? mark : undefined
  const partial = useMemo(() => replayPartial ?? (livePartial ? { bar: livePartial, frame: 0 } : undefined), [replayPartial, livePartial])
  const pip = 1 / getPipMultiplier(symbol, precision)
  const priceStep = volume.lotQuote?.price_step ?? 10 ** -precision
  const { lots, validLots, metadataLoading, usd } = volume
  const needsLimitAtr = book.limits.some(limit => !limit.filled && limit.cancelledAt === undefined) && paperStrategyUsesAtr(settings)
  const atrSeries = useMemo(() => needsLimitAtr ? limitAtr.sync(source, settings.atrPeriod, scope).atr : undefined,
    [needsLimitAtr, limitAtr, source, settings.atrPeriod, scope])
  const limitFills = useMemo(() => book.limits.flatMap(limit => {
    if (limit.filled) return [limit.filled]
    const fill = findPaperLimitFill(limit, closedBars, closedCount, partial)
    if (!fill) return []
    const sample = atrSeries?.[candleIndex(source, fill.entry.time) - 1]
    const atr = sample && 'value' in sample ? sample.value : 0
    const resolved = resolvePaperStrategy(settings, limit.side, fill.entry.price, pip, atr, limit.lots, limit.usd)
    if (!resolved) return []
    const levels = fill.terms.levels
    const order: ManualReplayOrder = { ...resolved, id: limit.id, kind: 'limit', side: limit.side, lots: limit.lots,
      comment: limit.comment, usd: limit.usd, entry: fill.entry, entryFrames: fill.frames, limitLevels: levels,
      stop: levels.sl || resolved.stop,
      takeProfit: levels.tp === undefined ? resolved.takeProfit : levels.tp || undefined,
      trail: levels.sl === undefined ? resolved.trail : undefined }
    return [order]
  }), [book.limits, closedBars, closedCount, partial, atrSeries, source, settings, pip])
  const orders = useMemo(() => limitFills.length ? [...book.orders, ...limitFills] : book.orders, [book.orders, limitFills])
  const closedTrades = useMemo(() => orders.map(order => projectManualTrade(order, closedBars, closedCount)), [orders, closedBars, closedCount])
  const trades = useMemo(() => orders.flatMap((order, index) => {
    if (!closedTrades[index] && (!partial || order.entry.frame > partial.frame)) return []
    const trade = partial ? projectManualTick(order, partial, closedTrades[index]) : closedTrades[index]
    return trade ? [trade] : []
  }), [orders, closedTrades, partial])
  const workingLimits = useMemo(() => book.limits.flatMap(limit => {
    const terms = mark && limitTermsAt(limit, mark.time)
    if (!terms || trades.some(trade => trade.id === limit.id)) return []
    const row: WorkingPaperLimit = { ...terms, id: limit.id, side: limit.side, lots: limit.lots, comment: limit.comment, usd: limit.usd }
    return [row]
  }), [book.limits, mark, trades])

  function changeBook(update: (current: Book) => Book) {
    setSession(current => {
      const scoped = current?.scope === scope ? current : { scope, live: emptyBook, replay: emptyBook }
      const next = update(scoped[mode])
      return next === scoped[mode] ? current : { ...scoped, [mode]: next }
    })
  }

  function updateOrder(current: Book, id: number, update: (order: ManualReplayOrder) => ManualReplayOrder) {
    return {
      orders: current.orders.map(order => order.id === id ? update(order) : order),
      limits: current.limits.map(limit => limit.id === id && limit.filled ? { ...limit, filled: update(limit.filled) } : limit),
    }
  }

  if (book.limits.some(limit => !limit.filled && limitFills.some(order => order.id === limit.id))) {
    changeBook(current => ({ ...current, limits: current.limits.map(limit => limit.filled ? limit : {
      ...limit, filled: limitFills.find(order => order.id === limit.id),
    }) }))
  }
  // Keep an observed tick fill when the candle later becomes OHLC. A later
  // touch of the other level must not reverse an already observed outcome.
  if (partial && session?.scope === scope) {
    const fills = trades.filter(trade => trade.exit?.time === partial.bar.time && trade.exit.reason !== 'manual')
    if (fills.length) {
      const frame = partial.frame
      function recordFill(order: ManualReplayOrder) {
        const exit = fills.find(trade => trade.id === order.id)?.exit
        const known = order.observedExit
        if (!exit || (known && (known.time < exit.time || (known.time === exit.time && known.frame <= frame)))) return order
        return { ...order, observedExit: { ...exit, frame } }
      }
      const next = orders.map(recordFill)
      if (next.some((order, index) => order !== orders[index])) changeBook(current => ({
        orders: current.orders.map(recordFill),
        limits: current.limits.map(limit => limit.filled ? { ...limit, filled: recordFill(limit.filled) } : limit),
      }))
    }
  }
  const canEnter = open && closedCount > 0 && validLots && !metadataLoading && paperStrategyValid(settings)
    && (!paperStrategyUsesUsd(settings) || !!usd)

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
    const levels = resolvePaperStrategy(settings, picking, candle.close, pip, atrValue, lots, usd)
    if (!levels) {
      setError('The strategy distances do not produce valid prices for this candle.')
      return true
    }
    const order: ManualReplayOrder = {
      id: ++nextId.current, side: picking, ...levels, lots, usd, kind: 'market', comment: picker?.comment,
      entry: { time, price: candle.close, frame: onTick ? replayPartial.frame : completedCandle },
      entryFrames: onTick ? replayPartial.frames : undefined,
    }
    setSession(current => {
      const scoped = current?.scope === scope ? current : { scope, live: emptyBook, replay: emptyBook }
      const book = scoped[mode]
      return { ...scoped, [mode]: { ...book, orders: [...book.orders, order] } }
    })
    cancelPicking()
    return true
  }, [picking, picker?.comment, canEnter, mode, replayPartial, closedBars, closedCount, pip, scope, lots, usd, settings, cancelPicking])

  const toggleTrade = useCallback((id: number) => setExpanded(previous => {
    const next = new Set(previous[mode])
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return { ...previous, [mode]: next }
  }), [mode])

  function updateStrategy(next: PaperStrategy) {
    if (!paperStrategyValid(next)) return
    setSettings(next)
    changeBook(current => {
      if (!current.orders.length && !current.limits.some(limit => limit.filled)) return current
      const atr = paperStrategyUsesAtr(next) ? createAtrCalculator().sync(source, next.atrPeriod, scope).atr : undefined
      const reprice = (order: ManualReplayOrder): ManualReplayOrder => {
        const index = atr ? candleIndex(source, order.entry.time) : -1
        const sample = source[index]?.time === order.entry.time ? atr?.[index - Number(order.kind === 'limit' || order.entry.frame !== completedCandle)] : undefined
        const entryAtr = sample && 'value' in sample && typeof sample.value === 'number' ? sample.value : 0
        const resolved = resolvePaperStrategy(next, order.side, order.entry.price, pip, entryAtr, order.lots, order.usd)
        const keepStop = order.limitLevels?.sl !== undefined || order.levelEdits?.some(edit => edit.levels.sl !== undefined)
        const keepTarget = order.limitLevels?.tp !== undefined || order.levelEdits?.some(edit => edit.levels.tp !== undefined)
        const levels = resolved && { ...resolved, stop: keepStop ? order.stop : resolved.stop,
          takeProfit: keepTarget ? order.takeProfit : resolved.takeProfit, trail: keepStop ? order.trail : resolved.trail }
        if (!levels) return order.strategyUnavailable ? order : { ...order, strategyUnavailable: true }
        const sameLevels = levels.stop === order.stop && levels.takeProfit === order.takeProfit &&
          JSON.stringify(levels.trail) === JSON.stringify(order.trail)
        if (sameLevels && !order.strategyUnavailable && JSON.stringify(levels.measurement) === JSON.stringify(order.measurement)) return order
        // A tick fill belongs to the levels that produced it. The entry,
        // manual exit and entry frames can still be used with the new levels.
        return { ...order, ...levels, strategyUnavailable: undefined, observedExit: sameLevels ? order.observedExit : undefined }
      }
      return { orders: current.orders.map(reprice), limits: current.limits.map(limit => limit.filled ? {
        ...limit, filled: reprice(limit.filled),
      } : limit) }
    })
  }

  function limitValid(side: TradeRisk['side'], price: number, levels: PaperLevels) {
    if (!mark || price <= 0 || !isTradePriceAligned(price, priceStep)) return false
    const gap = (mark.close - price) * (side === 'long' ? 1 : -1)
    return gap > 0 && validPaperLevels(side, price, levels, priceStep)
  }

  return {
    ...volume, mode, settings, updateStrategy, trades, workingLimits, symbol, priceStep, limitValid, expanded: expanded[mode], toggleTrade,
    strategyEntriesUnavailable: orders.some(order => order.strategyUnavailable),
    markPrice: mark?.close, markTime: mark?.time, picking, canEnter, error,
    cancelPicking, pickEntry,
    startPicking(side: TradeRisk['side'], comment = '') {
      if (!canEnter) return
      pause()
      setError(undefined)
      setPicker({ scope, mode, side, comment })
    },
    placeLimit(side: TradeRisk['side'], price: number, levels: PaperLevels, comment: string) {
      if (!canEnter || !mark || !limitValid(side, price, levels)) return false
      pause()
      cancelPicking()
      const limit: PaperLimit = { id: ++nextId.current, side, lots, usd, comment, terms: [{ time: mark.time, price, levels }] }
      changeBook(current => ({ ...current, limits: [...current.limits, limit] }))
      return true
    },
    editLimit(id: number, price: number, levels: PaperLevels) {
      const limit = workingLimits.find(limit => limit.id === id)
      if (!limit || !mark || !limitValid(limit.side, price, levels)) return false
      pause()
      changeBook(current => ({ ...current, limits: current.limits.map(item => item.id !== id ? item : {
        ...item, filled: undefined, cancelledAt: undefined,
        terms: [...item.terms.filter(terms => terms.time < mark.time), { time: mark.time, price, levels }],
      }) }))
      return true
    },
    cancelLimit(id: number) {
      if (!mark || !workingLimits.some(limit => limit.id === id)) return
      pause()
      changeBook(current => ({ ...current, limits: current.limits.map(limit => limit.id === id ? {
        ...limit, cancelledAt: mark.time, filled: undefined, terms: limit.terms.filter(terms => terms.time <= mark.time),
      } : limit) }))
    },
    editStops(id: number, levels: PaperLevels) {
      const trade = trades.find(item => item.id === id && !item.exit)
      if (!trade || !mark || !validPaperLevels(trade.side, mark.close, levels, priceStep)) return false
      pause()
      changeBook(current => updateOrder(current, id, order => ({ ...order,
        levelEdits: [...(order.levelEdits ?? []).filter(edit => edit.time <= mark.time), { time: mark.time, levels }],
      })))
      return true
    },
    reset() {
      cancelPicking()
      changeBook(() => emptyBook)
      setExpanded(current => ({ ...current, [mode]: undefined }))
    },
    deleteClosedTrade(id: number) {
      if (!trades.some(trade => trade.id === id && trade.exit)) return
      changeBook(current => ({ orders: current.orders.filter(order => order.id !== id), limits: current.limits.filter(limit => limit.id !== id) }))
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
      changeBook(current => updateOrder(current, id, order => mode === 'replay' || !order.manualExit ? { ...order, manualExit } : order))
    },
  }
}
