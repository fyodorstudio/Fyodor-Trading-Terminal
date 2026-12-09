import { defaultProfileSensitivity, isProfilePercent, profileRowResolutions, type ProfileMode, type ProfilePercentRange, type ProfileRowResolution, type ProfileSensitivity, type ProfileSide, type ProfileValueArea } from './volume-profile'

type ProfileLine = 'POC' | 'HVN' | 'LVN' | keyof ProfileValueArea
export type VolumeProfileStyle = {
  side: ProfileSide; barStyle: 'total' | 'split' | 'delta'; colors: Record<'bars' | 'up' | 'down' | ProfileLine, string>
  splitVolumeLabels: 'off' | 'nodes' | 'all'
  labelSize: number
  lines: Record<ProfileLine, boolean>
  rangeBox: { color: string; opacity: number }
}
export type VolumeProfilePreferences = VolumeProfileStyle & {
  mode: ProfileMode; cutoffSide: ProfileSide; lookbackMinutes: number; anchorRatio: number
  view: 'manual' | 'automatic'; autoLookbackMinutes: number; pocTiming: 'close' | 'live'
  rowResolution: ProfileRowResolution
  sensitivity: ProfileSensitivity & { valueAreaPercent: number }
}

export const profileModeOptions = [
  ['visible', 'Follow Camera'], ['fixed', 'Fixed Range'], ['cutoff', 'Vertical Line'],
] as const
export const profileLabelSizeRange = { min: 8, max: 24 }
export const defaultVolumeProfilePreferences: VolumeProfilePreferences = {
  mode: 'visible', side: 'right', cutoffSide: 'right', lookbackMinutes: 360, anchorRatio: 0.94,
  view: 'automatic', autoLookbackMinutes: 360, pocTiming: 'close',
  rowResolution: profileRowResolutions[0],
  sensitivity: { ...defaultProfileSensitivity, valueAreaPercent: 70 },
  barStyle: 'total',
  splitVolumeLabels: 'off',
  labelSize: 10,
  colors: { bars: '#5c82cc', up: '#089981', down: '#f23645', POC: '#d49b2d', HVN: '#25a596', LVN: '#8897a9', VAH: '#a78bfa', VAL: '#a78bfa' },
  lines: { POC: true, HVN: true, LVN: true, VAH: true, VAL: true },
  rangeBox: { color: '#5e80df', opacity: 8 },
}
const storageKey = 'fyodor.indicators.volume-profile.v1'
const dialogOffsetKey = 'fyodor.indicators.volume-profile-settings-offset.v1'
export type VolumeProfileSettingsOffset = { x: number; y: number }

function readRanges(value: unknown, fallback: ProfilePercentRange): ProfilePercentRange[] {
  if (Array.isArray(value)) {
    const ranges = value.filter((range): range is ProfilePercentRange => Array.isArray(range) &&
      (range.length === 2 || (range.length === 3 && range[2] === true)) &&
      isProfilePercent(range[0]) && isProfilePercent(range[1]) && range[0] <= range[1])
    if (ranges.length || !value.length) return ranges
  }
  return [fallback]
}

