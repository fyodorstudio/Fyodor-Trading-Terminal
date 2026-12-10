import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  reactionBandHistoryOptions, reactionBandInputFields, reactionBandInputKeys, reactionBandMarkerKinds, reactionBandMarkerLabels,
  reactionBandMarkerPlacements, reactionBandMarkerVisibility, reactionBandStyleFields,
  validReactionBandSettings, type ReactionBandPreferences,
} from './reaction-band-preferences'
import '../../chart-settings/anchored-settings-popover.css'
import './reaction-band.css'

export function ReactionBandControls({ preferences, onChange, settingsIcon }: {
  preferences: ReactionBandPreferences; onChange: (next: ReactionBandPreferences) => void; settingsIcon: ReactNode
}) {
  const [anchor, setAnchor] = useState<HTMLButtonElement>()
  const closeSettings = useCallback(() => setAnchor(undefined), [])
  const id = useId()
  return <div className="rsi-header-controls" role="group" aria-label="Reaction Band indicator">
    <button type="button" aria-pressed={preferences.enabled} title="Reaction Band"
      aria-label={preferences.enabled ? 'Hide Reaction Band' : 'Show Reaction Band'}
      onClick={() => onChange({ ...preferences, enabled: !preferences.enabled })}>RB</button>
    <button type="button" aria-label="Reaction Band settings" title="Reaction Band settings"
      aria-haspopup="dialog" aria-expanded={!!anchor} aria-controls={anchor ? id : undefined}
      onClick={event => setAnchor(anchor ? undefined : event.currentTarget)}>{settingsIcon}</button>
    {anchor && <SettingsPopover id={id} anchor={anchor} preferences={preferences}
      onSave={next => onChange({ ...next, enabled: preferences.enabled })} onClose={closeSettings} />}
  </div>
}

function SettingsPopover({ id, anchor, preferences, onSave, onClose }: {
  id: string; anchor: HTMLButtonElement; preferences: ReactionBandPreferences
  onSave: (next: ReactionBandPreferences) => void; onClose: () => void
}) {
  const [draft, setDraft] = useState(preferences)
  const [tab, setTab] = useState<'input' | 'style'>('input')
  const [submitted, setSubmitted] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const [position] = useState(() => {
    const box = anchor.getBoundingClientRect()
    return { left: Math.max(8, Math.min(box.left, window.innerWidth - 336)), top: box.bottom + 6 }
  })
  useEffect(() => {
    form.current?.querySelector<HTMLButtonElement>('[role="tab"]')?.focus()
    function outside(event: PointerEvent) {
      if (event.target instanceof Node && !anchor.contains(event.target) && !form.current?.contains(event.target)) onClose()
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
      anchor.focus()
    }
    document.addEventListener('pointerdown', outside)
    window.addEventListener('keydown', escape, true)
    window.addEventListener('resize', onClose)
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('resize', onClose)
    }
  }, [anchor, onClose])

  const patch = (changes: Partial<ReactionBandPreferences>) => setDraft(current => ({ ...current, ...changes }))
  const styleNumber = (key: keyof typeof reactionBandStyleFields) => {
    const { label, min, max } = reactionBandStyleFields[key]
    return <label>{label}
      <input type="number" min={min} max={max} step="1" required
        value={Number.isNaN(draft[key]) ? '' : draft[key]} onChange={event => patch({ [key]: event.currentTarget.valueAsNumber })} />
    </label>
  }
  const close = () => { onClose(); anchor.focus() }
  const valid = validReactionBandSettings(draft)
  return createPortal(<form ref={form} id={id} className="anchored-settings-popover reaction-band-popover" role="dialog" aria-labelledby={`${id}-title`}
    style={position} noValidate onSubmit={event => {
      event.preventDefault()
      if (!valid) { setSubmitted(true); return }
      onSave(draft)
      close()
    }}>
    <header><strong id={`${id}-title`}>Reaction Band</strong>
      <button type="button" aria-label="Close Reaction Band settings" onClick={close}>×</button></header>
    <div className="rsi-settings-tabs" role="tablist" aria-label="Reaction Band settings">
      {(['input', 'style'] as const).map(item => <button type="button" role="tab" key={item} id={`${id}-${item}`}
        aria-selected={tab === item} aria-controls={`${id}-panel`} tabIndex={tab === item ? 0 : -1}
        onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
          event.preventDefault()
          const next = event.key === 'Home' ? 'input' : event.key === 'End' ? 'style' : item === 'input' ? 'style' : 'input'
          setTab(next)
          document.getElementById(`${id}-${next}`)?.focus()
        }} onClick={() => setTab(item)}>{item === 'input' ? 'Input' : 'Style'}</button>)}
    </div>
    <div className="reaction-band-settings-body" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`}>
      {tab === 'input' ? <>
        <p>Separate reactions at nearby prices strengthen a band. RB uses shared broker history across chart timeframes.</p>
        {reactionBandInputKeys.map(key => {
          const { label, min, max } = reactionBandInputFields[key]
          return <label key={key}>{label}
            <input type="number" min={min} max={max} step="1" required value={Number.isNaN(draft[key]) ? '' : draft[key]}
              onChange={event => patch({ [key]: event.currentTarget.valueAsNumber })} />
          </label>
        })}
      </> : <>
        <label>Support Band color<input type="color" value={draft.supportColor} onChange={event => patch({ supportColor: event.currentTarget.value })} /></label>
        <label>Resistance Band color<input type="color" value={draft.resistanceColor} onChange={event => patch({ resistanceColor: event.currentTarget.value })} /></label>
        {styleNumber('fillOpacity')}
        {styleNumber('pastOpacity')}
        <label>Project bands during a test<input type="checkbox" checked={draft.extendBands}
          onChange={event => patch({ extendBands: event.currentTarget.checked })} /></label>
        {styleNumber('projectionMinutes')}
        <label>Range history<select value={draft.rangeHistory}
          onChange={event => patch({ rangeHistory: event.currentTarget.value as ReactionBandPreferences['rangeHistory'] })}>
          {Object.entries(reactionBandHistoryOptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>Markers<select value={draft.markerVisibility}
          onChange={event => patch({ markerVisibility: event.currentTarget.value as ReactionBandPreferences['markerVisibility'] })}>
          {Object.entries(reactionBandMarkerVisibility).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>Marker placement<select value={draft.markerPlacement}
          onChange={event => patch({ markerPlacement: event.currentTarget.value as ReactionBandPreferences['markerPlacement'] })}>
          {Object.entries(reactionBandMarkerPlacements).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        {styleNumber('markerSize')}
        <label>Show marker numbers<input type="checkbox" checked={draft.showMarkerNumbers}
          onChange={event => patch({ showMarkerNumbers: event.currentTarget.checked })} /></label>
        {styleNumber('numberSize')}
        {reactionBandMarkerKinds.map(kind => <label key={kind}>{reactionBandMarkerLabels[kind]} color
          <input type="color" value={draft.markerColors[kind]}
            onChange={event => patch({ markerColors: { ...draft.markerColors, [kind]: event.currentTarget.value } })} />
        </label>)}
      </>}
      {submitted && !valid && <p role="alert">Use whole numbers in the indicated ranges. Hold cannot exceed breakaway.</p>}
    </div>
    <footer><button type="button" onClick={close}>Cancel</button><button type="submit">Apply</button></footer>
  </form>, anchor.ownerDocument.body)
}
