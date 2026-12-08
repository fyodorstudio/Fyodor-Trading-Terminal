import { useCallback, useState } from 'react'
import type { LineIndicatorPreferences } from './line-indicator-preferences'

export function useLineIndicatorPreferences(read: () => LineIndicatorPreferences, save: (next: LineIndicatorPreferences) => void) {
  const [preferences, setPreferences] = useState(read)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const change = useCallback((next: LineIndicatorPreferences) => { save(next); setPreferences(next) }, [save])
  const toggle = useCallback(() => setPreferences(current => {
    const next = { ...current, enabled: !current.enabled }
    save(next)
    return next
  }), [save])
  return { preferences, change, toggle, settingsOpen, setSettingsOpen }
}
