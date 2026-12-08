import { readLineIndicatorPreferences, saveLineIndicatorPreferences, type LineIndicatorPreferences } from '../line-indicator-preferences'

export type AtrPreferences = LineIndicatorPreferences

export const defaultAtrPreferences: AtrPreferences = {
  enabled: false, length: 14, lineColor: '#ef5350', lineWidth: 1,
}

const storageKey = 'fyodor.indicators.atr.v1'
export const readAtrPreferences = () => readLineIndicatorPreferences(storageKey, defaultAtrPreferences)
export const saveAtrPreferences = (preferences: AtrPreferences) => saveLineIndicatorPreferences(storageKey, preferences)
