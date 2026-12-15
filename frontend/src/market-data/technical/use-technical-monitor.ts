import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { chartClockToUtc } from '../../appearance/time-display/chart-clock'
import { alertSoundSettings, type AlertSoundSettings } from '../../price-alerts/price-alert-tones'
import { useAlertSound } from '../../price-alerts/useAlertSound'
import { timeframeToSeconds } from '../chart-drawings/position-drawing-geometry'
import { chartTimeframes, type ChartTimeframe } from '../contracts/ChartTimeframe'
import type { MaLine } from '../indicators/ma/ma-preferences'
import { calculateTechnicalSnapshot, technicalColumns, technicalHistoryCount } from './technical-readings'
import { useTechnicalCandles } from './use-technical-candles'

const settingsKey = 'fyodor.technical-alarm.v1'
const customSoundKey = 'fyodor.technical-alarm-audio.v1'
const liveAlarmWindowMs = 5 * 60_000
type TechnicalAlarmSettings = AlertSoundSettings & { timeframes: ChartTimeframe[] | null }

function readAlarm(): TechnicalAlarmSettings {
  try {
    const saved = JSON.parse(window.localStorage.getItem(settingsKey) ?? 'null')
    return { ...alertSoundSettings(saved, 1), playSound: saved?.playSound === true,
      timeframes: Array.isArray(saved?.timeframes) ? chartTimeframes.filter(frame => saved.timeframes.includes(frame)) : null }
  } catch {
    return { ...alertSoundSettings(null, 1), playSound: false, timeframes: null }
  }
}

export type TechnicalReading = ReturnType<typeof calculateTechnicalSnapshot> & {
  timeframe: ChartTimeframe; lastClosed: number | undefined; crossedAt: number | null
}

export function useTechnicalMonitor(visible: boolean, symbols: string, timeframes: ChartTimeframe[], sharedLines: readonly MaLine[]) {
  const [settings, setSettings] = useState(readAlarm)
  const [storageError, setStorageError] = useState(false)
  const current = useRef(settings)
  const patchSettings = useCallback((patch: Partial<TechnicalAlarmSettings>) => {
    const next = { ...current.current, ...patch }
    current.current = next
    setSettings(next)
    try { window.localStorage.setItem(settingsKey, JSON.stringify(next)); setStorageError(false) }
    catch { setStorageError(true) }
  }, [])
  const syncSettings = useCallback(() => {
    current.current = readAlarm()
    setSettings(current.current)
  }, [])
  const sound = useAlertSound({ current, settingsKey, customSoundKey, patchSettings, syncSettings,
    fallbackMessage: 'Custom sound unavailable. The crossover alarm used Thin. Re-upload the file to restore it.' })
  const { enableSound, playAlert } = sound
  useEffect(() => {
    if (!settings.playSound) return
    const prepare = () => { if (current.current.volume > 0) void enableSound() }
    window.addEventListener('pointerdown', prepare, { once: true })
    window.addEventListener('keydown', prepare, { once: true })
    return () => {
      window.removeEventListener('pointerdown', prepare)
      window.removeEventListener('keydown', prepare)
    }
  }, [enableSound, settings.playSound])

  const columns = useMemo(() => technicalColumns(sharedLines), [sharedLines])
  const historyCount = technicalHistoryCount(columns.lines)
  const { connected, scope, clock, rows } = useTechnicalCandles(visible || settings.playSound ? symbols : '', timeframes, historyCount)
  const readings = useMemo(() => {
    const next: Record<string, TechnicalReading> = {}
    for (const [key, row] of Object.entries(rows)) {
      if (!row) continue
      const timeframe = key.slice(key.indexOf(':') + 1) as ChartTimeframe
      const snapshot = calculateTechnicalSnapshot(row.bars, row.closedCount, columns.lines, columns.pair)
      const cross = snapshot.comparison?.cross
      next[key] = { ...snapshot, timeframe, lastClosed: row.bars[row.closedCount - 1]?.time,
        crossedAt: cross ? chartClockToUtc((cross.time + timeframeToSeconds(timeframe)) * 1000, clock) : null }
    }
    return next
  }, [clock, columns, rows])

  const activeScope = useRef(scope)
  useLayoutEffect(() => { activeScope.current = scope }, [scope])
  const baseline = useRef<{ scope: typeof scope; closed: Record<string, number> }>({ scope, closed: {} })
  useEffect(() => {
    const previous = baseline.current.scope === scope ? baseline.current.closed : {}
    const closed: Record<string, number> = {}
    const liveFrames = new Set<ChartTimeframe>()
    const now = Date.now()
    for (const [key, reading] of Object.entries(readings)) {
      const { comparison, lastClosed, crossedAt, timeframe } = reading
      if (!comparison || lastClosed === undefined) continue
      const through = previous[key]
      closed[key] = Math.max(through ?? lastClosed, lastClosed)
      if (through !== undefined && comparison.cross && comparison.cross.time > through &&
          crossedAt !== null && crossedAt <= now && now - crossedAt <= liveAlarmWindowMs) liveFrames.add(timeframe)
    }
    baseline.current = { scope, closed }
    const audible = () => {
      const { playSound, volume, timeframes: frames } = current.current
      return activeScope.current === scope && playSound && volume > 0 &&
        liveFrames.size > 0 && (frames === null || frames.some(frame => liveFrames.has(frame)))
    }
    if (audible()) void playAlert(audible)
  }, [playAlert, readings, scope])

  return { columns, connected, rows, readings,
    alarm: { ...sound, ...settings, storageError, setTimeframes: (frames: TechnicalAlarmSettings['timeframes']) => patchSettings({ timeframes: frames }) } }
}
