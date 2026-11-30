import { useCallback, useEffect, useRef, useState } from 'react'
import { createPriceAlertSound } from '../../../price-alerts/price-alert-sound'
import { monitorStorageKey, readProfileMonitors, type ProfileMonitor, type ProfileMonitorReading } from './volume-profile-alerts'

export function useProfileAlerts(broker: string | null, onNotice: (message: string) => void) {
  const [monitors, setMonitors] = useState(readProfileMonitors)
  const [readings, setReadings] = useState<Record<string, ProfileMonitorReading>>({})
  const [lastTriggered, setLastTriggered] = useState<Record<string, number>>({})
  const [notice, setNotice] = useState<string | null>(null)
  const current = useRef(monitors)
  const sound = useRef<ReturnType<typeof createPriceAlertSound> | null>(null)
  const enableSound = useCallback(() => {
    sound.current ??= createPriceAlertSound()
    void sound.current.unlock()
  }, [])

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key !== monitorStorageKey && event.key !== null) return
      current.current = readProfileMonitors()
      setMonitors(current.current)
    }
    window.addEventListener('storage', sync)
    if (current.current.length) window.addEventListener('pointerdown', enableSound, { once: true })
    return () => {
      window.removeEventListener('storage', sync)
      window.removeEventListener('pointerdown', enableSound)
      sound.current?.dispose()
      sound.current = null
    }
  }, [enableSound])

  const commit = (next: ProfileMonitor[]) => {
    current.current = next
    setMonitors(next)
    try { window.localStorage.setItem(monitorStorageKey, JSON.stringify(next)) }
    catch { setNotice('VP monitors could not be saved on this device.') }
  }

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
    sound.current?.play(1)
  }, [broker, onNotice])

  return {
    monitors: monitors.filter(item => item.broker === broker), readings, lastTriggered, onReading, onEvents, enableSound,
    notice, dismissNotice: () => setNotice(null),
    monitor(symbol: string, timeframe: ProfileMonitor['timeframe'], lookbackMinutes: number) {
      if (!broker || !symbol || current.current.some(item => item.broker === broker && item.symbol === symbol)) return
      commit([...current.current, { broker, symbol, timeframe, lookbackMinutes, nodes: [], pocChanges: false }])
    },
    update(next: ProfileMonitor) {
      enableSound()
      commit(current.current.map(item => item.broker === next.broker && item.symbol === next.symbol ? next : item))
    },
    remove(symbol: string) {
      commit(current.current.filter(item => item.broker !== broker || item.symbol !== symbol))
    },
  }
}
