import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { createPriceAlertSound } from './price-alert-sound'
import type { AlertSoundSettings, PriceAlertSoundId } from './price-alert-tones'
import { customAlertSoundMaxBytes, decodeCustomAlertSound, encodeCustomAlertSound,
  readCustomAlertSound, saveCustomAlertSound } from './custom-alert-sound'

export function useAlertSound({ current, settingsKey, customSoundKey, patchSettings, syncSettings, fallbackMessage, onEnabled, onStop }: {
  current: RefObject<AlertSoundSettings>
  settingsKey: string; customSoundKey: string
  patchSettings: (patch: Partial<AlertSoundSettings>) => void; syncSettings: () => void
  fallbackMessage: string; onEnabled?: () => Promise<void>; onStop?: () => void
}) {
  const [previewing, setPreviewing] = useState(false)
  const previewTimer = useRef<number | undefined>(undefined)
  const [soundBlocked, setSoundBlocked] = useState(false)
  const [customSoundName, setCustomSoundName] = useState(() => readCustomAlertSound(customSoundKey)?.name ?? null)
  const [customSoundError, setCustomSoundError] = useState('')
  const [customSoundLoading, setCustomSoundLoading] = useState(false)
  const customRequest = useRef(0)
  const playbackRequest = useRef(0)
  const customReady = useRef(false)
  const sound = useRef<ReturnType<typeof createPriceAlertSound> | null>(null)
  const mounted = useRef(true)
  const customDeliveryTimers = useRef(new Set<number>())
  const stopSound = useCallback(() => { onStop?.(); playbackRequest.current++; window.clearTimeout(previewTimer.current); sound.current?.stop(); setPreviewing(false) }, [onStop])
  const invalidateCustom = useCallback(() => { customRequest.current++; playbackRequest.current++; customReady.current = false }, [])
  useEffect(() => {
    const deliveryTimers = customDeliveryTimers.current
    mounted.current = true
    return () => {
      mounted.current = false
      for (const timer of deliveryTimers) window.clearTimeout(timer)
      deliveryTimers.clear()
      invalidateCustom()
      window.clearTimeout(previewTimer.current)
      sound.current?.dispose()
      sound.current = null
    }
  }, [invalidateCustom])
  const prepareCustomSound = useCallback(async (engine: ReturnType<typeof createPriceAlertSound>) => {
    if (!mounted.current || sound.current !== engine) return false
    if (current.current.soundId !== 'custom' || customReady.current) return true
    const source = readCustomAlertSound(customSoundKey)
    if (!source) {
      setCustomSoundError('Custom sound is missing. Upload an audio file again.')
      return false
    }
    const request = customRequest.current
    try {
      const buffer = await engine.decodeCustom(decodeCustomAlertSound(source.data))
      if (!mounted.current || sound.current !== engine || request !== customRequest.current) return false
      engine.setCustomBuffer(buffer); customReady.current = true
      setCustomSoundError('')
      return true
    } catch (error) {
      if (mounted.current && request === customRequest.current) setCustomSoundError((error as Error).message)
      return false
    }
  }, [current, customSoundKey])
  const enableSound = useCallback(async () => {
    sound.current ??= createPriceAlertSound()
    const engine = sound.current
    engine.setVolume(current.current.volume)
    const enabled = await engine.unlock()
    await prepareCustomSound(engine)
    if (mounted.current && sound.current === engine) { setSoundBlocked(!enabled); await onEnabled?.() }
  }, [current, onEnabled, prepareCustomSound])
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key !== customSoundKey && event.key !== settingsKey && event.key !== null) return
      playbackRequest.current++
      window.clearTimeout(previewTimer.current); setPreviewing(false)
      sound.current?.stop()
      if (event.key !== settingsKey) {
        invalidateCustom(); sound.current?.setCustomBuffer(null)
        setCustomSoundName(readCustomAlertSound(customSoundKey)?.name ?? null)
        setCustomSoundLoading(false)
      }
      if (event.key !== customSoundKey) syncSettings()
      if (sound.current && current.current.soundId === 'custom') void enableSound()
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [current, customSoundKey, enableSound, invalidateCustom, settingsKey, syncSettings])
  const previewSound = useCallback(async () => {
    const request = ++playbackRequest.current
    sound.current ??= createPriceAlertSound()
    const engine = sound.current
    engine.setVolume(current.current.volume)
    setSoundBlocked(true)
    const enabled = await engine.unlock()
    const ready = await prepareCustomSound(engine)
    if (!mounted.current || sound.current !== engine || request !== playbackRequest.current) return
    const played = enabled && ready && engine.play(current.current.duration, current.current.soundId)
    setSoundBlocked(!enabled || (ready && !played))
    setPreviewing(played)
    window.clearTimeout(previewTimer.current)
    if (played) previewTimer.current = window.setTimeout(() => setPreviewing(false), current.current.duration * 1000)
  }, [current, prepareCustomSound])
  const uploadCustomSound = useCallback(async (file: File) => {
    const request = ++customRequest.current
    playbackRequest.current++
    window.clearTimeout(previewTimer.current); sound.current?.stop(); setPreviewing(false)
    setCustomSoundError(''); setCustomSoundLoading(true)
    try {
      if (!/\.(mp3|wav|ogg)$/i.test(file.name)) throw new Error('Choose an MP3, WAV or OGG audio file.')
      if (!file.size || file.size > customAlertSoundMaxBytes) throw new Error('Choose a nonempty audio file up to 2 MB.')
      sound.current ??= createPriceAlertSound()
      const engine = sound.current
      engine.setVolume(current.current.volume)
      const enabled = await engine.unlock()
      const bytes = await file.arrayBuffer()
      const buffer = await engine.decodeCustom(bytes.slice(0))
      if (!mounted.current || sound.current !== engine || request !== customRequest.current) return
      const source = { name: file.name, data: encodeCustomAlertSound(bytes) }
      if (!saveCustomAlertSound(source, customSoundKey)) throw new Error('Cannot save this audio file in browser storage. Try a smaller file.')
      engine.stop(); engine.setCustomBuffer(buffer); customReady.current = true
      setCustomSoundName(source.name); setSoundBlocked(!enabled)
      patchSettings({ soundId: 'custom' })
    } catch (error) {
      if (mounted.current && request === customRequest.current) setCustomSoundError((error as Error).message)
    } finally {
      if (mounted.current && request === customRequest.current) setCustomSoundLoading(false)
    }
  }, [current, customSoundKey, patchSettings])
  const playAlert = useCallback(async (valid: () => boolean) => {
    if (!valid()) return false
    const request = ++playbackRequest.current
    sound.current ??= createPriceAlertSound()
    const engine = sound.current
    engine.setVolume(current.current.volume)
    const enabled = await engine.unlock()
    if (!mounted.current || sound.current !== engine || !valid() || request !== playbackRequest.current) return false
    if (!enabled) { setSoundBlocked(true); return false }
    let ready = false
    let timeout = 0
    try {
      ready = await Promise.race([prepareCustomSound(engine), new Promise<boolean>(resolve => {
        timeout = window.setTimeout(() => resolve(false), 2000)
        customDeliveryTimers.current.add(timeout)
      })])
    } finally {
      window.clearTimeout(timeout)
      customDeliveryTimers.current.delete(timeout)
    }
    if (!mounted.current || sound.current !== engine || !valid() || request !== playbackRequest.current) return false
    if (!ready) setCustomSoundError(fallbackMessage)
    engine.setVolume(current.current.volume)
    const played = engine.play(current.current.duration, ready ? current.current.soundId : 'thin')
    window.clearTimeout(previewTimer.current)
    setSoundBlocked(!played); setPreviewing(false)
    return played
  }, [current, fallbackMessage, prepareCustomSound])
  const setSound = useCallback((playSound: boolean, duration: number, soundId?: PriceAlertSoundId) => {
    if (soundId && soundId !== current.current.soundId) {
      invalidateCustom(); setCustomSoundLoading(false); setCustomSoundError('')
    }
    playbackRequest.current++; window.clearTimeout(previewTimer.current); sound.current?.stop(); setPreviewing(false)
    patchSettings({ playSound, duration, soundId: soundId ?? current.current.soundId })
    if (playSound) void enableSound()
  }, [current, enableSound, invalidateCustom, patchSettings])
  const setVolume = useCallback((volume: number) => {
    if (!Number.isFinite(volume)) return
    const value = Math.max(0, Math.min(100, volume))
    sound.current?.setVolume(value); patchSettings({ volume: value })
  }, [patchSettings])
  return { setSound, setVolume, stopSound, previewSound, previewing, enableSound, playAlert, soundBlocked,
    customSoundName, customSoundError, customSoundLoading, uploadCustomSound }
}
