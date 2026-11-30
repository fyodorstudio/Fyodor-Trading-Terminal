export type PriceAlertSoundId = 'thin' | 'bell' | 'double-beep' | 'digital' | 'soft-chime'
  | 'pulse' | 'triple-beep' | 'doorbell' | 'rising-chime' | 'falling-chime' | 'sonar' | 'buzzer' | 'custom'

type Tone = { offset: number; duration: number; frequency: number; waveform: OscillatorType; volume: number }
type AlertSound = { id: PriceAlertSoundId; label: string; interval: number; tones: Tone[] }

// Shared with the independent desktop alarm worker.
import presets from '../../../config/alert-sounds.json'
export const priceAlertSounds = presets as AlertSound[]

export type AlertSoundSettings = { playSound: boolean; duration: number; soundId: PriceAlertSoundId; volume: number }
export const alertSoundDurations = [1, 3, 5, 10]

export function alertSoundSettings(value: Partial<AlertSoundSettings> | null, defaultDuration: number): AlertSoundSettings {
  return {
    playSound: value?.playSound !== false,
    duration: value?.duration !== undefined && alertSoundDurations.includes(value.duration) ? value.duration : defaultDuration,
    soundId: value?.soundId === 'custom' ? 'custom' : priceAlertSounds.find(sound => sound.id === value?.soundId)?.id ?? 'thin',
    volume: typeof value?.volume === 'number' && Number.isFinite(value.volume) ? Math.max(0, Math.min(100, value.volume)) : 30,
  }
}
