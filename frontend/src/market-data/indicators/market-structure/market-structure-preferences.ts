export const marketStructureMarkerLabels = {
  sweep: 'Sweep',
  confirmed: 'Breakout confirmed',
  pending: 'Pending',
  failed: 'Failed breakout',
  reclaim: 'Reclaim',
  rejection: 'Level rejection',
} as const

type MarkerKind = keyof typeof marketStructureMarkerLabels
export const marketStructureMarkerKinds = Object.keys(marketStructureMarkerLabels) as MarkerKind[]

export type MarketStructurePreferences = {
  enabled: boolean
  swingStrength: number
  trendlineLookback: number
  confirmationCloses: number
  failureWindow: number
  atrBufferPercent: number
  zoneTolerancePercent: number
  decisiveClosePercent: number
  rejectionMode: 'off' | 'simple' | 'atr'
  rejectionTouchPercent: number
  rejectionMovePercent: number
  rejectionWindow: number
  keepOuterLevels: boolean
  secondarySwingStrength: number
  reactivateRetestedZones: boolean
  highColor: string
  lowColor: string
  lineWidth: number
  showDashedLines: boolean
  showSolidLines: boolean
  showUnbroken: boolean
  levelHistory: 'active' | 'tested' | 'all'
  groupNearbyZones: boolean
  showAutoTrendlines: boolean
  showMajorTrendlines: boolean
  showMinorTrendlines: boolean
  showHistoricalTrendlines: boolean
  showMarkers: boolean
  markerColors: Record<MarkerKind, string>
}

export const swingStrengthLimits = { min: 1, max: 200 }
export const trendlineLookbackLimits = { min: 100, max: 20000, step: 100 }
export const maxAtrBufferPercent = 100
export const maxZoneTolerancePercent = 300
export const confirmationCloseOptions = [1, 2, 3, 4, 5]
export const failureWindowOptions = [0, 1, 2, 3, 4, 5]
export const rejectionWindowOptions = failureWindowOptions.slice(1)
export const rejectionModeLabels = { off: 'Off', simple: 'Touch + next close', atr: 'ATR filtered' } as const
export const maxAtrMovePercent = 300
export const levelHistoryLabels = { active: 'Active only', tested: 'Tested', all: 'All confirmed' } as const
export const lineWidths = [1, 2, 3, 4]

export const defaultMarketStructurePreferences: MarketStructurePreferences = {
  enabled: false,
  swingStrength: 8,
  trendlineLookback: 500,
  confirmationCloses: 2,
  failureWindow: 3,
  atrBufferPercent: 10,
  zoneTolerancePercent: 25,
  decisiveClosePercent: 50,
  rejectionMode: 'simple',
  rejectionTouchPercent: 10,
  rejectionMovePercent: 50,
  rejectionWindow: 3,
  keepOuterLevels: false,
  secondarySwingStrength: 0,
  reactivateRetestedZones: false,
  highColor: '#e6bd45',
  lowColor: '#e24848',
  lineWidth: 2,
  showDashedLines: true,
  showSolidLines: true,
  showUnbroken: true,
  levelHistory: 'tested',
  groupNearbyZones: true,
  showAutoTrendlines: false,
  showMajorTrendlines: true,
  showMinorTrendlines: true,
  showHistoricalTrendlines: false,
  showMarkers: true,
  markerColors: {
    sweep: '#8b5cf6',
    confirmed: '#059669',
    pending: '#3b82f6',
    failed: '#dc2626',
    reclaim: '#c27803',
    rejection: '#db3992',
  },
}

const storageKey = 'fyodor.indicators.market-structure.v2'
const legacyStorageKey = 'fyodor.indicators.market-structure.v1'
const isColor = (value: unknown): value is string => typeof value === 'string' && /^#[\da-f]{6}$/i.test(value)
const wholeNumber = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max

export type MarketStructureSignalOptions = Pick<MarketStructurePreferences,
  'decisiveClosePercent' | 'rejectionMode' | 'rejectionTouchPercent' | 'rejectionMovePercent' | 'rejectionWindow' |
  'keepOuterLevels' | 'secondarySwingStrength' | 'reactivateRetestedZones'>

export type MarketStructureDetectionSettings = MarketStructureSignalOptions & Pick<MarketStructurePreferences,
  'swingStrength' | 'atrBufferPercent' | 'zoneTolerancePercent' | 'confirmationCloses' | 'failureWindow'>

export function validMarketStructureDetectionSettings(settings: MarketStructureDetectionSettings) {
  return wholeNumber(settings.swingStrength, swingStrengthLimits.min, swingStrengthLimits.max) &&
    wholeNumber(settings.atrBufferPercent, 0, maxAtrBufferPercent) && wholeNumber(settings.zoneTolerancePercent, 0, maxZoneTolerancePercent) &&
    confirmationCloseOptions.includes(settings.confirmationCloses) && failureWindowOptions.includes(settings.failureWindow) &&
    (settings.confirmationCloses !== 1 || wholeNumber(settings.decisiveClosePercent, 1, maxAtrMovePercent)) &&
    (settings.rejectionMode !== 'atr' || (wholeNumber(settings.rejectionTouchPercent, 0, maxAtrBufferPercent) &&
      wholeNumber(settings.rejectionMovePercent, 1, maxAtrMovePercent) && rejectionWindowOptions.includes(settings.rejectionWindow))) &&
    wholeNumber(settings.secondarySwingStrength, 0, swingStrengthLimits.max)
}

