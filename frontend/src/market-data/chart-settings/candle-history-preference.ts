export type CandleHistoryPreference = {
  initialCandles: number
  olderCandlesPerLoad: number
}

export const defaultCandleHistory: CandleHistoryPreference = {
  initialCandles: 800,
  olderCandlesPerLoad: 5_000,
}

export const minimumCandleCount = 2
export const maximumCandleCount = 5_000

export function isCandleCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= minimumCandleCount && value <= maximumCandleCount
}
