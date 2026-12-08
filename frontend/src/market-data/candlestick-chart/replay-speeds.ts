export const standardReplaySpeeds = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as const
export const tickSpeeds = [0.10, 0.25, 0.5, 1, 2, 5, 10, 30] as const
export const fastForwardSpeeds = [20, 60, 120] as const
export const fastForwardInterval = 100

export type HistoricalReplaySpeed = { kind: 'ticks'; value: typeof tickSpeeds[number] } |
  { kind: 'fast-forward'; value: typeof fastForwardSpeeds[number] }
export type ChartReplaySpeed = HistoricalReplaySpeed | { kind: 'standard'; value: typeof standardReplaySpeeds[number] }