export function marketStructureDetectionSettings(settings: MarketStructureDetectionSettings): MarketStructureDetectionSettings {
  const { swingStrength, atrBufferPercent, zoneTolerancePercent, confirmationCloses, failureWindow } = settings
  return { swingStrength, atrBufferPercent, zoneTolerancePercent, confirmationCloses, failureWindow, ...marketStructureSignalOptions(settings) }
}

export function marketStructureSignalOptions(settings: Partial<MarketStructureSignalOptions>): MarketStructureSignalOptions {
  const defaults = defaultMarketStructurePreferences
  const rejectionTouchPercent = wholeNumber(settings.rejectionTouchPercent, 0, maxAtrBufferPercent)
    ? settings.rejectionTouchPercent : defaults.rejectionTouchPercent
  const rejectionMovePercent = wholeNumber(settings.rejectionMovePercent, 1, maxAtrMovePercent)
    ? settings.rejectionMovePercent : defaults.rejectionMovePercent
  const rejectionWindow = settings.rejectionWindow !== undefined && rejectionWindowOptions.includes(settings.rejectionWindow)
    ? settings.rejectionWindow : defaults.rejectionWindow
  const customizedRejection = rejectionTouchPercent !== defaults.rejectionTouchPercent ||
    rejectionMovePercent !== defaults.rejectionMovePercent || rejectionWindow !== defaults.rejectionWindow
  const legacyRejectionMode = settings.rejectionWindow === 0 ? 'off' : customizedRejection ? 'atr' : defaults.rejectionMode
  return {
    decisiveClosePercent: wholeNumber(settings.decisiveClosePercent, 1, maxAtrMovePercent) ? settings.decisiveClosePercent : defaults.decisiveClosePercent,
    rejectionTouchPercent, rejectionMovePercent, rejectionWindow,
    rejectionMode: settings.rejectionMode === 'off' || settings.rejectionMode === 'simple' || settings.rejectionMode === 'atr'
      ? settings.rejectionMode : legacyRejectionMode,
    keepOuterLevels: settings.keepOuterLevels === true,
    secondarySwingStrength: wholeNumber(settings.secondarySwingStrength, 0, swingStrengthLimits.max)
      ? settings.secondarySwingStrength : defaults.secondarySwingStrength,
    reactivateRetestedZones: settings.reactivateRetestedZones === true,
  }
}

export function readMarketStructurePreferences(): MarketStructurePreferences {
  const defaults = defaultMarketStructurePreferences
  try {
    const stored = JSON.parse(window.localStorage.getItem(storageKey) ?? window.localStorage.getItem(legacyStorageKey) ?? '{}')
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return defaults
    const markerColors = { ...defaults.markerColors }
    for (const kind of marketStructureMarkerKinds) {
      const color = stored.markerColors?.[kind]
      if (isColor(color)) markerColors[kind] = color
    }

    const lookback = stored.trendlineLookback
    const { min, max, step } = trendlineLookbackLimits
    return {
      enabled: stored.enabled === true,
      swingStrength: Number.isInteger(stored.swingStrength) &&
        stored.swingStrength >= swingStrengthLimits.min && stored.swingStrength <= swingStrengthLimits.max
        ? stored.swingStrength : defaults.swingStrength,
      trendlineLookback: Number.isInteger(lookback) && lookback >= min && lookback <= max && (lookback - min) % step === 0
        ? lookback : defaults.trendlineLookback,
      confirmationCloses: confirmationCloseOptions.includes(stored.confirmationCloses) ? stored.confirmationCloses : defaults.confirmationCloses,
      failureWindow: failureWindowOptions.includes(stored.failureWindow) ? stored.failureWindow : defaults.failureWindow,
      atrBufferPercent: Number.isInteger(stored.atrBufferPercent) && stored.atrBufferPercent >= 0 && stored.atrBufferPercent <= maxAtrBufferPercent
        ? stored.atrBufferPercent : defaults.atrBufferPercent,
      zoneTolerancePercent: Number.isInteger(stored.zoneTolerancePercent) && stored.zoneTolerancePercent >= 0 &&
        stored.zoneTolerancePercent <= maxZoneTolerancePercent ? stored.zoneTolerancePercent : defaults.zoneTolerancePercent,
      ...marketStructureSignalOptions(stored),
      highColor: isColor(stored.highColor) ? stored.highColor : defaults.highColor,
      lowColor: isColor(stored.lowColor) ? stored.lowColor : defaults.lowColor,
      lineWidth: lineWidths.includes(stored.lineWidth) ? stored.lineWidth : defaults.lineWidth,
      showDashedLines: stored.showDashedLines !== false,
      showSolidLines: stored.showSolidLines !== false,
      showUnbroken: stored.showUnbroken !== false,
      levelHistory: stored.levelHistory === 'active' || stored.levelHistory === 'all' ? stored.levelHistory : defaults.levelHistory,
      groupNearbyZones: stored.groupNearbyZones !== false,
      showAutoTrendlines: stored.showAutoTrendlines === true,
      showMajorTrendlines: stored.showMajorTrendlines !== false,
      showMinorTrendlines: stored.showMinorTrendlines !== false,
      showHistoricalTrendlines: stored.showHistoricalTrendlines === true,
      showMarkers: typeof stored.showMarkers === 'boolean' ? stored.showMarkers : stored.showLabels !== false,
      markerColors,
    }
  } catch {
    return defaults
  }
}

export function saveMarketStructurePreferences(preferences: MarketStructurePreferences) {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(preferences))
  } catch {
    // Settings remain usable when local storage is unavailable.
  }
}
