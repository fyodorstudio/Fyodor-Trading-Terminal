export const reactionBandMarkerLabels = { rejection: 'Rejection', sweep: 'Sweep', breakout: 'Breakout' } as const
export type ReactionBandMarkerKind = keyof typeof reactionBandMarkerLabels

export const reactionBandInputFields = {
  lookback: { label: 'Lookback (candles)', min: 100, max: 10000 },
  minimumTicks: { label: 'Minimum band width (ticks)', min: 2, max: 1000 },
  departurePercent: { label: 'Departure (% of band)', min: 1, max: 300 },
  sweepPercent: { label: 'Sweep depth (% of band)', min: 1, max: 300 },
  breakoutPercent: { label: 'Breakaway close (% of band)', min: 1, max: 500 },
  holdPercent: { label: 'Hold and progress (% of band)', min: 1, max: 500 },
}
type InputKey = keyof typeof reactionBandInputFields
export type ReactionBandInputs = Record<InputKey, number>
export type ReactionBandPreferences = ReactionBandInputs & {
  enabled: boolean
  maxBands: number
  bandColor: string
  showMarkers: boolean
  markerColors: Record<ReactionBandMarkerKind, string>
}

export const reactionBandInputKeys = Object.keys(reactionBandInputFields) as InputKey[]
export const reactionBandMarkerKinds = Object.keys(reactionBandMarkerLabels) as ReactionBandMarkerKind[]
export const maxVisibleReactionBands = 20
export const defaultReactionBandPreferences: ReactionBandPreferences = {
  enabled: false, lookback: 3000, minimumTicks: 10, departurePercent: 50, sweepPercent: 25, breakoutPercent: 100, holdPercent: 50,
  maxBands: 6, bandColor: '#647aff', showMarkers: true,
  markerColors: { rejection: '#52c2f2', sweep: '#e6bd45', breakout: '#22c997' },
}

const storageKey = 'fyodor.indicators.reaction-band.v1'
const wholeNumber = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && min <= value && value <= max
const color = (value: unknown): value is string => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value)

export function validReactionBandSettings(settings: ReactionBandPreferences) {
  return reactionBandInputKeys.every(key => wholeNumber(settings[key], reactionBandInputFields[key].min, reactionBandInputFields[key].max)) &&
    settings.holdPercent <= settings.breakoutPercent && wholeNumber(settings.maxBands, 1, maxVisibleReactionBands)
}

export function readReactionBandPreferences(): ReactionBandPreferences {
  const defaults = defaultReactionBandPreferences
  try {
    const stored = JSON.parse(window.localStorage.getItem(storageKey) ?? '{}')
    const preferences = { ...defaults, markerColors: { ...defaults.markerColors } }
    for (const key of reactionBandInputKeys) {
      const { min, max } = reactionBandInputFields[key]
      if (wholeNumber(stored?.[key], min, max)) preferences[key] = stored[key]
    }
    if (preferences.holdPercent > preferences.breakoutPercent) preferences.holdPercent = preferences.breakoutPercent
    if (wholeNumber(stored?.maxBands, 1, maxVisibleReactionBands)) preferences.maxBands = stored.maxBands
    if (color(stored?.bandColor)) preferences.bandColor = stored.bandColor
    for (const kind of reactionBandMarkerKinds) {
      if (color(stored?.markerColors?.[kind])) preferences.markerColors[kind] = stored.markerColors[kind]
    }
    preferences.enabled = stored?.enabled === true
    preferences.showMarkers = stored?.showMarkers !== false
    return preferences
  } catch {
    return defaults
  }
}

export function saveReactionBandPreferences(preferences: ReactionBandPreferences) {
  try { window.localStorage.setItem(storageKey, JSON.stringify(preferences)) }
  catch { /* Settings remain usable for this session. */ }
}
