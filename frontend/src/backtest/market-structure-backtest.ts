import type { OhlcBar } from '../market-data/contracts/OhlcBar'
import { createAtrCalculator } from '../market-data/indicators/atr/atr-calculation'
import { defaultEfficiencyRatioLength, efficiencyRatio } from '../market-data/indicators/efficiency-ratio/efficiency-ratio-calculation'
import { calculateMarketStructure, swingKey } from '../market-data/indicators/market-structure/market-structure-calculation'
import {
  defaultMarketStructurePreferences, marketStructureDetectionSettings, type MarketStructureDetectionSettings,
} from '../market-data/indicators/market-structure/market-structure-preferences'

export type InternalBreakAction = 'enter' | 'ignore' | 'wait'

type BacktestTradeSettings = {
  allowMultiplePositions: boolean
  stopAtrPeriod: number
  stopAtrMultiplier: number
  enterBreakout: boolean
  internalBreakAction: InternalBreakAction
  useEfficiencyFilter: boolean
  efficiencyLookback: number
  efficiencyThreshold: number
  enterSweep: boolean
  sweepSafeguard: boolean
  enterRejection: boolean
  exitOppositeBreakout: boolean
  exitFailedBreakouts: boolean
  failedBreakoutLimit: number
  useAtrStop: boolean
  useAtrStepTrail: boolean
  atrStepR: number
  atrTrailMoveR: number | null
  useTakeProfit: boolean
  takeProfitR: number
}
export type BacktestSettings = MarketStructureDetectionSettings & BacktestTradeSettings
export const defaultBacktestTradeSettings: BacktestTradeSettings = {
  allowMultiplePositions: false,
  stopAtrPeriod: 14, stopAtrMultiplier: 2,
  enterBreakout: true, enterSweep: false, enterRejection: false, exitOppositeBreakout: true, exitFailedBreakouts: true,
  sweepSafeguard: false,
  internalBreakAction: 'enter',
  useEfficiencyFilter: false, efficiencyLookback: defaultEfficiencyRatioLength, efficiencyThreshold: 0.40,
  useAtrStop: true, useAtrStepTrail: false,
  failedBreakoutLimit: 3, atrStepR: 1, atrTrailMoveR: null,
  useTakeProfit: false, takeProfitR: 2,
}
export const defaultBacktestSettings: BacktestSettings = {
  ...marketStructureDetectionSettings(defaultMarketStructurePreferences),
  ...defaultBacktestTradeSettings,
  swingStrength: 13,
}
type Signal = ReturnType<typeof calculateMarketStructure>['signals'][number]
// Keep the original three-failure reason readable in saved runs.
type SignalExit = { reason: 'opposite-break' | 'failed-breakouts' | 'three-failures' | 'safeguard-internal-break'; signalTime: number }
type Fill = { time: number; price: number }

function selectEntrySignal(signals: Signal[]) {
  const first = signals[0]
  if (!first || signals.some(signal => signal.side !== first.side)) return undefined
  const direction = first.side === 'high' ? 1 : -1
  return signals.reduce((outer, signal) => (signal.price - outer.price) * direction > 0 ? signal : outer)
}

export type BacktestTrade = {
  side: 'long' | 'short'
  entry: Fill & { signalTime: number; reason?: 'breakout' | 'sweep' | 'rejection' }
  stop?: number
  atrRisk?: number
  takeProfit?: number
  stopSteps?: Fill[]
  favorableR?: number
  exit?: Fill & { reason: SignalExit['reason'] | 'atr-stop' | 'take-profit'; signalTime?: number; profitR?: number }
}

type OpenPosition = {
  trade: BacktestTrade
  failuresByLevel: Map<string, number>
  latestAttempt: number
  exitOrder?: SignalExit
}

type BacktestResult = {
  trades: BacktestTrade[]
  pendingEntry?: number
  pendingExit?: SignalExit
  pendingExits?: Partial<Record<number, SignalExit>>
}

export function activeBacktestStop(trade: Pick<BacktestTrade, 'stop' | 'stopSteps'>) {
  return trade.stopSteps?.at(-1)?.price ?? trade.stop
}

export function backtestPriceMove(trade: BacktestTrade, price: number) {
  return (price - trade.entry.price) * (trade.side === 'long' ? 1 : -1)
}

export function backtestTakeProfitReached({ side, takeProfit }: BacktestTrade, price: number) {
  return takeProfit !== undefined && (side === 'long' ? price >= takeProfit : price <= takeProfit)
}

export function backtestProfitR(trade: BacktestTrade, price: number) {
  const risk = trade.stop === undefined ? trade.atrRisk : Math.abs(trade.entry.price - trade.stop)
  if (risk === undefined || !Number.isFinite(risk) || risk <= 0) return undefined
  const result = backtestPriceMove(trade, price) / risk
  return Number.isFinite(result) ? result : undefined
}

