import type { TradeRisk } from '../../backtest/trade-risk'

type DistanceUnit = 'pips' | 'atr'
type TrailKind = 'off' | 'step' | 'atr'

export type PaperStrategy = {
  stop: { unit: DistanceUnit; amount: number }
  target: { unit: DistanceUnit | 'off'; amount: number }
  atrPeriod: number
  trail: {
    kind: TrailKind
    unit: 'r' | 'pips'
    trigger: number
    breakeven: boolean
    lock: number
    repeat: boolean
    interval: number
    move: number
    atrMultiple: number
  }
}

export const defaultPaperStrategy: PaperStrategy = {
  stop: { unit: 'atr', amount: 2 },
  target: { unit: 'off', amount: 2 },
  atrPeriod: 14,
  trail: { kind: 'step', unit: 'r', trigger: 1, breakeven: true, lock: 1, repeat: true, interval: 1, move: 1, atrMultiple: 2 },
}

export type PaperTrail = { trigger: number; lock: number } & (
  { kind: 'step'; repeat?: { interval: number; move: number } } |
  { kind: 'atr'; period: number; multiplier: number; entryAtr: number }
)

export function paperStrategyUsesAtr({ stop, target, trail }: PaperStrategy) {
  return stop.unit === 'atr' || target.unit === 'atr' || trail.kind === 'atr'
}

const positive = (value: number) => Number.isFinite(value) && value > 0

export function paperStrategyValid(settings: PaperStrategy) {
  const { atrPeriod, stop, target, trail } = settings
  const validAtr = !paperStrategyUsesAtr(settings) || (Number.isInteger(atrPeriod) && atrPeriod >= 1 && atrPeriod <= 1000)
  const validTrail = trail.kind === 'off' || (positive(trail.trigger) && (trail.breakeven || (Number.isFinite(trail.lock) && trail.lock <= trail.trigger)) &&
    (trail.kind === 'atr' ? positive(trail.atrMultiple) : !trail.repeat || (positive(trail.interval) && positive(trail.move))))
  return validAtr && validTrail && positive(stop.amount) && (target.unit === 'off' || positive(target.amount))
}

/** Resolve prices and step distances once, against the entry ATR and original risk. */
export function resolvePaperStrategy(settings: PaperStrategy, side: TradeRisk['side'], price: number, pip: number, atr: number) {
  if (!paperStrategyValid(settings)) return
  const direction = side === 'long' ? 1 : -1
  const { stop: initialStop, target, trail: rule } = settings
  const distance = (unit: DistanceUnit, amount: number) => amount * (unit === 'pips' ? pip : atr)
  const risk = distance(initialStop.unit, initialStop.amount)
  const stop = price - direction * risk
  const targetDistance = target.unit === 'off' ? undefined : distance(target.unit, target.amount)
  const takeProfit = targetDistance === undefined ? undefined : price + direction * targetDistance
  if (!positive(risk) || !Number.isFinite(stop) || stop === price ||
    (targetDistance !== undefined && (!positive(targetDistance) || !Number.isFinite(takeProfit) || takeProfit === price))) return

  const unit = rule.unit === 'r' ? Math.abs(price - stop) : pip
  const trigger = rule.trigger * unit
  const lock = rule.breakeven ? 0 : rule.lock * unit
  const trail: PaperTrail | undefined = rule.kind === 'step'
    ? { kind: 'step', trigger, lock, repeat: rule.repeat ? { interval: rule.interval * unit, move: rule.move * unit } : undefined }
    : rule.kind === 'atr' ? { kind: 'atr', trigger, lock, period: settings.atrPeriod, multiplier: rule.atrMultiple, entryAtr: atr } : undefined
  if (trail && (!positive(trail.trigger) || !Number.isFinite(trail.lock) ||
    (trail.kind === 'step' && trail.repeat && (!positive(trail.repeat.interval) || !positive(trail.repeat.move))) ||
    (trail.kind === 'atr' && !positive(trail.entryAtr)))) return
  return { stop, takeProfit, trail }
}
