import { useRef, type ReactNode } from 'react'
import { alertSoundDurations, priceAlertSounds, type AlertSoundSettings, type PriceAlertSoundId } from './price-alert-tones'
import type { useAlertSound } from './useAlertSound'
import './price-alerts.css'

type Controls = Omit<ReturnType<typeof useAlertSound>, 'playAlert'> & AlertSoundSettings & { storageError: boolean }

export function AlertSoundControls({ controller, name, action, children }: {
  controller: Controls; name: 'Price alert' | 'VP alert'; action?: ReactNode; children?: ReactNode
}) {
  const soundFileInput = useRef<HTMLInputElement>(null)
  return <div className="price-alert-controls" role="group" aria-label={name + ' sound settings'}>
      <div className="price-alert-create">
        {action}
        <label><input type="checkbox" checked={controller.playSound} onChange={event => controller.setSound(event.target.checked, controller.duration)} /> Play sound</label>
        <button type="button" className="price-alert-upload" aria-label={name === 'Price alert' ? 'Upload custom alert sound' : 'Upload custom VP alert sound'} disabled={controller.customSoundLoading}
          title={controller.customSoundLoading ? 'Loading audio…' : 'Upload custom sound · MP3, WAV or OGG · up to 2 MB / 60 seconds'}
          onClick={() => soundFileInput.current?.click()}>
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M10 13V2m-4 4 4-4 4 4M3 12v5h14v-5" />
          </svg>
        </button>
        <input ref={soundFileInput} type="file" hidden aria-label={name === 'Price alert' ? 'Custom alert audio file' : 'Custom VP alert audio file'} accept=".mp3,.wav,.ogg,audio/mpeg,audio/wav,audio/ogg"
          onChange={event => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) void controller.uploadCustomSound(file)
          }} />
      </div>
      <div className="price-alert-sound">
        <select aria-label={name + ' sound'} value={controller.soundId} onChange={event => controller.setSound(controller.playSound, controller.duration, event.target.value as PriceAlertSoundId)}>
          {priceAlertSounds.map(sound => <option key={sound.id} value={sound.id}>{sound.label}</option>)}
          {(controller.customSoundName || controller.soundId === 'custom') && <option value="custom">Custom · {controller.customSoundName || 'Upload audio'}</option>}
        </select>
        <select aria-label={name + ' sound duration'} value={controller.duration} onChange={event => controller.setSound(controller.playSound, Number(event.target.value))}>
          {alertSoundDurations.map(seconds => <option key={seconds} value={seconds}>{seconds} seconds</option>)}
        </select><button type="button" disabled={controller.customSoundLoading} onClick={() => controller.previewing ? controller.stopSound() : void controller.previewSound()}>{controller.previewing ? 'Stop' : 'Preview'}</button></div>
      <label>Volume <input aria-label={name + ' volume'} type="range" min="0" max="100" value={controller.volume}
        onChange={event => controller.setVolume(Number(event.target.value))} /><output>{controller.volume}%</output></label>
      {controller.customSoundError && <p role="alert">{controller.customSoundError}</p>}
      {children}
      {controller.storageError && <p role="alert">Browser storage unavailable. Changes are kept for this session only.</p>}
      {controller.soundBlocked && <p role="alert">Sound is blocked. <button type="button" onClick={() => void controller.enableSound()}>Enable sound</button></p>}
      {controller.playSound && controller.volume === 0 && <p role="alert">{name} volume is 0. Alerts will be silent.</p>}
    </div>
}
