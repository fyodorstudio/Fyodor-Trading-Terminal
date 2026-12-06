export const trendlineInputFields = {
  swingStrength: { label: 'Swing strength', min: 1, max: 30, initial: 5 },
  touchSpacing: { label: 'Minimum bars between touches', min: 2, max: 60, initial: 10 },
  lookback: { label: 'Maximum line age (bars)', min: 30, max: 500, initial: 200 },
  touchAtrPercent: { label: 'Touch tolerance (% of ATR)', min: 0, max: 100, initial: 15 },
  breakAtrPercent: { label: 'Break buffer (% of ATR)', min: 0, max: 100, initial: 10 },
  breakCloses: { label: 'Consecutive closes to break', min: 1, max: 5, initial: 2 },
} as const

export type TrendlineInputs = Record<keyof typeof trendlineInputFields, number>
export type AutoTrendlinePreferences = {
  enabled: boolean
  input: TrendlineInputs
  style: { supportColor: string; resistanceColor: string; width: number; dashed: boolean }
}

export const trendlineInputKeys = Object.keys(trendlineInputFields) as (keyof TrendlineInputs)[]
const storageKey = 'fyodor.indicators.auto-trendlines.v1'
export const trendlineWidths = [1, 2, 3, 4]

export const defaultAutoTrendlinePreferences: AutoTrendlinePreferences = {
  enabled: false,
  input: Object.fromEntries(trendlineInputKeys.map(key => [key, trendlineInputFields[key].initial])) as TrendlineInputs,
  style: { supportColor: '#26a69a', resistanceColor: '#ef5350', width: 2, dashed: false },
}

export function validTrendlineInput(key: keyof TrendlineInputs, value: unknown): value is number {
  const { min, max } = trendlineInputFields[key]
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
}

function validColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[\da-f]{6}$/i.test(value)
}

export function readAutoTrendlinePreferences(): AutoTrendlinePreferences {
  const defaults = defaultAutoTrendlinePreferences
  try {
    const stored = JSON.parse(window.localStorage.getItem(storageKey) ?? '{}')
    const style = stored?.style
    const input = { ...defaults.input }
    for (const key of trendlineInputKeys) {
      const value = stored?.input?.[key]
      if (validTrendlineInput(key, value)) input[key] = value
    }
    return {
      enabled: stored?.enabled === true,
      input,
      style: {
        supportColor: validColor(style?.supportColor) ? style.supportColor : defaults.style.supportColor,
        resistanceColor: validColor(style?.resistanceColor) ? style.resistanceColor : defaults.style.resistanceColor,
        width: trendlineWidths.includes(style?.width) ? style.width : defaults.style.width,
        dashed: typeof style?.dashed === 'boolean' ? style.dashed : defaults.style.dashed,
      },
    }
  } catch { return defaults }
}

export function saveAutoTrendlinePreferences(preferences: AutoTrendlinePreferences) {
  try { window.localStorage.setItem(storageKey, JSON.stringify(preferences)) }
  catch { /* Settings remain usable when local storage is unavailable. */ }
}