export function runMarketStructureBacktest(bars: OhlcBar[], start: number, settings: BacktestSettings): BacktestResult {
  const trades: BacktestTrade[] = []
  if (!settings.enterBreakout && !settings.enterSweep && !settings.enterRejection) return { trades }
  const internalBreakAction = settings.internalBreakAction ?? defaultBacktestTradeSettings.internalBreakAction
  const sweepSafeguard = settings.enterSweep && settings.sweepSafeguard
  const { signals } = calculateMarketStructure(bars, {
    ...defaultMarketStructurePreferences, ...settings, showAutoTrendlines: false,
  }, { allBarsClosed: true, includeBreakoutContext: sweepSafeguard || (settings.enterBreakout && internalBreakAction !== 'enter') })
  const { atr } = createAtrCalculator().sync(bars, settings.stopAtrPeriod, 'backtest')
  const trailMoveR = settings.atrTrailMoveR ?? null
  const positions = new Set<OpenPosition>()
  let entryOrder: Signal | undefined
  let waitingBreakout: Signal | undefined
  const trackMultiple = settings.keepOuterLevels || settings.secondarySwingStrength > settings.swingStrength ||
    (settings.reactivateRetestedZones && settings.rejectionMode !== 'off' && settings.zoneTolerancePercent > 0)

  function closePosition(position: OpenPosition, time: number, price: number, reason: NonNullable<BacktestTrade['exit']>['reason'], signalTime?: number) {
    const { trade } = position
    const profitR = backtestProfitR(trade, price)
    trade.exit = { time, price, reason, signalTime, profitR }
    if (profitR !== undefined && trade.stop !== undefined) trade.favorableR = Math.max(trade.favorableR ?? 0, profitR)
    positions.delete(position)
  }

  function checkExitSignals(position: OpenPosition, candleSignals: Signal[], signalTime: number) {
    const { trade, failuresByLevel } = position
    if (sweepSafeguard && trade.entry.reason === 'sweep' &&
      candleSignals.some(signal => signal.kind === 'confirmed' && signal.breakoutContext?.kind === 'internal')) {
      position.exitOrder = { reason: 'safeguard-internal-break', signalTime }
      return
    }
    const side = trade.side === 'long' ? 'high' : 'low'
    if (settings.exitOppositeBreakout && candleSignals.some(signal => signal.kind === 'confirmed' && signal.side !== side)) {
      position.exitOrder = { reason: 'opposite-break', signalTime }
      return
    }
    if (!settings.exitFailedBreakouts) return
    for (const signal of candleSignals) {
      if (signal.side !== side || signal.kind === 'sweep' || signal.kind === 'reclaim' || signal.kind === 'rejection') continue
      if (!trackMultiple) {
        if (signal.start < position.latestAttempt) continue
        if (signal.start > position.latestAttempt) failuresByLevel.clear()
        position.latestAttempt = signal.start
      }
      const key = swingKey(signal)
      if (signal.kind === 'confirmed') failuresByLevel.delete(key)
      if (signal.kind === 'failed' || signal.kind === 'invalidated') {
        const failures = (failuresByLevel.get(key) ?? 0) + 1
        failuresByLevel.set(key, failures)
        if (failures === settings.failedBreakoutLimit) position.exitOrder = { reason: 'failed-breakouts', signalTime }
      }
    }
  }

  let signalIndex = signals.findIndex(signal => signal.time >= start)
  if (signalIndex < 0) return { trades }
  for (let index = bars.findIndex(bar => bar.time >= start); index < bars.length; index++) {
    const bar = bars[index]
    for (const position of positions) {
      const { trade, exitOrder } = position
      const stop = activeBacktestStop(trade)
      const gapThroughStop = stop !== undefined && (trade.side === 'long' ? bar.open <= stop : bar.open >= stop)
      if (gapThroughStop) closePosition(position, bar.time, bar.open, 'atr-stop')
      else if (backtestTakeProfitReached(trade, bar.open)) closePosition(position, bar.time, bar.open, 'take-profit')
      else if (exitOrder) closePosition(position, bar.time, bar.open, exitOrder.reason, exitOrder.signalTime)
    }
    if (entryOrder) {
      const previousAtr = atr[index - 1]
      const risk = previousAtr && 'value' in previousAtr ? previousAtr.value * settings.stopAtrMultiplier : 0
      const atrRisk = Number.isFinite(risk) && risk > 0 ? risk : undefined
      const reason = entryOrder.kind === 'sweep' ? 'sweep' : entryOrder.kind === 'rejection' ? 'rejection' : 'breakout'
      const side = entryOrder.side === (reason === 'breakout' ? 'high' : 'low') ? 'long' : 'short'
      const direction = side === 'long' ? 1 : -1
      const stop = settings.useAtrStop && atrRisk !== undefined ? bar.open - direction * atrRisk : undefined
      const initialRisk = stop === undefined ? atrRisk : Math.abs(bar.open - stop)
      const target = settings.useTakeProfit && initialRisk !== undefined
        ? bar.open + direction * initialRisk * settings.takeProfitR : undefined
      if ((!settings.useAtrStop || stop !== undefined) && (!settings.useTakeProfit ||
        (target !== undefined && Number.isFinite(target) && (target - bar.open) * direction > 0))) {
        const trade: BacktestTrade = { side, entry: { signalTime: entryOrder.time, time: bar.time, price: bar.open, reason },
          stop,
          atrRisk: settings.useAtrStop ? undefined : atrRisk,
          ...(target === undefined ? {} : { takeProfit: target }),
          favorableR: settings.useAtrStop ? 0 : undefined }
        positions.add({ trade, failuresByLevel: new Map(), latestAttempt: -Infinity })
        trades.push(trade)
      }
      entryOrder = undefined
    }
    for (const position of positions) {
      const { trade } = position
      const { side, entry, takeProfit } = trade
      const stop = activeBacktestStop(trade)
      const favorable = side === 'long' ? bar.high : bar.low
      // If both prices are touched after the open, OHLC does not establish which came first.
      if (stop !== undefined && (side === 'long' ? bar.low <= stop : bar.high >= stop)) {
        closePosition(position, bar.time, stop, 'atr-stop')
      } else if (takeProfit !== undefined && backtestTakeProfitReached(trade, favorable)) {
        closePosition(position, bar.time, takeProfit, 'take-profit')
      } else if (stop !== undefined && trade.stop !== undefined) {
        const risk = Math.abs(entry.price - trade.stop)
        const move = backtestPriceMove(trade, favorable)
        if (risk) {
          const rounding = Number.EPSILON * Math.max(Math.abs(entry.price), Math.abs(favorable)) * 4
          const reachedR = (move + rounding) / risk
          trade.favorableR = Math.max(trade.favorableR ?? 0, reachedR)
          if (settings.useAtrStepTrail && reachedR >= settings.atrStepR) {
            const reachedStepR = reachedR - reachedR % settings.atrStepR
            // Custom moves accumulate from the initial -1R stop, capped at the reached step.
            const lockedR = trailMoveR === null ? Math.max(0, reachedStepR - settings.atrStepR) :
              Math.min(reachedStepR, Math.floor(reachedR / settings.atrStepR) * trailMoveR - 1)
            const direction = side === 'long' ? 1 : -1
            const nextStop = entry.price + direction * lockedR * risk
            // The high/low ordering is unknown. Arm the new stop after this candle.
            if ((nextStop - stop) * direction > 0) (trade.stopSteps ??= []).push({ time: bar.time, price: nextStop })
          }
        }
      }
    }

    // Handle close signals after fills and stops. Market orders can first fill at the next open.
    const first = signalIndex
    while (signals[signalIndex]?.time === bar.time) signalIndex++
    if (first === signalIndex && !waitingBreakout) continue
    const candleSignals = signals.slice(first, signalIndex)
    for (const position of positions) checkExitSignals(position, candleSignals, bar.time)
    if (positions.size && !settings.allowMultiplePositions) continue

    const confirmed = settings.enterBreakout ? candleSignals.filter(signal => signal.kind === 'confirmed') : []
    // Every confirmation requires consecutive closes. End the ER window before the first of them.
    const breakoutPasses = confirmed.length > 0 && (!settings.useEfficiencyFilter ||
      (efficiencyRatio(bars, index - settings.confirmationCloses, settings.efficiencyLookback) ?? 0) > settings.efficiencyThreshold)
    const breakouts = breakoutPasses ? confirmed.filter(signal =>
      internalBreakAction === 'enter' || signal.breakoutContext?.kind !== 'internal') : []
    const context = waitingBreakout?.breakoutContext
    if (waitingBreakout && context?.kind === 'internal') {
      const { side, price } = waitingBreakout
      const direction = side === 'high' ? 1 : -1
      if ((bar.close - price) * direction < 0 || confirmed.some(signal => signal.side !== side)) {
        waitingBreakout = undefined
      } else if ((bar.close - context.olderLevel.price) * direction > 0) {
        breakouts.push({ ...context.olderLevel, time: bar.time, kind: 'confirmed' })
        waitingBreakout = undefined
      }
    }
    const sweeps = settings.enterSweep ? candleSignals.filter(signal => signal.kind === 'sweep') : []
    const entries = breakouts.length ? breakouts : sweeps.length ? sweeps :
      settings.enterRejection ? candleSignals.filter(signal => signal.kind === 'rejection') : []
    entryOrder = selectEntrySignal(entries)
    if (entryOrder) {
      waitingBreakout = undefined
    } else if (!entries.length && !waitingBreakout && internalBreakAction === 'wait' && breakoutPasses) {
      const internal = selectEntrySignal(confirmed)
      if (internal?.breakoutContext?.kind === 'internal') waitingBreakout = internal
    }
  }
  const result = { trades, pendingEntry: entryOrder?.time }
  if (!settings.allowMultiplePositions) {
    return { ...result, pendingExit: positions.values().next().value?.exitOrder }
  }
  const pendingExits: BacktestResult['pendingExits'] = {}
  for (const { trade, exitOrder } of positions) {
    if (exitOrder) pendingExits[trade.entry.time] = exitOrder
  }
  return { ...result, pendingExits }
}
