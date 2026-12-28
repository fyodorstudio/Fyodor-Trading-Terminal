import { useCallback, useMemo, useRef, useState } from 'react'
import { chartClockToUtc, utcToChartClock, type ChartClockScope } from '../../appearance/time-display/chart-clock'
import { useSimulatedLots } from '../../backtest/use-simulated-lots'
import type { TradeRisk } from '../../backtest/trade-risk'
import { getPipMultiplier } from '../../entry-trade/contracts/entry-trade-types'
import { isTradePriceAligned } from '../../entry-trade/dock/trade-stop-units'
import { timeframeToSeconds } from '../chart-drawings/position-drawing-geometry'
import type { ChartTimeframe } from '../contracts/ChartTimeframe'
import type { SymbolQuote } from '../contracts/SymbolQuote'
import { nextNewYorkRolloverCutoff } from '../market-watch/forex-sessions'
import { applyPaperLevelEdit, completedCandle, paperLadderEdit, paperMilestoneGuides, projectManualTick, projectManualTrade,
  type ManualReplayOrder, type ManualReplayTrade, type PaperLadderField, type PaperLevelEdit, type PaperLevels, type PaperLevelUnits, type PaperPartialBar } from './manual-replay-trades'
import { findPaperLimitFill, limitTermsAt, type PaperLimit, type WorkingPaperLimit } from './paper-limit-orders'
import { alignPaperMaCrosses, defaultPaperStrategy, paperStrategyError, paperStrategyUsesCash, paperMaCrosses,
  resolvePaperStrategy, type PaperStrategy, type PaperMaCrosses, type PaperMaRule } from './paper-strategy'
import type { ReplayInstrument } from './replay-candle-frames'
import type { useChartReplay } from './use-chart-replay'
import { useMaHistory, type MaHistoryRequest } from '../indicators/ma/use-ma-history'

const noOrders: ManualReplayOrder[] = []
const noLimits: PaperLimit[] = []
const noMaCrosses: (PaperMaCrosses | undefined)[] = []
type Mode = 'live' | 'replay'
type Book = { orders: ManualReplayOrder[]; limits: PaperLimit[] }
const emptyBook: Book = { orders: noOrders, limits: noLimits }
type Session = { scope: string } & Record<Mode, Book>
const maWarmup = ({ first, second }: PaperMaRule) => {
  const period = Math.max(first.length, second.length)
  return Math.max(period + 1, Math.min(5000, period * 3))
}

function updateOrder(current: Book, id: number, update: (order: ManualReplayOrder) => ManualReplayOrder): Book {
  return {
    orders: current.orders.map(order => order.id === id ? update(order) : order),
    limits: current.limits.map(limit => limit.id === id && limit.filled ? { ...limit, filled: update(limit.filled) } : limit),
  }
}

export function validPaperLevels(side: TradeRisk['side'], reference: number, levels: PaperLevels, step: number) {
  const direction = side === 'long' ? 1 : -1
  const valid = (price: number | undefined, sign: number) => price === undefined || price === 0 ||
    (price > 0 && isTradePriceAligned(price, step) && (price - reference) * sign > 0)
  return valid(levels.sl, -direction) && valid(levels.tp, direction)
}

