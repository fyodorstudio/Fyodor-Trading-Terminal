import { TickMarkType, type Time } from 'lightweight-charts'
import { chartClockToUtc, defaultChartClock, type ChartClockScope } from './chart-clock'

export type TimeDisplayMode = 'local' | 'utc' | 'fixed-offset'

export type TimeDisplayPreference = {
  mode: TimeDisplayMode
  utcOffsetMinutes: number
  hour12?: boolean
}

export const defaultTimeDisplayPreference: TimeDisplayPreference = {
  mode: 'fixed-offset',
  utcOffsetMinutes: 420,
  hour12: true,
}

const storageKey = 'fyodor.time-display.v1'

export function isJakartaDisplay(preference: TimeDisplayPreference) {
  return preference.mode === defaultTimeDisplayPreference.mode
    && preference.utcOffsetMinutes === defaultTimeDisplayPreference.utcOffsetMinutes
}

export function readTimeDisplayPreference(): TimeDisplayPreference {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(storageKey) ?? '{}') as Partial<TimeDisplayPreference> & { version?: number }
    if (!['local', 'utc', 'fixed-offset'].includes(parsed.mode ?? '') || (parsed.mode === 'local' && parsed.version !== 2))
      return defaultTimeDisplayPreference
    const mode = parsed.mode!
    const hasOffset = typeof parsed.utcOffsetMinutes === 'number' && Number.isFinite(parsed.utcOffsetMinutes)
    if (mode === 'fixed-offset' && !hasOffset) return defaultTimeDisplayPreference
    const utcOffsetMinutes = hasOffset && parsed.utcOffsetMinutes !== undefined
      ? Math.min(840, Math.max(-720, Math.round(parsed.utcOffsetMinutes / 30) * 30))
      : 0
    return { mode, utcOffsetMinutes, ...(typeof parsed.hour12 === 'boolean' ? { hour12: parsed.hour12 } :
      isJakartaDisplay({ mode, utcOffsetMinutes }) ? { hour12: defaultTimeDisplayPreference.hour12 } : {}) }
  } catch {
    return defaultTimeDisplayPreference
  }
}

export function saveTimeDisplayPreference(preference: TimeDisplayPreference) {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify({ ...preference, version: 2 }))
  } catch {
    // The unified display remains active for this session when storage is unavailable.
  }
}

export function formatUtcOffset(offsetMinutes: number) {
  const sign = offsetMinutes >= 0 ? '+' : '-'
  const absolute = Math.abs(offsetMinutes)
  const hours = Math.floor(absolute / 60).toString().padStart(2, '0')
  const minutes = (absolute % 60).toString().padStart(2, '0')
  return `UTC${sign}${hours}:${minutes}`
}

export function timeDisplayZoneLabel(preference: TimeDisplayPreference) {
  if (preference.mode === 'utc') return 'UTC'
  if (preference.mode === 'fixed-offset') {
    const offset = formatUtcOffset(preference.utcOffsetMinutes)
    return isJakartaDisplay(preference) ? `Jakarta · ${offset}` : offset
  }
  return Intl.DateTimeFormat().resolvedOptions().timeZone
}

export function timeDisplayLabel(preference: TimeDisplayPreference) {
  const zone = timeDisplayZoneLabel(preference)
  return preference.mode === 'local' ? `Local · ${zone}` : zone
}

function displayDate(epochMilliseconds: number, preference: TimeDisplayPreference) {
  if (preference.mode === 'fixed-offset') {
    return { date: new Date(epochMilliseconds + preference.utcOffsetMinutes * 60_000), timeZone: 'UTC' }
  }
  return {
    date: new Date(epochMilliseconds),
    timeZone: preference.mode === 'utc' ? 'UTC' : undefined,
  }
}

// Reuse bounded formatter instances during chart panning and overlay projection.
const formatters = new Map<string, Intl.DateTimeFormat>()
function dateFormatter(options: Intl.DateTimeFormatOptions) {
  const key = JSON.stringify(options)
  let formatter = formatters.get(key)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(undefined, options)
    if (formatters.size >= 64) formatters.delete(formatters.keys().next().value!)
    formatters.set(key, formatter)
  }
  return formatter
}

export type AppTimestampFormat = 'time' | 'time-short' | 'date-time' | 'date-time-seconds' | 'date'

export function formatAppTimestamp(
  epochMilliseconds: number,
  preference: TimeDisplayPreference,
  format: AppTimestampFormat = 'date-time',
) {
  const { date, timeZone } = displayDate(epochMilliseconds, preference)
  const dateOptions: Intl.DateTimeFormatOptions = { day: '2-digit', month: 'short', year: 'numeric' }
  const timeOptions: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit',
    second: format === 'time' || format === 'date-time-seconds' ? '2-digit' : undefined, hourCycle: preference.hour12 ? 'h12' : 'h23' }
  return dateFormatter({
    ...(format === 'time' || format === 'time-short' ? timeOptions : format === 'date' ? dateOptions : { ...dateOptions, ...timeOptions }),
    timeZone,
  }).format(date)
}

function chartTimeToMilliseconds(time: Time) {
  if (typeof time === 'number') return time * 1000
  if (typeof time === 'string') return new Date(`${time}T00:00:00Z`).getTime()
  return Date.UTC(time.year, time.month - 1, time.day)
}

export function formatChartCrosshairTime(time: Time, preference: TimeDisplayPreference, scope: ChartClockScope = defaultChartClock) {
  const utc = chartClockToUtc(chartTimeToMilliseconds(time), scope)
  if (utc === null) return 'Time unavailable'
  const { date, timeZone } = displayDate(utc, preference)
  const weekday = dateFormatter({ weekday: 'short', timeZone }).format(date)
  return `${weekday}, ${formatAppTimestamp(utc, preference)}`
}

export function formatChartTick(time: Time, tickType: TickMarkType, preference: TimeDisplayPreference, scope: ChartClockScope = defaultChartClock) {
  const utc = chartClockToUtc(chartTimeToMilliseconds(time), scope)
  if (utc === null) return ''
  const { date, timeZone } = displayDate(utc, preference)
  const options: Intl.DateTimeFormatOptions = tickType === TickMarkType.Year
    ? { year: 'numeric' }
    : tickType === TickMarkType.Month
      ? { month: 'short' }
      : tickType === TickMarkType.DayOfMonth
        ? { day: '2-digit', month: 'short' }
        : { hour: '2-digit', minute: '2-digit', second: tickType === TickMarkType.TimeWithSeconds ? '2-digit' : undefined, hourCycle: preference.hour12 ? 'h12' : 'h23' }
  return dateFormatter({ ...options, timeZone }).format(date)
}
