import { createContext, useContext, useMemo } from 'react'
import { chartClockToUtc, defaultChartClock, utcToChartClock } from './chart-clock'
import { displayClockInput, parseDisplayClockInput } from './display-clock-input'
import { defaultTimeDisplayPreference, formatAppTimestamp, timeDisplayZoneLabel, type AppTimestampFormat } from './time-display-preference'

const defaults = { scope: defaultChartClock, preference: defaultTimeDisplayPreference }
export const DisplayClockContext = createContext(defaults)
export function useDisplayClock() {
  const { scope, preference } = useContext(DisplayClockContext)
  return useMemo(() => ({ scope, preference, zone: timeDisplayZoneLabel(preference),
    chart: (at: number, format?: AppTimestampFormat) => {
      const utc = chartClockToUtc(at, scope)
      return utc === null ? 'Time unavailable' : formatAppTimestamp(utc, preference, format)
    },
    utc: (at: number, format?: AppTimestampFormat) => formatAppTimestamp(at, preference, format),
    date: (utc: number) => displayClockInput(utc, preference).slice(0, 10),
    input: (at: number) => { const utc = chartClockToUtc(at, scope); return utc === null ? '' : displayClockInput(utc, preference) },
    parse: (value: string) => { const utc = parseDisplayClockInput(value, preference); return utc === null ? null : utcToChartClock(utc, scope) },
  }), [scope, preference])
}
