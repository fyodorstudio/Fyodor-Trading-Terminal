import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { alertSoundSettings, type AlertSoundSettings } from '../../../price-alerts/price-alert-tones'
import { useAlertSound } from '../../../price-alerts/useAlertSound'
import { monitorStorageKey, readProfileMonitors, type ProfileMonitor, type ProfileMonitorReading } from './volume-profile-alerts'

const soundSettingsKey = 'fyodor.vp-alert-sound.v1'
const customSoundKey = 'fyodor.vp-alert-custom-sound.v1'

function readSoundSettings() {
  try { return alertSoundSettings(JSON.parse(window.localStorage.getItem(soundSettingsKey) ?? 'null'), 1) }
  catch { return alertSoundSettings(null, 1) }
}

export function useProfileAlerts(broker: string | null, onNotice: (message: string) => void) {
  const [monitors, setMonitors] = useState(readProfileMonitors)
  const [readings, setReadings] = useState<Record<string, ProfileMonitorReading>>({})
  const [lastTriggered, setLastTriggered] = useState<Record<string, number>>({})
  const [notice, setNotice] = useState<string | null>(null)
  const [soundSettings, setSoundSettings] = useState(readSoundSettings)
  const [soundStorageError, setSoundStorageError] = useState(false)
  const current = useRef(monitors)
  const activeBroker = useRef(broker)
  const currentSound = useRef(soundSettings)
  useLayoutEffect(() => { activeBroker.current = broker }, [broker])
  const patchSoundSettings = useCallback((patch: Partial<AlertSoundSettings>) => {
    const next = { ...currentSound.current, ...patch }
    currentSound.current = next
    setSoundSettings(next)
    try { window.localStorage.setItem(soundSettingsKey, JSON.stringify(next)); setSoundStorageError(false) }
    catch { setSoundStorageError(true) }
  }, [])
  const syncSoundSettings = useCallback(() => {
    currentSound.current = readSoundSettings()
    setSoundSettings(currentSound.current)
  }, [])
  const sound = useAlertSound({ current: currentSound, settingsKey: soundSettingsKey, customSoundKey,
    patchSettings: patchSoundSettings, syncSettings: syncSoundSettings,
    fallbackMessage: 'Custom sound unavailable. This VP alert used Thin. Re-upload the file to restore it.' })
  const { enableSound, playAlert } = sound
  const enableConfiguredSound = useCallback(() => {
    if (currentSound.current.playSound && currentSound.current.volume > 0) void enableSound()
  }, [enableSound])
  const playConfiguredSound = useCallback((valid: () => boolean) => {
    void playAlert(() => currentSound.current.playSound && currentSound.current.volume > 0 && valid())
  }, [playAlert])

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key !== monitorStorageKey && event.key !== null) return
      current.current = readProfileMonitors()
      setMonitors(current.current)
    }
    const prepare = () => {
      if (current.current.some(monitor => monitor.broker === activeBroker.current && (monitor.nodes.length || monitor.pocChanges))) {
        enableConfiguredSound()
      }
    }
    window.addEventListener('storage', sync)
    window.addEventListener('pointerdown', prepare)
    window.addEventListener('keydown', prepare)
    return () => {
      window.removeEventListener('storage', sync)
      window.removeEventListener('pointerdown', prepare)
      window.removeEventListener('keydown', prepare)
    }
  }, [enableConfiguredSound])

  const commit = useCallback((next: ProfileMonitor[]) => {
    current.current = next
    setMonitors(next)
    try { window.localStorage.setItem(monitorStorageKey, JSON.stringify(next)) }
    catch { setNotice('VP monitors could not be saved on this device.') }
  }, [])

  const monitor = useCallback((symbol: string, timeframe: ProfileMonitor['timeframe'], lookbackMinutes: number) => {
    if (!broker || !symbol || current.current.some(item => item.broker === broker && item.symbol === symbol)) return
    commit([...current.current, { broker, symbol, timeframe, lookbackMinutes, nodes: [], pocChanges: false }])
  }, [broker, commit])

  const onReading = useCallback((key: string, reading: ProfileMonitorReading | null) => {
    setReadings(previous => {
      if (!reading && !previous[key]) return previous
      if (reading && JSON.stringify(previous[key]) === JSON.stringify(reading)) return previous
      if (reading) return { ...previous, [key]: reading }
      const next = { ...previous }
      delete next[key]
      return next
    })
  }, [])

  const onEvents = useCallback((symbol: string, events: string[], replay = false) => {
    if (!current.current.some(item => item.broker === broker && item.symbol === symbol) || !events.length) return
    const messages = events.map(event => `${replay ? 'Replay test · ' : ''}${symbol} · ${event}`)
    const now = Date.now()
    setLastTriggered(previous => ({ ...previous, [`${replay ? 'replay:' : ''}${broker}:${symbol}`]: now }))
    for (const message of messages) onNotice(message)
    setNotice(messages.join(' · '))
    playConfiguredSound(() => broker === activeBroker.current &&
      current.current.some(item => item.broker === broker && item.symbol === symbol && (item.nodes.length > 0 || item.pocChanges)))
  }, [broker, onNotice, playConfiguredSound])

  return {
    monitors: monitors.filter(item => item.broker === broker), readings, lastTriggered, onReading, onEvents,
    enableSound: enableConfiguredSound, playConfiguredSound,
    sound: { ...soundSettings, ...sound, storageError: soundStorageError },
    notice, dismissNotice: () => setNotice(null),
    monitor,
    update(next: ProfileMonitor) {
      if (next.nodes.length || next.pocChanges) enableConfiguredSound()
      commit(current.current.map(item => item.broker === next.broker && item.symbol === next.symbol ? next : item))
    },
    remove(symbol: string) {
      commit(current.current.filter(item => item.broker !== broker || item.symbol !== symbol))
    },
  }
}
