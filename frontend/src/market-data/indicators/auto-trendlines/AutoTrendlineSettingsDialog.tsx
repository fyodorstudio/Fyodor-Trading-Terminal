import { useEffect, useId, useRef, useState } from 'react'
import {
  defaultAutoTrendlinePreferences, trendlineInputFields, trendlineInputKeys, trendlineWidths,
  validTrendlineInput, type AutoTrendlinePreferences,
} from './auto-trendline-preferences'
import '../rsi/rsi.css'

export function AutoTrendlineSettingsDialog({ preferences, onSave, onClose }: {
  preferences: AutoTrendlinePreferences
  onSave: (next: AutoTrendlinePreferences) => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState(preferences)
  const [tab, setTab] = useState<'Input' | 'Style'>('Input')
  const [error, setError] = useState('')
  const dialog = useRef<HTMLFormElement>(null)
  const id = useId()

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null
    dialog.current?.querySelector('button')?.focus()
    function keydown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      }
      if (event.key !== 'Tab') return
      const controls = [...(dialog.current?.querySelectorAll<HTMLElement>('button, input, select') ?? [])]
        .filter(control => control.tabIndex >= 0)
      const first = controls[0], last = controls.at(-1)
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last?.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first?.focus()
      }
    }
    window.addEventListener('keydown', keydown, true)
    return () => { window.removeEventListener('keydown', keydown, true); previousFocus?.focus() }
  }, [onClose])

  function save() {
    const invalid = trendlineInputKeys.find(key => !validTrendlineInput(key, draft.input[key]))
    if (invalid) {
      const { label, min, max } = trendlineInputFields[invalid]
      setError(`${label} must be a whole number from ${min} to ${max}.`)
    } else if (draft.input.lookback <= 2 * draft.input.touchSpacing + draft.input.swingStrength) {
      setError('Maximum line age must exceed twice the touch spacing plus the swing strength.')
    } else {
      onSave({ ...draft, enabled: preferences.enabled })
      onClose()
      return
    }
    setTab('Input')
  }

  function updateStyle(patch: Partial<AutoTrendlinePreferences['style']>) {
    setDraft(current => ({ ...current, style: { ...current.style, ...patch } }))
  }

  return <div className="rsi-dialog-backdrop" onPointerDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <form ref={dialog} className="rsi-settings-dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}
      noValidate onSubmit={event => { event.preventDefault(); save() }}>
      <header><strong id={`${id}-title`}>Auto Trendlines</strong>
        <button type="button" aria-label="Close Auto Trendlines settings" onClick={onClose}>×</button></header>
      <div className="rsi-settings-tabs" role="tablist" aria-label="Auto Trendlines settings">
        {(['Input', 'Style'] as const).map(item => <button key={item} type="button" role="tab" id={`${id}-${item}`}
          aria-selected={tab === item} aria-controls={`${id}-panel`} tabIndex={tab === item ? 0 : -1} onClick={() => setTab(item)}
          onKeyDown={event => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
            event.preventDefault()
            const next = event.key === 'Home' ? 'Input' : event.key === 'End' ? 'Style' : item === 'Input' ? 'Style' : 'Input'
            setTab(next)
            document.getElementById(`${id}-${next}`)?.focus()
          }}>{item}</button>)}
      </div>
      <div className="rsi-settings-body" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`}>
        {tab === 'Input' ? <fieldset>
          <legend>Detection</legend>
          {trendlineInputKeys.map(key => {
            const { label, min, max } = trendlineInputFields[key]
            const value = draft.input[key]
            return <label key={key}>{label}
              <input type="number" min={min} max={max} step={1} required value={Number.isNaN(value) ? '' : value}
                onChange={event => {
                  setDraft({ ...draft, input: { ...draft.input, [key]: event.currentTarget.valueAsNumber } })
                  setError('')
                }} />
            </label>
          })}
          <p>Swing strength is the number of closed candles on each side of a swing. Line age is counted from its first anchor. Tolerances use the previous candle’s 14-period ATR.</p>
          {error && <p role="alert">{error}</p>}
        </fieldset> : <fieldset>
          <legend>Appearance</legend>
          <label>Support color<input type="color" value={draft.style.supportColor}
            onChange={event => updateStyle({ supportColor: event.target.value })} /></label>
          <label>Resistance color<input type="color" value={draft.style.resistanceColor}
            onChange={event => updateStyle({ resistanceColor: event.target.value })} /></label>
          <label>Line thickness<select value={draft.style.width} onChange={event => updateStyle({ width: Number(event.target.value) })}>
            {trendlineWidths.map(width => <option key={width} value={width}>{width} px</option>)}
          </select></label>
          <label>Line style<select value={draft.style.dashed ? 'dashed' : 'solid'} onChange={event => updateStyle({ dashed: event.target.value === 'dashed' })}>
            <option value="solid">Solid</option><option value="dashed">Dashed</option>
          </select></label>
        </fieldset>}
      </div>
      <footer><button type="button" onClick={() => {
        setDraft({ ...defaultAutoTrendlinePreferences, enabled: preferences.enabled })
        setError('')
      }}>Reset defaults</button><button type="button" onClick={onClose}>Cancel</button><button type="submit">OK</button></footer>
    </form>
  </div>
}
