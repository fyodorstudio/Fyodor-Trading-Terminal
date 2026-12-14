import type { TradeRisk } from '../../backtest/trade-risk'
import type { BacktestRun } from '../../backtest/backtest-run'

export type DistanceUnit = 'usd' | 'pips' | 'atr'
export type PaperMeasurement = { stopUnit: DistanceUnit | 'cnt'; targetUnit: DistanceUnit | 'cnt'; pip: number; atr: number }
type TrailKind = 'step' | 'atr'

export type PaperStrategy = {
  stop: { unit: DistanceUnit; amount: number }
  target: { unit: DistanceUnit; amount: number; enabled: boolean }
  atrPeriod: number
  trail: {
    enabled: boolean
    kind: TrailKind
    unit: 'r' | 'pips' | 'usd'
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
  target: { unit: 'pips', amount: 2, enabled: false },
  atrPeriod: 14,
  trail: { enabled: true, kind: 'step', unit: 'r', trigger: 1, breakeven: true, lock: 1, repeat: true, interval: 1, move: 1, atrMultiple: 2 },
}

export type PaperTrailRepeat = { interval: number; move: number; lossMove?: number }
export type PaperTrailMilestone = { trigger: number; lock: number }
export type PaperTrail =
  | (PaperTrailMilestone & { kind: 'step'; repeat?: PaperTrailRepeat })
  | (PaperTrailMilestone & { kind: 'atr'; period: number; multiplier: number; entryAtr: number })
  | { kind: 'milestones'; milestones: PaperTrailMilestone[]; repeat?: PaperTrailRepeat }

export function paperStrategyUsesAtr({ stop, target, trail }: PaperStrategy) {
  return stop.unit === 'atr' || (target.enabled && target.unit === 'atr') || (trail.enabled && trail.kind === 'atr')
}

export function paperStrategyUsesUsd({ stop, target, trail }: PaperStrategy) {
  return stop.unit === 'usd' || (target.enabled && target.unit === 'usd') || (trail.enabled && trail.unit === 'usd')
}

const positive = (value: number) => Number.isFinite(value) && value > 0

function validStrategy(settings: PaperStrategy, optionalStop: boolean) {
  const { atrPeriod, stop, target, trail } = settings
  const validAtr = !paperStrategyUsesAtr(settings) || (Number.isInteger(atrPeriod) && atrPeriod >= 1 && atrPeriod <= 1000)
  const validTrail = !trail.enabled || (positive(trail.trigger) && (trail.breakeven || (Number.isFinite(trail.lock) && trail.lock <= trail.trigger)) &&
    (trail.kind === 'atr' ? positive(trail.atrMultiple) : !trail.repeat || (positive(trail.interval) && positive(trail.move))))
  return validAtr && validTrail && (positive(stop.amount) || (optionalStop && stop.amount === 0)) && (!target.enabled || positive(target.amount))
}

export function paperStrategyValid(settings: PaperStrategy) {
  return validStrategy(settings, false)
}

export function paperPriceDistance(unit: DistanceUnit, amount: number, pip: number, atr: number, lots: number,
  usd: BacktestRun['usd'], profit: boolean) {
  if (unit === 'usd') return usd ? amount * usd.step / (lots * (profit ? usd.profit : usd.loss)) : NaN
  return amount * (unit === 'pips' ? pip : atr)
}

/** Resolve prices and step distances once, against the entry ATR and original risk. */
export function resolvePaperStrategy(settings: PaperStrategy, side: TradeRisk['side'], price: number, pip: number, atr: number,
  lots = 0, usd?: BacktestRun['usd'], optionalStop = false): {
    stop: number | undefined; takeProfit: number | undefined; trail: PaperTrail | undefined; measurement: PaperMeasurement
  } | undefined {
  if (!validStrategy(settings, optionalStop)) return
  const direction = side === 'long' ? 1 : -1
  const { stop: initialStop, target, trail: rule } = settings
  const distance = (unit: DistanceUnit, amount: number, profit: boolean) => paperPriceDistance(unit, amount, pip, atr, lots, usd, profit)
  const risk = initialStop.amount === 0 ? undefined : distance(initialStop.unit, initialStop.amount, false)
  const stop = risk === undefined ? undefined : price - direction * risk
  const targetDistance = target.enabled ? distance(target.unit, target.amount, true) : undefined
  const takeProfit = targetDistance === undefined ? undefined : price + direction * targetDistance
  if ((risk !== undefined && (!positive(risk) || !Number.isFinite(stop) || stop === price)) ||
    (targetDistance !== undefined && (!positive(targetDistance) || !Number.isFinite(takeProfit) || takeProfit === price))) return

  const trailDistance = (amount: number) => rule.unit === 'usd' ? distance('usd', amount, amount >= 0)
    : amount * (rule.unit === 'r' ? Math.abs(price - (stop ?? NaN)) : pip)
  const trigger = trailDistance(rule.trigger)
  const lock = rule.breakeven ? 0 : trailDistance(rule.lock)
  const trail: PaperTrail | undefined = !rule.enabled ? undefined : rule.kind === 'step'
    ? { kind: 'step', trigger, lock, repeat: rule.repeat ? {
      interval: trailDistance(rule.interval), move: trailDistance(rule.move),
      ...(rule.unit === 'usd' && lock < 0 ? { lossMove: distance('usd', rule.move, false) } : {}),
    } : undefined }
    : { kind: 'atr', trigger, lock, period: settings.atrPeriod, multiplier: rule.atrMultiple, entryAtr: atr }
  if (trail && (!positive(trail.trigger) || !Number.isFinite(trail.lock) ||
    (trail.kind === 'step' && trail.repeat && (!positive(trail.repeat.interval) || !positive(trail.repeat.move) ||
      (trail.repeat.lossMove !== undefined && !positive(trail.repeat.lossMove)))) ||
    (trail.kind === 'atr' && !positive(trail.entryAtr)))) return
  const measurement: PaperMeasurement = { stopUnit: initialStop.unit, targetUnit: target.unit, pip, atr }
  return { stop, takeProfit, trail, measurement }
}
