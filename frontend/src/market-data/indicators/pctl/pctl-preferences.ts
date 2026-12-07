export type PctlPreferences = { enabled: boolean; swingStrength: number }

export const pctlSwingStrengthLimits = { min: 1, max: 99 }
const defaults: PctlPreferences = { enabled: false, swingStrength: 8 }
const storageKey = 'fyodor.indicators.pctl.v1'

export function readPctlPreferences(): PctlPreferences {
  try {
    const preferences = JSON.parse(window.localStorage.getItem(storageKey) ?? '{}')
    const strength = preferences?.swingStrength
    return {
      enabled: preferences?.enabled === true,
      swingStrength: Number.isInteger(strength) && strength >= pctlSwingStrengthLimits.min && strength <= pctlSwingStrengthLimits.max
        ? strength : defaults.swingStrength,
    }
  } catch { return defaults }
}

export function savePctlPreferences(preferences: PctlPreferences) {
  try { window.localStorage.setItem(storageKey, JSON.stringify(preferences)) }
  catch { /* Settings remain usable when local storage is unavailable. */ }
}
