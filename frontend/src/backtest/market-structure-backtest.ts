import type { OhlcBar } from '../market-data/contracts/OhlcBar'
import { createAtrCalculator } from '../market-data/indicators/atr/atr-calculation'
import { calculateMarketStructure } from '../market-data/indicators/market-structure/market-structure-calculation'
import { defaultMarketStructurePreferences, type MarketStructurePreferences } from '../market-data/indicators/market-structure/market-structure-preferences'

export type BacktestSettings = Pick<MarketStructurePreferences, 'swingStrength' | 'atrBufferPercent' | 'confirmationCloses' | 'failureWindow'> & {
  stopAtrPeriod: number
  stopAtrMultiplier: number
}
export const defaultBacktestSettings: BacktestSettings = {
  swingStrength: 13, atrBufferPercent: 10, confirmationCloses: 3, failureWindow: 3, stopAtrPeriod: 14, stopAtrMultiplier: 2,
}
type Signal = ReturnType<typeof calculateMarketStructure>['signals'][number]
type SignalExit = { reason: 'opposite-break' | 'three-failures'; signalTime: number }
type Fill = { time: number; price: number }

export type BacktestTrade = {
  side: 'long' | 'short'
  entry: Fill & { signalTime: number }
  stop: number
  exit?: Fill & { reason: SignalExit['reason'] | 'atr-stop'; signalTime?: number; profitR: number }
}

export function runMarketStructureBacktest(bars: OhlcBar[], start: number, settings: BacktestSettings) {
  const { signals } = calculateMarketStructure(bars, {
    ...defaultMarketStructurePreferences, ...settings, showAutoTrendlines: false,
  }, { allBarsClosed: true })
  const { atr } = createAtrCalculator().sync(bars, settings.stopAtrPeriod, 'backtest')
  const trades: BacktestTrade[] = []
  let position: BacktestTrade | undefined
  let entryOrder: Signal | undefined
  let exitOrder: SignalExit | undefined
  let attempt: { level: number; failures: number } | undefined

  function closePosition(time: number, price: number, reason: NonNullable<BacktestTrade['exit']>['reason'], signalTime?: number) {
    if (!position) return
    const risk = Math.abs(position.entry.price - position.stop)
    const change = position.side === 'long' ? price - position.entry.price : position.entry.price - price
    position.exit = { time, price, reason, signalTime, profitR: change / risk }
    position = undefined
    exitOrder = undefined
    attempt = undefined
  }

  let signalIndex = signals.findIndex(signal => signal.time >= start)
  if (signalIndex < 0) return { trades }
  for (let index = bars.findIndex(bar => bar.time >= start); index < bars.length; index++) {
    const bar = bars[index]
    if (position) {
      const gapThroughStop = position.side === 'long' ? bar.open <= position.stop : bar.open >= position.stop
      if (gapThroughStop) closePosition(bar.time, bar.open, 'atr-stop')
      else if (exitOrder) closePosition(bar.time, bar.open, exitOrder.reason, exitOrder.signalTime)
    }
    if (entryOrder) {
      const previousAtr = atr[index - 1]
      const risk = previousAtr && 'value' in previousAtr ? previousAtr.value * settings.stopAtrMultiplier : NaN
      if (Number.isFinite(risk) && risk > 0) {
        const side = entryOrder.side === 'high' ? 'long' : 'short'
        position = { side, entry: { signalTime: entryOrder.time, time: bar.time, price: bar.open },
          stop: side === 'long' ? bar.open - risk : bar.open + risk }
        trades.push(position)
      }
      entryOrder = undefined
    }
    if (position && (position.side === 'long' ? bar.low <= position.stop : bar.high >= position.stop)) {
      closePosition(bar.time, position.stop, 'atr-stop')
    }

    // Handle close signals after fills and stops. Market orders can first fill at the next open.
    const first = signalIndex
    while (signals[signalIndex]?.time === bar.time) signalIndex++
    if (first === signalIndex) continue
    const candleSignals = signals.slice(first, signalIndex)
    if (!position) {
      const confirmed = candleSignals.filter(signal => signal.kind === 'confirmed')
      if (confirmed.length === 1) entryOrder = confirmed[0]
      continue
    }

    const side = position.side === 'long' ? 'high' : 'low'
    if (candleSignals.some(signal => signal.kind === 'confirmed' && signal.side !== side)) {
      exitOrder = { reason: 'opposite-break', signalTime: bar.time }
      continue
    }
    for (const signal of candleSignals) {
      if (signal.side !== side || signal.kind === 'sweep' || signal.kind === 'reclaim') continue
      if (attempt && signal.start < attempt.level) continue
      if (attempt?.level !== signal.start || signal.kind === 'confirmed') attempt = { level: signal.start, failures: 0 }
      if ((signal.kind === 'failed' || signal.kind === 'invalidated') && ++attempt.failures === 3) {
        exitOrder = { reason: 'three-failures', signalTime: bar.time }
      }
    }
  }
  return { trades, pendingEntry: entryOrder?.time, pendingExit: exitOrder }
}
