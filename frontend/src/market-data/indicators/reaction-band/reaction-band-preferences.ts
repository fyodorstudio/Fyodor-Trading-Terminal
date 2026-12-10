export const reactionBandMarkerLabels = {
  rejection: 'Rejection', sweep: 'Sweep', breakoutAttempt: 'Breakout attempt', breakdownAttempt: 'Breakdown attempt',
  breakout: 'Breakout', breakdown: 'Breakdown', failedAuction: 'Failed auction',
} as const
export type ReactionBandMarkerKind = keyof typeof reactionBandMarkerLabels

export const reactionBandInputFields = {
  historyDays: { label: 'History (calendar days)', min: 30, max: 1095 },
  minimumTicks: { label: 'Turn sensitivity (ticks)', min: 2, max: 1000 },
  departurePercent: { label: 'Departure (% of band)', min: 1, max: 300 },
  sweepPercent: { label: 'Sweep depth (% of band)', min: 1, max: 300 },
  breakoutPercent: { label: 'Breakaway distance (% of band)', min: 1, max: 500 },
  holdPercent: { label: 'Acceptance buffer (% of band)', min: 1, max: 500 },
  acceptanceSeconds: { label: 'Acceptance time (seconds)', min: 1, max: 600 },
}
type InputKey = keyof typeof reactionBandInputFields
export type ReactionBandInputs = Record<InputKey, number>
export const reactionBandMarkerPlacements = { touch: 'Touch price', close: 'Confirmation price' } as const
export const reactionBandMarkerVisibility = { hover: 'On hover', always: 'Always', off: 'Hidden' } as const
export const reactionBandHistoryOptions = { current: 'Focused', previous: 'Focused + 3 more', all: 'All established bands' } as const
export const reactionBandStyleFields = {
  markerSize: { label: 'Marker size (px)', min: 6, max: 48 },
  numberSize: { label: 'Number size (px)', min: 6, max: 28 },
  projectionMinutes: { label: 'Projection (minutes)', min: 1, max: 10080 },
  fillOpacity: { label: 'Band fill opacity (%)', min: 0, max: 100 },
  pastOpacity: { label: 'Past band opacity (%)', min: 0, max: 100 },
}
const reactionBandStyleKeys = Object.keys(reactionBandStyleFields) as (keyof typeof reactionBandStyleFields)[]
export type ReactionBandPreferences = ReactionBandInputs & {
  enabled: boolean
  supportColor: string
  resistanceColor: string
  fillOpacity: number
  pastOpacity: number
  markerVisibility: keyof typeof reactionBandMarkerVisibility
  showMarkerNumbers: boolean
  markerPlacement: keyof typeof reactionBandMarkerPlacements
  markerSize: number
  numberSize: number
  extendBands: boolean
  projectionMinutes: number
  rangeHistory: keyof typeof reactionBandHistoryOptions
  markerColors: Record<ReactionBandMarkerKind, string>
}

export const reactionBandInputKeys = Object.keys(reactionBandInputFields) as InputKey[]
export const reactionBandMarkerKinds = Object.keys(reactionBandMarkerLabels) as ReactionBandMarkerKind[]
export const defaultReactionBandPreferences: ReactionBandPreferences = {
  enabled: false, historyDays: 730, minimumTicks: 10, departurePercent: 50, sweepPercent: 25, breakoutPercent: 100, holdPercent: 50,
  acceptanceSeconds: 30, supportColor: '#29c99a', resistanceColor: '#f16a75', fillOpacity: 18, pastOpacity: 100, markerVisibility: 'hover',
  showMarkerNumbers: true, markerPlacement: 'touch', markerSize: 16, numberSize: 10,
  extendBands: false, projectionMinutes: 120, rangeHistory: 'current',
  markerColors: { rejection: '#52c2f2', sweep: '#e6bd45', breakoutAttempt: '#8a9cae', breakdownAttempt: '#8a9cae',
    breakout: '#22c997', breakdown: '#f16a75', failedAuction: '#c493ff' },
}

const storageKey = 'fyodor.indicators.reaction-band.v1'
const wholeNumber = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && min <= value && value <= max
const color = (value: unknown): value is string => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value)

export function validReactionBandSettings(settings: ReactionBandPreferences) {
  return reactionBandInputKeys.every(key => wholeNumber(settings[key], reactionBandInputFields[key].min, reactionBandInputFields[key].max)) &&
    settings.holdPercent <= settings.breakoutPercent &&
    reactionBandStyleKeys.every(key => wholeNumber(settings[key], reactionBandStyleFields[key].min, reactionBandStyleFields[key].max))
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
    const oldColor = color(stored?.bandColor) && stored.bandColor !== '#647aff' ? stored.bandColor : undefined
    if (color(stored?.supportColor) || oldColor) preferences.supportColor = color(stored?.supportColor) ? stored.supportColor : oldColor
    if (color(stored?.resistanceColor) || oldColor) preferences.resistanceColor = color(stored?.resistanceColor) ? stored.resistanceColor : oldColor
    for (const kind of reactionBandMarkerKinds) {
      if (color(stored?.markerColors?.[kind])) preferences.markerColors[kind] = stored.markerColors[kind]
    }
    preferences.enabled = stored?.enabled === true
    if (stored?.markerVisibility === 'always' || stored?.markerVisibility === 'off') preferences.markerVisibility = stored.markerVisibility
    else if (stored?.showMarkers === false) preferences.markerVisibility = 'off'
    preferences.showMarkerNumbers = stored?.showMarkerNumbers !== false
    if (stored?.markerPlacement === 'close') preferences.markerPlacement = 'close'
    if (stored?.displayVersion === 2) {
      preferences.extendBands = stored.extendBands === true
      if (stored.rangeHistory === 'all' || stored.rangeHistory === 'previous') preferences.rangeHistory = stored.rangeHistory
    }
    for (const key of reactionBandStyleKeys) {
      const { min, max } = reactionBandStyleFields[key]
      if (wholeNumber(stored?.[key], min, max)) preferences[key] = stored[key]
    }
    return preferences
  } catch {
    return defaults
  }
}

export function saveReactionBandPreferences(preferences: ReactionBandPreferences) {
  try { window.localStorage.setItem(storageKey, JSON.stringify({ ...preferences, displayVersion: 2 })) }
  catch { /* Settings remain usable for this session. */ }
}