export function readVolumeProfilePreferences(): VolumeProfilePreferences {
  const defaults = defaultVolumeProfilePreferences
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey) ?? '{}')
    const readColor = (value: unknown, fallback: string) => typeof value === 'string' && /^#[a-f\d]{6}$/i.test(value) ? value : fallback
    const color = (key: keyof VolumeProfileStyle['colors']) => readColor(saved?.colors?.[key], defaults.colors[key])
    const percent = (value: unknown, fallback: number) =>
      isProfilePercent(value) && Number.isInteger(value) ? value : fallback
    const sensitivity = saved?.sensitivity
    const opacity = saved?.rangeBox?.opacity
    return {
      mode: saved?.mode === 'fixed' || saved?.mode === 'cutoff' ? saved.mode : defaults.mode,
      side: saved?.side === 'left' ? 'left' : defaults.side,
      view: saved?.view === 'manual' || saved?.view === 'automatic' ? saved.view
        : saved?.mode === 'fixed' || saved?.mode === 'cutoff' || saved?.follow === 'camera' ? 'manual' : defaults.view,
      autoLookbackMinutes: Number.isSafeInteger(saved?.autoLookbackMinutes) && saved.autoLookbackMinutes > 0 ? saved.autoLookbackMinutes
        : saved?.follow === 'price' && Number.isSafeInteger(saved?.lookbackMinutes) && saved.lookbackMinutes > 0 ? saved.lookbackMinutes : defaults.autoLookbackMinutes,
      pocTiming: saved?.pocTiming === 'live' ? 'live' : 'close',
      rowResolution: profileRowResolutions.find(resolution => resolution === saved?.rowResolution) ?? defaults.rowResolution,
      sensitivity: {
        pocRows: sensitivity?.pocRows === 3 || sensitivity?.pocRows === 5 ? sensitivity.pocRows : defaults.sensitivity.pocRows,
        valueAreaPercent: percent(sensitivity?.valueAreaPercent, 0) || defaults.sensitivity.valueAreaPercent,
        hvnRanges: readRanges(sensitivity?.hvnRanges, [percent(sensitivity?.hvnPercent, defaults.sensitivity.hvnRanges[0][0]), 100]),
        lvnRanges: readRanges(sensitivity?.lvnRanges, [0, percent(sensitivity?.lvnPercent, defaults.sensitivity.lvnRanges[0][1])]),
      },
      cutoffSide: saved?.cutoffSide === 'left' ? 'left' : defaults.cutoffSide,
      lookbackMinutes: Number.isSafeInteger(saved?.lookbackMinutes) && saved.lookbackMinutes > 0
        ? saved.lookbackMinutes : defaults.lookbackMinutes,
      anchorRatio: Number.isFinite(saved?.anchorRatio) && saved.anchorRatio >= 0 && saved.anchorRatio <= 1
        ? saved.anchorRatio : defaults.anchorRatio,
      barStyle: saved?.barStyle === 'total' || saved?.barStyle === 'split' || saved?.barStyle === 'delta'
        ? saved.barStyle : saved?.splitTicks === true ? 'split' : defaults.barStyle,
      splitVolumeLabels: saved?.splitVolumeLabels === 'nodes' || saved?.splitVolumeLabels === 'all' || saved?.splitVolumeLabels === 'off'
        ? saved.splitVolumeLabels : saved?.showNodeTotal === true || saved?.showNodeDelta === true ? 'nodes' : defaults.splitVolumeLabels,
      labelSize: Number.isInteger(saved?.labelSize) && saved.labelSize >= profileLabelSizeRange.min && saved.labelSize <= profileLabelSizeRange.max
        ? saved.labelSize : defaults.labelSize,
      colors: { bars: color('bars'), up: color('up'), down: color('down'), POC: color('POC'), HVN: color('HVN'), LVN: color('LVN'),
        VAH: color('VAH'), VAL: color('VAL') },
      lines: { POC: saved?.lines?.POC !== false, HVN: saved?.lines?.HVN !== false, LVN: saved?.lines?.LVN !== false,
        VAH: saved?.lines?.VAH !== false, VAL: saved?.lines?.VAL !== false },
      rangeBox: {
        color: readColor(saved?.rangeBox?.color, defaults.rangeBox.color),
        opacity: Number.isInteger(opacity) && opacity >= 0 && opacity <= 100 ? opacity : defaults.rangeBox.opacity,
      },
    }
  } catch { return defaults }
}

export function saveVolumeProfilePreferences(preferences: VolumeProfilePreferences) {
  try { window.localStorage.setItem(storageKey, JSON.stringify(preferences)) } catch { /* Settings work without storage. */ }
}

export function readVolumeProfileSettingsOffset(): VolumeProfileSettingsOffset | null {
  try {
    const saved = JSON.parse(window.localStorage.getItem(dialogOffsetKey) ?? 'null')
    return Number.isFinite(saved?.x) && Number.isFinite(saved?.y) ? { x: saved.x, y: saved.y } : null
  } catch { return null }
}

export function saveVolumeProfileSettingsOffset(offset: VolumeProfileSettingsOffset) {
  try { window.localStorage.setItem(dialogOffsetKey, JSON.stringify(offset)) } catch { /* Dragging works without storage. */ }
}
