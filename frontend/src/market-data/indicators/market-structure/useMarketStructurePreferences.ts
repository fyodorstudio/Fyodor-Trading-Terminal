import { useCallback, useRef, useState } from 'react'
import {
  readMarketStructurePreferences, saveMarketStructurePreferences, type MarketStructurePreferences,
} from './market-structure-preferences'

export function useMarketStructurePreferences() {
  const [marketStructure, setMarketStructure] = useState(readMarketStructurePreferences)
  const current = useRef(marketStructure)
  const [marketStructureSettingsOpen, setMarketStructureSettingsOpen] = useState(false)
  const changeMarketStructure = useCallback((changes: Partial<MarketStructurePreferences>) => {
    const next = { ...current.current, ...changes }
    current.current = next
    saveMarketStructurePreferences(next)
    setMarketStructure(next)
  }, [])
  const toggleMarketStructure = () => changeMarketStructure({ enabled: !current.current.enabled })

  return { marketStructure, changeMarketStructure, toggleMarketStructure, marketStructureSettingsOpen, setMarketStructureSettingsOpen }
}