export function useManualReplayTrades(open: boolean, scope: string, replay: ReturnType<typeof useChartReplay>,
  { symbol, timeframe, generation, precision, ticksAvailable, terminalId }: ReplayInstrument & { timeframe: ChartTimeframe },
  { brokerId, brokerOffsetSeconds }: ChartClockScope, quote: SymbolQuote | null) {
  const volume = useSimulatedLots(open && ticksAvailable && Boolean(symbol), generation, symbol, terminalId)
  const [settings, setSettings] = useState<PaperStrategy>(defaultPaperStrategy)
  const [session, setSession] = useState<Session>()
  const [picker, setPicker] = useState<{ scope: string; mode: Mode; side: TradeRisk['side']; comment: string }>()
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
  const book = session?.scope === scope ? session[mode] : emptyBook
  const { bars, closedBars, partial: replayPartial, pause } = replay
  const closedCount = mode === 'replay' ? closedBars.length : replay.latest + 1
  const mark = bars.at(-1)
  const livePartial = mode === 'live' && closedCount < bars.length ? mark : undefined
  const chartStep = timeframeToSeconds(timeframe)
  const partial = useMemo<PaperPartialBar | undefined>(() => {
    if (replayPartial || !livePartial) return replayPartial
    const at = quote?.tickChartTime
    const tick = quote?.symbol === symbol && at !== undefined && at >= livePartial.time && at < livePartial.time + chartStep &&
      Number.isFinite(quote.ask) && quote.ask >= quote.bid && quote.bid > 0 ? { time: at, bid: quote.bid, ask: quote.ask } : undefined
    return { bar: livePartial, frame: 0, quote: tick }
  }, [replayPartial, livePartial, quote, symbol, chartStep])
  const pip = 1 / getPipMultiplier(symbol, precision)
  const priceStep = volume.lotQuote?.price_step ?? 10 ** -precision
  const { lots, validLots, metadataLoading, usd } = volume
  const limitFills = useMemo(() => book.limits.flatMap(limit => {
    if (limit.filled) return [limit.filled]
    const fill = findPaperLimitFill(limit, closedBars, closedCount, partial)
    if (!fill) return []
    const resolved = resolvePaperStrategy(settings, limit.side, fill.entry.price, pip, limit.lots, limit.usd)
    if (!resolved) return []
    const levels = fill.terms.levels
    const order: ManualReplayOrder = { ...resolved, id: limit.id, kind: 'limit', side: limit.side, lots: limit.lots,
      comment: limit.comment, usd: limit.usd, entry: fill.entry, entryFrames: fill.frames, limitLevels: levels,
      stop: levels.sl === undefined ? resolved.stop : levels.sl || undefined,
      takeProfit: levels.tp === undefined ? resolved.takeProfit : levels.tp || undefined,
      trail: levels.sl === undefined ? resolved.trail : undefined }
    return [order]
  }), [book.limits, closedBars, closedCount, partial, settings, pip])
  const orders = useMemo(() => limitFills.length ? [...book.orders, ...limitFills] : book.orders, [book.orders, limitFills])
  const lastClosed = closedBars[closedCount - 1]?.time
  const visibleTime = partial?.bar.time ?? lastClosed
  const observedThrough = replay.end ?? (livePartial ? Math.min(replay.observedTime, livePartial.time + chartStep) :
    lastClosed === undefined ? undefined : lastClosed + chartStep)
  const demands = useMemo(() => {
    const requests = new Map<ChartTimeframe, MaHistoryRequest>()
    if (visibleTime === undefined || observedThrough === undefined) return []
    for (const order of orders) {
      const ma = order.crossover
      const frame = ma?.timeframe
      if (!ma || !frame || frame === timeframe || order.entry.time > visibleTime) continue
      const step = timeframeToSeconds(frame)
      const through = Math.floor(observedThrough / step) * step
      const prior = requests.get(frame)
      requests.set(frame, { timeframe: frame, through, from: Math.min(prior?.from ?? Infinity, order.entry.time),
        warmup: Math.max(prior?.warmup ?? 0, maWarmup(ma)) })
    }
    return [...requests.values()]
  }, [orders, visibleTime, observedThrough, timeframe])
  const { rows: maHistory, status: maHistoryStatus } = useMaHistory(scope, symbol, generation, demands)
  const maCrosses = useMemo(() => {
    if (!orders.some(order => order.crossover)) return noMaCrosses
    const rules = new Map<string, PaperMaCrosses>()
    return orders.map(order => {
      if (!order.crossover || observedThrough === undefined) return undefined
      const frame = order.crossover.timeframe
      const alternate = frame && frame !== timeframe ? maHistory[frame] : undefined
      if (frame && frame !== timeframe && (!alternate || alternate.from > order.entry.time || alternate.warmup < maWarmup(order.crossover)))
        return undefined
      const key = JSON.stringify(order.crossover)
      let crosses = rules.get(key)
      if (!crosses) {
        const source = alternate?.bars ?? closedBars
        crosses = alignPaperMaCrosses(paperMaCrosses(source, order.crossover), source, frame ?? timeframe, bars, timeframe, observedThrough)
        rules.set(key, crosses)
      }
      return crosses
    })
  }, [orders, closedBars, bars, timeframe, observedThrough, maHistory])
  const rollovers = useMemo(() => orders.map(({ entry, entryFrames, kind, closeBeforeRollover }) => {
    if (!closeBeforeRollover) return undefined
    const entryFrame = entryFrames?.[entry.frame - Number(kind !== 'limit')]
    const elapsed = entryFrame ? entryFrame[0] / 1000 : chartStep
    const clock = { brokerId, brokerOffsetSeconds }
    const utc = chartClockToUtc((entry.time + elapsed) * 1000, clock)
    if (utc === null) return undefined
    const cutoff = utcToChartClock(nextNewYorkRolloverCutoff(utc), clock)
    return cutoff === null ? undefined : cutoff / 1000
  }), [orders, chartStep, brokerId, brokerOffsetSeconds])
  const closedTrades = useMemo(() => orders.map((order, index) => projectManualTrade(order, closedBars, closedCount, maCrosses[index], rollovers[index])),
    [orders, closedBars, closedCount, maCrosses, rollovers])
  const trades = useMemo(() => orders.flatMap((order, index) => {
    if (!closedTrades[index] && (!partial || order.entry.frame > partial.frame)) return []
    const trade = partial ? projectManualTick(order, partial, closedTrades[index], maCrosses[index], rollovers[index]) : closedTrades[index]
    return trade ? [{ ...trade, pendingMilestones: paperMilestoneGuides(trade) }] : []
  }), [orders, closedTrades, partial, maCrosses, rollovers])
  const workingLimits = useMemo(() => book.limits.flatMap(limit => {
    const terms = mark && limitTermsAt(limit, mark.time)
    if (!terms || trades.some(trade => trade.id === limit.id)) return []
    const row: WorkingPaperLimit = { ...terms, id: limit.id, side: limit.side, lots: limit.lots, comment: limit.comment, usd: limit.usd }
    return [row]
  }), [book.limits, mark, trades])

  const changeBook = useCallback((update: (current: Book) => Book) => {
    setSession(current => {
      const scoped = current?.scope === scope ? current : { scope, live: emptyBook, replay: emptyBook }
      const next = update(scoped[mode])
      return next === scoped[mode] ? current : { ...scoped, [mode]: next }
    })
  }, [scope, mode])

  if (book.limits.some(limit => !limit.filled && limitFills.some(order => order.id === limit.id))) {
    changeBook(current => ({ ...current, limits: current.limits.map(limit => limit.filled ? limit : {
      ...limit, filled: limitFills.find(order => order.id === limit.id),
    }) }))
  }
  // Keep an observed tick fill when the candle later becomes OHLC. A later
  // touch of the other level must not reverse an already observed outcome.
  if (partial && session?.scope === scope) {
    const fills = trades.filter(({ exit }) => exit && (exit.chartTime ?? exit.time) === partial.bar.time &&
      exit.reason !== 'manual' && exit.reason !== 'ma-crossover')
    if (fills.length) {
      const frame = partial.frame
      function recordFill(order: ManualReplayOrder) {
        const exit = fills.find(trade => trade.id === order.id)?.exit
        const known = order.observedExit
        if (!exit || (known && (known.time < exit.time || (known.time === exit.time && known.frame <= frame)))) return order
        return { ...order, observedExit: { ...exit, frame, at: exit.reason === 'rollover' ? exit.time : observedThrough } }
      }
      const next = orders.map(recordFill)
      if (next.some((order, index) => order !== orders[index])) changeBook(current => ({
        orders: current.orders.map(recordFill),
        limits: current.limits.map(limit => limit.filled ? { ...limit, filled: recordFill(limit.filled) } : limit),
      }))
    }
  }
  const validSettings = !paperStrategyError(settings)
  const needsUsd = paperStrategyUsesCash(settings)
  const canEnter = open && closedCount > 0 && validLots && !metadataLoading && validSettings && (!needsUsd || !!usd)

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
    const levels = resolvePaperStrategy(settings, picking, candle.close, pip, lots, usd)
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

  const showTradeLevels = useCallback((id: number, open: boolean) => setExpanded(previous =>
    ({ ...previous, [mode]: open ? new Set([id]) : undefined })), [mode])

  const ladderEdit = useCallback((trade: ManualReplayTrade, field: PaperLadderField, price: number) => mark && isTradePriceAligned(price, priceStep)
    ? paperLadderEdit(trade, field, price, mark.close, mark.time, partial?.frame ?? completedCandle) : undefined, [mark, priceStep, partial?.frame])

  const previewLadder = useCallback((trade: ManualReplayTrade, field: PaperLadderField, price: number) => {
    const edit = ladderEdit(trade, field, price)
    if (!edit) return
    const preview = { ...trade }
    applyPaperLevelEdit(preview, edit)
    preview.pendingMilestones = paperMilestoneGuides(preview)
    return preview
  }, [ladderEdit])

  const recordLevelEdit = useCallback((id: number, edit: PaperLevelEdit) => {
    const frames = partial?.frames
    changeBook(book => updateOrder(book, id, order => {
      const priorEdits = (order.levelEdits ?? []).filter(prior => prior.time < edit.time ||
        (prior.time === edit.time && (prior.frame ?? 0) <= (edit.frame ?? 0)))
      // A typed edit from the old editor has no frame. Keep it ahead of the new edit at this replay point.
      const ordered = frames ? priorEdits.map(prior => prior.time === edit.time && prior.frame === undefined
        ? { ...prior, frame: edit.frame, frames } : prior) : priorEdits
      return { ...order, levelEdits: [...ordered, { ...edit, frames }] }
    }))
  }, [changeBook, partial?.frames])

  const editLadder = useCallback((trade: ManualReplayTrade, field: PaperLadderField, price: number) => {
    const current = trades.find(item => item.id === trade.id)
    const edit = current && ladderEdit(current, field, price)
    if (edit) recordLevelEdit(trade.id, edit)
  }, [recordLevelEdit, ladderEdit, trades])

  function updateStrategy(next: PaperStrategy) {
    if (paperStrategyError(next)) return
    setSettings(next)
    changeBook(current => {
      if (!current.orders.length && !current.limits.some(limit => limit.filled)) return current
      const reprice = (order: ManualReplayOrder): ManualReplayOrder => {
        const resolved = resolvePaperStrategy(next, order.side, order.entry.price, pip, order.lots, order.usd)
        const keepStop = order.limitLevels?.sl !== undefined || order.levelEdits?.some(edit => edit.levels.sl !== undefined || edit.strategy)
        const keepTarget = order.limitLevels?.tp !== undefined || order.levelEdits?.some(edit => edit.levels.tp !== undefined)
        const keepTrail = order.limitLevels?.sl !== undefined || order.levelEdits?.some(edit => edit.strategy?.trail)
        const levels = resolved && { ...resolved, stop: keepStop ? order.stop : resolved.stop,
          takeProfit: keepTarget ? order.takeProfit : resolved.takeProfit, trail: keepTrail ? order.trail : resolved.trail }
        if (!levels) return order.strategyUnavailable ? order : { ...order, strategyUnavailable: true }
        const sameLevels = levels.stop === order.stop && levels.takeProfit === order.takeProfit &&
          JSON.stringify(levels.trail) === JSON.stringify(order.trail)
        const sameRollover = levels.closeBeforeRollover === order.closeBeforeRollover
        if (sameLevels && sameRollover && !order.strategyUnavailable && JSON.stringify(levels.measurement) === JSON.stringify(order.measurement)
          && JSON.stringify(levels.crossover) === JSON.stringify(order.crossover)) return order
        // A tick fill belongs to the levels that produced it. The entry,
        // manual exit and entry frames can still be used with the new levels.
        return { ...order, ...levels, strategyUnavailable: undefined,
          observedExit: (order.observedExit?.reason === 'rollover' ? sameRollover : sameLevels) ? order.observedExit : undefined }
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
    ...volume, mode, settings, updateStrategy, timeframe, maHistoryStatus,
    trades, workingLimits, symbol, priceStep, limitValid, expanded: expanded[mode], showTradeLevels,
    previewLadder, editLadder, startLadderEdit: pause,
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
    editStops(id: number, levels: PaperLevels, units?: PaperLevelUnits) {
      const trade = trades.find(item => item.id === id && !item.exit)
      if (!trade || !mark || !validPaperLevels(trade.side, mark.close, levels, priceStep)) return false
      pause()
      recordLevelEdit(id, { time: mark.time, frame: partial?.frame ?? completedCandle, levels, units })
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
      const manualExit = { time: mark.time, price: mark.close, frame: partial?.frame ?? completedCandle, bar: partial?.bar, at: observedThrough }
      changeBook(current => updateOrder(current, id, order => mode === 'replay' || !order.manualExit ? { ...order, manualExit } : order))
    },
  }
}
