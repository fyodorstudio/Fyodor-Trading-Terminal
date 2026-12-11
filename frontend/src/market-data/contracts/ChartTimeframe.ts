export const chartTimeframes = ['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1'] as const
export type ChartTimeframe = typeof chartTimeframes[number]
