import { readLineIndicatorPreferences, saveLineIndicatorPreferences, type LineIndicatorPreferences } from '../line-indicator-preferences'
import { defaultEfficiencyRatioLength } from './efficiency-ratio-calculation'

export const defaultEfficiencyRatioPreferences: LineIndicatorPreferences = {
  enabled: false, length: defaultEfficiencyRatioLength, lineColor: '#2ca9bc', lineWidth: 1,
}

const storageKey = 'fyodor.indicators.efficiency-ratio.v1'
export const readEfficiencyRatioPreferences = () => readLineIndicatorPreferences(storageKey, defaultEfficiencyRatioPreferences)
export const saveEfficiencyRatioPreferences = (preferences: LineIndicatorPreferences) => saveLineIndicatorPreferences(storageKey, preferences)
