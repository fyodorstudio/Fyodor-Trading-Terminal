import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import type { PriceAlert, PriceAlertStore } from './price-alert-store'

export const priceSoundRecoveryMs = 5 * 60_000
const key = (alert: PriceAlert) => alert.soundDeliveryId ?? `${alert.id}:${alert.triggeredAt}:${alert.price}`

function pendingSound(alert: PriceAlert) {
  if (!alert.zone && alert.status !== 'triggered') return
  return alert.queuedSounds?.[0] ?? (alert.soundStatus === 'pending' ? { id: key(alert), at: alert.triggeredAt } : undefined)
}

function settleSounds(alert: PriceAlert, now: number, muted: boolean, played?: string): PriceAlert {
  const fresh = (at: number | null) => at !== null && now - at <= priceSoundRecoveryMs
  const queue = alert.queuedSounds
  const remaining = queue?.filter(sound => !muted && fresh(sound.at) && sound.id !== played)
  const soundStatus = alert.soundStatus === 'pending'
    ? muted ? 'muted' : !fresh(alert.triggeredAt) ? 'missed' : played === key(alert) ? 'played' : 'pending'
    : alert.soundStatus
  if (alert.zone && remaining?.length !== queue?.length) {
    return { ...alert, queuedSounds: remaining?.length ? remaining : undefined, soundStatus }
  }
  return alert.soundStatus === soundStatus ? alert : { ...alert, soundStatus }
}

// Persisted trigger state and sound delivery are separate. Browser audio failure
// must never silently consume a one-shot crossing or require crossing it again.
export function usePriceAlertDelivery(store: PriceAlertStore, current: RefObject<PriceAlertStore>, commit: (next: PriceAlertStore) => void,
  attempt: (valid: () => boolean) => Promise<boolean>) {
  const timer = useRef(0), inFlight = useRef(false), mounted = useRef(true)
  const nextPlaybackAt = useRef(0)
  const runner = useRef<() => Promise<void>>(async () => {})
  const flush = useCallback(async () => {
    window.clearTimeout(timer.current)
    if (!mounted.current) return
    const now = Date.now(), state = current.current
    if (!state.alerts.some(pendingSound)) return
    const alerts = state.alerts.map(alert => settleSounds(alert, now, !state.playSound || state.volume === 0))
    if (alerts.some((alert, index) => alert !== state.alerts[index])) commit({ ...state, alerts })
    const batch = new Set(alerts.flatMap(alert => {
      const sound = pendingSound(alert)
      return sound ? [sound.id] : []
    }))
    if (!batch.size || inFlight.current) return
    if (now < nextPlaybackAt.current) {
      timer.current = window.setTimeout(() => void runner.current(), nextPlaybackAt.current - now)
      return
    }
    inFlight.current = true
    const valid = () => mounted.current && current.current.playSound && current.current.volume > 0 &&
      current.current.alerts.some(alert => {
        const sound = pendingSound(alert)
        return sound?.at != null && batch.has(sound.id) && Date.now() - sound.at <= priceSoundRecoveryMs
      })
    try {
      const played = await attempt(valid)
      if (played && valid()) {
        const playedAt = Date.now()
        const latest = current.current
        // Give each recovered crossing time to sound before replaying the next one.
        if (latest.alerts.some(alert => alert.queuedSounds?.some(sound => batch.has(sound.id)))) nextPlaybackAt.current = playedAt + 1000
        commit({ ...latest, alerts: latest.alerts.map(alert => {
          const sound = pendingSound(alert)
          return sound && batch.has(sound.id) ? settleSounds(alert, playedAt, false, sound.id) : alert
        }) })
      }
    } catch { /* Remain pending, with a visible status and bounded retry. */ }
    finally {
      inFlight.current = false
      if (mounted.current && current.current.alerts.some(pendingSound)) timer.current = window.setTimeout(() => void runner.current(), 1000)
    }
  }, [attempt, commit, current])
  useLayoutEffect(() => { runner.current = flush }, [flush])
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; window.clearTimeout(timer.current) } }, [])
  useEffect(() => { void flush() }, [store, flush])
  const silence = useCallback(() => {
    const state = current.current
    if (state.alerts.some(alert => pendingSound(alert) || alert.soundStatus === 'missed')) commit({ ...state,
      alerts: state.alerts.map(alert => alert.soundStatus === 'missed' ? { ...alert, soundStatus: 'muted', queuedSounds: undefined }
        : settleSounds(alert, Date.now(), true)) })
    window.clearTimeout(timer.current)
  }, [commit, current])
  const pendingSounds = store.alerts.reduce((count, alert) => count
    + (alert.queuedSounds?.length ?? 0) + Number(alert.soundStatus === 'pending'), 0)
  return { flush, silence, pendingSounds,
    missedSounds: store.alerts.filter(alert => alert.soundStatus === 'missed').length }
}
