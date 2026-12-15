import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { chartClockToUtc } from '../../appearance/time-display/chart-clock'
import { useDisplayClock } from '../../appearance/time-display/useDisplayClock'
import { alertSoundSettings, type AlertSoundSettings } from '../../price-alerts/price-alert-tones'
import { useAlertSound } from '../../price-alerts/useAlertSound'
import { timeframeToSeconds } from '../chart-drawings/position-drawing-geometry'
import { chartTimeframes, type ChartTimeframe } from '../contracts/ChartTimeframe'
import type { MaLine } from '../indicators/ma/ma-preferences'
import { calculateTechnicalSnapshot, technicalColumns, technicalHistoryCount } from './technical-readings'
import { useTechnicalCandles } from './use-technical-candles'
import { useTechnicalNotifications } from './use-technical-notifications'

const settingsKey = 'fyodor.technical-alarm.v1'
const customSoundKey = 'fyodor.technical-alarm-audio.v1'
const liveAlarmWindowMs = 5 * 60_000
type TechnicalAlarmSettings = AlertSoundSettings & { timeframes: ChartTimeframe[] | null; notifyOnCross: boolean }
type LiveCross = { symbol: string; timeframe: ChartTimeframe; crossedAt: number; direction: 'up' | 'down' }

function readAlarm(): TechnicalAlarmSettings {
  try {
    const saved = JSON.parse(window.localStorage.getItem(settingsKey) ?? 'null')
    return { ...alertSoundSettings(saved, 1), playSound: saved?.playSound === true,
      notifyOnCross: saved?.notifyOnCross === true,
      timeframes: Array.isArray(saved?.timeframes) ? chartTimeframes.filter(frame => saved.timeframes.includes(frame)) : null }
  } catch {
    return { ...alertSoundSettings(null, 1), playSound: false, notifyOnCross: false, timeframes: null }
  }
}

export type TechnicalReading = ReturnType<typeof calculateTechnicalSnapshot> & {
  timeframe: ChartTimeframe; lastClosed: number | undefined; crossedAt: number | null
}

export function useTechnicalMonitor(visible: boolean, symbols: string, timeframes: ChartTimeframe[], sharedLines: readonly MaLine[]) {
  const displayClock = useDisplayClock()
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
  const saveNotifications = useCallback((notifyOnCross: boolean) => patchSettings({ notifyOnCross }), [patchSettings])
  const { notify, ...notifications } = useTechnicalNotifications(settings.notifyOnCross, saveNotifications)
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
  const { connected, scope, clock, rows } = useTechnicalCandles(
    visible || settings.playSound || settings.notifyOnCross ? symbols : '', timeframes, historyCount)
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
    const liveCrosses: LiveCross[] = []
    const frames = current.current.timeframes
    const now = Date.now()
    for (const [key, reading] of Object.entries(readings)) {
      const { comparison, lastClosed, crossedAt, timeframe } = reading
      if (!comparison || lastClosed === undefined) continue
      const through = previous[key]
      closed[key] = Math.max(through ?? lastClosed, lastClosed)
      if (through !== undefined && comparison.cross && comparison.cross.time > through &&
          crossedAt !== null && crossedAt <= now && now - crossedAt <= liveAlarmWindowMs &&
          (frames === null || frames.includes(timeframe))) {
        liveCrosses.push({ symbol: key.slice(0, key.indexOf(':')), timeframe, crossedAt, direction: comparison.cross.direction })
      }
    }
    baseline.current = { scope, closed }
    if (liveCrosses.length === 0) return
    const audible = () => {
      const { playSound, volume, timeframes: frames } = current.current
      return activeScope.current === scope && playSound && volume > 0 &&
        (frames === null || liveCrosses.some(cross => frames.includes(cross.timeframe)))
    }
    if (audible()) void playAlert(audible)

    if (current.current.notifyOnCross) {
      const [first] = liveCrosses
      const tag = `fyodor-technical-${scope.terminalId ?? ''}-${first.symbol}-${first.timeframe}-${first.crossedAt}`
      const time = (at: number) => displayClock.utc(at, 'time-short')
      if (liveCrosses.length === 1) {
        notify(`${first.symbol} ${first.timeframe} · MA crossover`,
          `EMA 75 crossed ${first.direction === 'up' ? 'above' : 'below'} SMA 200 · confirmed ${time(first.crossedAt)}`, tag)
      } else {
        const details = liveCrosses.slice(0, 4).map(cross =>
          `${cross.symbol} ${cross.timeframe} ${cross.direction === 'up' ? '↑' : '↓'} · ${time(cross.crossedAt)}`)
        if (liveCrosses.length > details.length) details.push(`+${liveCrosses.length - details.length} more`)
        notify(`Technical · ${liveCrosses.length} confirmed crossovers`, details.join('\n'), tag)
      }
    }
  }, [displayClock, notify, playAlert, readings, scope])

  return { columns, connected, rows, readings,
    alarm: { ...sound, ...settings, ...notifications, storageError,
      testNotification: () => notify('Technical · Test notification', 'Desktop notifications are enabled for confirmed crossovers.', 'fyodor-technical-test'),
      setTimeframes: (frames: TechnicalAlarmSettings['timeframes']) => patchSettings({ timeframes: frames }) } }
}
