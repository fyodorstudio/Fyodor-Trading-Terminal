import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { LineIndicatorPreferences } from './line-indicator-preferences'
import './rsi/rsi.css'

export function LineIndicatorSettingsDialog({ abbreviation, name, preferences, defaults, onSave, onClose, children }: {
  abbreviation: string
  name: string
  preferences: LineIndicatorPreferences
  defaults: LineIndicatorPreferences
  onSave: (next: LineIndicatorPreferences) => void
  onClose: () => void
  children: ReactNode
}) {
  const [draft, setDraft] = useState(preferences)
  const [error, setError] = useState('')
  const dialog = useRef<HTMLFormElement>(null)
  const id = useId()
  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null
    dialog.current?.querySelector<HTMLButtonElement>('button')?.focus()
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose() }
      if (event.key !== 'Tab') return
      const controls = [...(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled)') ?? [])]
      const first = controls[0], last = controls.at(-1)
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
    window.addEventListener('keydown', keydown, true)
    return () => { window.removeEventListener('keydown', keydown, true); previousFocus?.focus() }
  }, [onClose])
  return <div className="rsi-dialog-backdrop" onPointerDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <form ref={dialog} className="rsi-settings-dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}
      onSubmit={event => {
        event.preventDefault()
        if (!Number.isInteger(draft.length) || draft.length < 1 || draft.length > 1000) {
          setError(`${abbreviation} length must be a whole number from 1 to 1000.`); return
        }
        onSave({ ...draft, enabled: preferences.enabled }); onClose()
      }}>
      <header><strong id={`${id}-title`}>{abbreviation}</strong><button type="button" onClick={onClose} aria-label={`Close ${abbreviation} settings`}>×</button></header>
      <div className="rsi-settings-body">
        <fieldset><legend>{name}</legend>
          <label>{abbreviation} length<input aria-label={`${abbreviation} length`} type="number" min="1" max="1000" step="1" required value={draft.length}
            onChange={event => { setDraft({ ...draft, length: Number(event.target.value) }); setError('') }} /></label>
          <label>Line color<input type="color" aria-label={`${abbreviation} color`} value={draft.lineColor}
            onChange={event => setDraft({ ...draft, lineColor: event.target.value })} /></label>
          <label>Line thickness<select aria-label={`${abbreviation} thickness`} value={draft.lineWidth}
            onChange={event => setDraft({ ...draft, lineWidth: Number(event.target.value) as LineIndicatorPreferences['lineWidth'] })}>
            {[1, 2, 3, 4].map(width => <option key={width} value={width}>{width} px</option>)}
          </select></label>
        </fieldset>
        <p>{children}</p>
        {error && <p role="alert">{error}</p>}
      </div>
      <footer><button type="button" onClick={() => { setDraft({ ...defaults, enabled: preferences.enabled }); setError('') }}>Reset defaults</button>
        <button type="button" onClick={onClose}>Cancel</button><button type="submit">OK</button></footer>
    </form>
  </div>
}
