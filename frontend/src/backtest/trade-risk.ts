type Fill = { time: number; price: number }

export type TradeRisk = {
  side: 'long' | 'short'
  entry: Fill
  stop?: number
  stopSteps?: Fill[]
  favorableR?: number
}

export type AtrTrailSettings = {
  stopAtrPeriod: number
  stopAtrMultiplier: number
  atrStepR: number
  atrTrailMoveR: number | null
}

export const defaultAtrTrailSettings: AtrTrailSettings = {
  stopAtrPeriod: 14, stopAtrMultiplier: 2, atrStepR: 1, atrTrailMoveR: null,
}

export function activeTradeStop(trade: Pick<TradeRisk, 'stop' | 'stopSteps'>) {
  return trade.stopSteps?.at(-1)?.price ?? trade.stop
}

export function tradePriceMove({ side, entry }: TradeRisk, price: number) {
  return (price - entry.price) * (side === 'long' ? 1 : -1)
}

export function advanceAtrTrail(trade: TradeRisk, favorable: number, time: number,
  settings?: Pick<AtrTrailSettings, 'atrStepR' | 'atrTrailMoveR'>) {
  const stop = activeTradeStop(trade)
  if (trade.stop === undefined || stop === undefined) return
  const { entry, side } = trade
  const risk = Math.abs(entry.price - trade.stop)
  if (!risk) return
  const rounding = Number.EPSILON * Math.max(Math.abs(entry.price), Math.abs(favorable)) * 4
  const reachedR = (tradePriceMove(trade, favorable) + rounding) / risk
  trade.favorableR = Math.max(trade.favorableR ?? 0, reachedR)
  if (!settings || reachedR < settings.atrStepR) return
  const { atrStepR, atrTrailMoveR } = settings
  const reachedStepR = reachedR - reachedR % atrStepR
  // Custom moves accumulate from the initial -1R stop, capped at the reached step.
  const lockedR = atrTrailMoveR === null ? Math.max(0, reachedStepR - atrStepR) :
    Math.min(reachedStepR, Math.floor(reachedR / atrStepR) * atrTrailMoveR - 1)
  const direction = side === 'long' ? 1 : -1
  const nextStop = entry.price + direction * lockedR * risk
  // Arm the new stop after this candle because its high/low ordering is unknown.
  if ((nextStop - stop) * direction > 0) (trade.stopSteps ??= []).push({ time, price: nextStop })
}
