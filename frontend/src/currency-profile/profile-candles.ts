import { timeframeToSeconds } from '../market-data/chart-drawings/position-drawing-geometry'

export const profileTimeframes = ['M15', 'M30', 'H1', 'H4', 'D1', 'W1'] as const
export type ProfileTimeframe = typeof profileTimeframes[number]

export type ProfileClose = { time: number; close: number }
export type ProfileChange = { time: number; value: number | null }
export type ProfileStrip = { period: number; previousClose: number | undefined; live: ProfileChange | null; closed: ProfileChange[] }
export const profileClosedCount = 8

const day = 86_400

export function profilePeriodStart(timeframe: ProfileTimeframe, time: number) {
  const step = timeframe === 'W1' ? day : timeframeToSeconds(timeframe)
  const start = Math.floor(time / step) * step
  if (timeframe !== 'W1') return start
  const weekday = new Date(start * 1000).getUTCDay()
  return start - ((weekday + 6) % 7) * day
}

export function profileCloseChange(close: number | undefined, previous: number | undefined) {
  if (close == null || previous == null || close <= 0 || previous <= 0 || !Number.isFinite(close) || !Number.isFinite(previous)) return null
  return (close - previous) / previous
}

export function profileCandleStrip(bars: ProfileClose[], timeframe: ProfileTimeframe, brokerNow: number): ProfileStrip {
  const period = profilePeriodStart(timeframe, brokerNow)
  const closes = new Map<number, number>()
  for (const bar of bars.toSorted((left, right) => left.time - right.time)) {
    if (bar.time > brokerNow) break
    closes.set(timeframe === 'W1' ? profilePeriodStart(timeframe, bar.time) : bar.time, bar.close)
  }

  const series = [...closes]
  const changes = series.map(([time, close], index) => ({ time, value: profileCloseChange(close, series[index - 1]?.[1]) })).reverse()

  const latest = changes[0]
  const live = latest && profilePeriodStart(timeframe, latest.time) === period ? changes.shift() ?? null : null
  return { period, previousClose: series.at(live ? -2 : -1)?.[1], live, closed: changes.slice(0, profileClosedCount) }
}

export function alignProfileCandles(left: ProfileChange[], right: ProfileChange[], timeframe: ProfileTimeframe) {
  const byPeriod = [left, right].map(candles => new Map(candles.map(({ time, value }) => [profilePeriodStart(timeframe, time), value])))
  const periods = [...new Set(byPeriod.flatMap(values => [...values.keys()]))].sort((a, b) => b - a).slice(0, profileClosedCount)
  return byPeriod.map(values => periods.map(time => ({ time, value: values.get(time) ?? null })))
}
