import { useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { isProfilePercent, type ProfilePercentRange } from './volume-profile'
import { defaultVolumeProfilePreferences, profileLabelSizeRange, profileModeOptions, readVolumeProfileSettingsOffset, saveVolumeProfileSettingsOffset,
  type VolumeProfilePreferences, type VolumeProfileSettingsOffset } from './volume-profile-preferences'
import { VolumeProfilePreloadControls } from './VolumeProfilePreloadControls'
import './volume-profile.css'
import '../rsi/rsi.css'

const directionColors = [['up', 'Upticks'], ['down', 'Downticks']] as const
const deltaColors = [['up', 'Positive delta'], ['down', 'Negative delta']] as const
const nodeColors = [['POC', 'Point of control'], ['HVN', 'High-volume nodes'], ['LVN', 'Low-volume nodes']] as const
const tabs = [['inputs', 'Inputs'], ['style', 'Style'], ['sensitivity', 'Sensitivity']] as const
const { sensitivity: defaultSensitivity, ...defaultDraft } = defaultVolumeProfilePreferences

export function VolumeProfileSettingsDialog({ preferences, symbol, connected, brokerOffset, preloadTimeout, onPreloadTimeoutChange, onSave, onSensitivityChange, onClose }: {
  preferences: VolumeProfilePreferences; onSave: (value: typeof defaultDraft) => void; onClose: () => void
  onSensitivityChange: (patch: Partial<VolumeProfilePreferences['sensitivity']>) => void
  symbol: string; connected: boolean; brokerOffset: number; preloadTimeout?: number
  onPreloadTimeoutChange: (timeout: number | undefined) => void
}) {
  const { sensitivity, ...settings } = preferences
  const [draft, setDraft] = useState(settings)
  const [tab, setTab] = useState<typeof tabs[number][0]>('inputs')
  const [sensitivityReset, setSensitivityReset] = useState(0)
  const [offset, setOffset] = useState(readVolumeProfileSettingsOffset)
  const drag = useRef<{ pointerId: number; origin: VolumeProfileSettingsOffset; offset?: VolumeProfileSettingsOffset } | null>(null)
  const dialog = useRef<HTMLFormElement>(null), id = useId()
  useEffect(() => {
    const focus = document.activeElement as HTMLElement | null
    dialog.current?.querySelector('button')?.focus()
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose() }
      if (event.key !== 'Tab') return
      const controls = [...(dialog.current?.querySelectorAll<HTMLElement>('button, input, select') ?? [])]
        .filter(control => control.tabIndex >= 0)
      const first = controls[0], last = controls.at(-1)
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus() }
    }
    window.addEventListener('keydown', keydown, true)
    return () => {
      window.removeEventListener('keydown', keydown, true)
      if (drag.current?.offset) saveVolumeProfileSettingsOffset(drag.current.offset)
      drag.current = null
      focus?.focus()
    }
  }, [onClose])

  function startDrag(event: PointerEvent<HTMLElement>) {
    const panel = dialog.current, backdrop = panel?.parentElement
    if (!panel || !backdrop || event.button !== 0 || drag.current || (event.target as Element).closest('button')) return
    const panelRect = panel.getBoundingClientRect(), backdropRect = backdrop.getBoundingClientRect()
    drag.current = { pointerId: event.pointerId, origin: {
      x: event.clientX - (panelRect.left + panelRect.width / 2 - backdropRect.left - backdropRect.width / 2),
      y: event.clientY - (panelRect.top + panelRect.height / 2 - backdropRect.top - backdropRect.height / 2),
    } }
    event.currentTarget.setPointerCapture(event.pointerId)
    event.preventDefault()
  }

  function moveDrag(event: PointerEvent<HTMLElement>) {
    const active = drag.current
    if (active?.pointerId !== event.pointerId) return
    active.offset = { x: event.clientX - active.origin.x, y: event.clientY - active.origin.y }
    setOffset(active.offset)
  }

  function finishDrag(event: PointerEvent<HTMLElement>) {
    const active = drag.current
    if (active?.pointerId !== event.pointerId) return
    drag.current = null
    if (active.offset) saveVolumeProfileSettingsOffset(active.offset)
  }

  const patch = (values: Partial<typeof draft>) => setDraft(current => ({ ...current, ...values }))
  const histogramColors = draft.barStyle === 'delta' ? deltaColors : draft.barStyle === 'split'
    ? [...directionColors, ['bars', 'Neutral ticks'] as const] : [['bars', 'Profile bars'] as const]
  return <div className="rsi-dialog-backdrop" onPointerDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <form ref={dialog} className="rsi-settings-dialog vp-settings-dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}
      style={offset ? { '--vp-dialog-x': `${offset.x}px`, '--vp-dialog-y': `${offset.y}px` } as CSSProperties : undefined}
      onSubmit={event => { event.preventDefault(); onSave(draft); onClose() }}>
      <header onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={finishDrag} onPointerCancel={finishDrag} onLostPointerCapture={finishDrag}>
        <strong id={`${id}-title`}>Volume Profile</strong><button type="button" onClick={onClose} aria-label="Close Volume Profile settings">×</button>
      </header>
      <div className="rsi-settings-tabs" role="tablist" aria-label="Volume Profile settings">
        {tabs.map(([item, label], index) => <button key={item} type="button" role="tab" id={`${id}-${item}`}
          aria-selected={tab === item} aria-controls={`${id}-panel`} tabIndex={tab === item ? 0 : -1}
          onClick={() => setTab(item)} onKeyDown={event => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
            event.preventDefault()
            const advance = event.key === 'ArrowLeft' ? -1 : 1
            const next = tabs[event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + advance + tabs.length) % tabs.length][0]
            setTab(next); document.getElementById(`${id}-${next}`)?.focus()
          }}>{label}</button>)}
      </div>
      <div className="rsi-settings-body" role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${tab}`}>
        {tab === 'inputs' ? <><fieldset><legend>Manual</legend>
          <label>Tool<select value={draft.mode} onChange={event => patch({ mode: event.target.value as VolumeProfilePreferences['mode'] })}>
            {profileModeOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          <label>Vertical Line calculation side<select value={draft.cutoffSide} onChange={event => patch({ cutoffSide: event.target.value === 'left' ? 'left' : 'right' })}>
            <option value="left">Left</option><option value="right">Right</option>
          </select></label>
          <label>Follow Camera Box Size (minutes)<input type="number" min="1" step="1" required
            value={draft.lookbackMinutes || ''} onChange={event => patch({ lookbackMinutes: Number(event.target.value) })} /></label>
          <label>Follow Camera position (%)<input type="number" min="0" max="100" step="any" required
            value={Math.round(draft.anchorRatio * 10000) / 100} onChange={event => patch({ anchorRatio: Number(event.target.value) / 100 })} /></label>
        </fieldset><fieldset><legend>Automatic · Follow Last Price</legend>
          <label>Box Size (minutes)<input type="number" min="1" step="1" required
            value={draft.autoLookbackMinutes || ''} onChange={event => patch({ autoLookbackMinutes: Number(event.target.value) })} /></label>
          <label>POC-change timing<select value={draft.pocTiming} onChange={event => patch({ pocTiming: event.target.value === 'live' ? 'live' : 'close' })}>
            <option value="close">Candle close</option><option value="live">Live POC moves</option>
          </select></label>
        </fieldset><VolumeProfilePreloadControls symbol={symbol} connected={connected} brokerOffset={brokerOffset} timeout={preloadTimeout}
          onTimeoutChange={onPreloadTimeoutChange} />
        </> : tab === 'style' ? <><fieldset><legend>Histogram</legend>
          <label>Placement<select value={draft.side} onChange={event => patch({ side: event.target.value as VolumeProfilePreferences['side'] })}>
            <option value="left">Left</option><option value="right">Right</option>
          </select></label>
          <label>Bar style<select value={draft.barStyle} onChange={event => patch({ barStyle: event.target.value as VolumeProfilePreferences['barStyle'] })}>
            <option value="total">Total ticks</option><option value="split">Split ticks</option><option value="delta">Delta</option>
          </select></label>
          <label>Label size <span className="vp-setting-range"><input type="range" {...profileLabelSizeRange} step="1"
            value={draft.labelSize} aria-valuetext={`${draft.labelSize} px`} onChange={event => patch({ labelSize: Number(event.target.value) })} />
            <output aria-hidden="true">{draft.labelSize} px</output></span></label>
          {draft.barStyle === 'split' && <>
            <label>Show Total Tick/Delta/Delta % on node labels only<input type="checkbox" checked={draft.splitVolumeLabels === 'nodes'}
              onChange={event => patch({ splitVolumeLabels: event.target.checked ? 'nodes' : 'off' })} /></label>
            <label>Show Total Tick/Delta/Delta % on all<input type="checkbox" checked={draft.splitVolumeLabels === 'all'}
              onChange={event => patch({ splitVolumeLabels: event.target.checked ? 'all' : 'off' })} /></label>
          </>}
          {[...histogramColors, ...nodeColors].map(([key, label]) => <label key={key}>{label}<input type="color" value={draft.colors[key]}
            onChange={event => patch({ colors: { ...draft.colors, [key]: event.target.value } })} /></label>)}
        </fieldset><fieldset><legend>Range box</legend>
          <label>Box color <input type="color" value={draft.rangeBox.color}
            onChange={event => patch({ rangeBox: { ...draft.rangeBox, color: event.target.value } })} /></label>
          <label>Fill opacity <span className="vp-setting-range"><input type="range" min="0" max="100" step="1"
            value={draft.rangeBox.opacity} aria-valuetext={`${draft.rangeBox.opacity}%`}
            onChange={event => patch({ rangeBox: { ...draft.rangeBox, opacity: Number(event.target.value) } })} />
            <output aria-hidden="true">{draft.rangeBox.opacity}%</output></span></label>
        </fieldset><fieldset><legend>Horizontal lines</legend>
          {(['POC', 'HVN', 'LVN', 'VAH', 'VAL'] as const).map(level => <label key={level}>Show {level} line<input type="checkbox" checked={draft.lines[level]}
            onChange={event => patch({ lines: { ...draft.lines, [level]: event.target.checked } })} /></label>)}
          {(['VAH', 'VAL'] as const).map(level => <label key={level}>{level} color<input type="color" value={draft.colors[level]}
            onChange={event => patch({ colors: { ...draft.colors, [level]: event.target.value } })} /></label>)}
        </fieldset></> : <fieldset><legend>Chart levels</legend>
          <p>Sensitivity changes are saved immediately.</p>
          <label>Value Area % <span className="vp-setting-range"><input type="range" min="1" max="100" step="1"
            aria-label="Value Area %" value={sensitivity.valueAreaPercent} aria-valuetext={`${sensitivity.valueAreaPercent}%`}
            onChange={event => onSensitivityChange({ valueAreaPercent: Number(event.target.value) })} />
            <output aria-hidden="true">{sensitivity.valueAreaPercent}%</output></span></label>
          <label>POC smoothing<select value={sensitivity.pocRows} aria-describedby={`${id}-poc-help`} onChange={event => {
            const rows = Number(event.target.value)
            onSensitivityChange({ pocRows: rows === 3 || rows === 5 ? rows : 1 })
          }}>
            <option value="1">1 row</option><option value="3">3 rows</option><option value="5">5 rows</option>
          </select></label>
          <p id={`${id}-poc-help`}>1 row uses the busiest row. Larger windows favor peaks with more volume nearby.</p>
          <p>Nodes show when their volume percentage falls within any enabled range.</p>
          <ProfileRangeFields key={`hvn-${sensitivityReset}`} node="HVN" help="Percentage of the busiest row."
            ranges={sensitivity.hvnRanges} onChange={hvnRanges => onSensitivityChange({ hvnRanges })} />
          <ProfileRangeFields key={`lvn-${sensitivityReset}`} node="LVN" help="Percentage of the quieter adjacent row."
            ranges={sensitivity.lvnRanges} onChange={lvnRanges => onSensitivityChange({ lvnRanges })} />
        </fieldset>}
      </div>
      <footer>{tab === 'sensitivity'
        ? <button type="button" onClick={() => {
          setSensitivityReset(reset => reset + 1)
          onSensitivityChange(defaultSensitivity)
        }}>Reset sensitivity</button>
        : <button type="button" onClick={() => setDraft(defaultDraft)}>Reset defaults</button>}
        <button type="button" onClick={onClose}>Cancel</button><button type="submit">OK</button></footer>
    </form>
  </div>
}

type RangeDraft = { minimum: string; maximum: string; applied?: ProfilePercentRange }

function ProfileRangeFields({ node, help, ranges, onChange }: {
  node: 'HVN' | 'LVN'; help: string; ranges: readonly ProfilePercentRange[]; onChange: (value: ProfilePercentRange[]) => void
}) {
  const helpId = useId()
  const [drafts, setDrafts] = useState<RangeDraft[]>(() => ranges.map(applied => ({
    minimum: String(applied[0]), maximum: String(applied[1]), applied,
  })))

  function updateDrafts(next: RangeDraft[]) {
    setDrafts(next)
    const applied = next.flatMap(draft => draft.applied ? [draft.applied] : [])
    if (applied.length !== ranges.length || applied.some(([minimum, maximum, disabled], index) =>
      minimum !== ranges[index][0] || maximum !== ranges[index][1] || disabled !== ranges[index][2])) onChange(applied)
  }

  function editRange(index: number, bound: 'minimum' | 'maximum', value: string) {
    const draft = { ...drafts[index], [bound]: value }
    const minimum = draft.minimum === '' ? NaN : Number(draft.minimum)
    const maximum = draft.maximum === '' ? NaN : Number(draft.maximum)
    if (isProfilePercent(minimum) && isProfilePercent(maximum) && minimum <= maximum) {
      draft.applied = draft.applied?.[2] ? [minimum, maximum, true] : [minimum, maximum]
    }
    updateDrafts(drafts.map((row, at) => at === index ? draft : row))
  }

  function toggleRange(index: number, range: ProfilePercentRange) {
    const [minimum, maximum, disabled] = range
    const applied: ProfilePercentRange = disabled ? [minimum, maximum] : [minimum, maximum, true]
    updateDrafts(drafts.map((row, at) => at === index ? { ...row, applied } : row))
  }

  return <fieldset aria-describedby={helpId}>
    <legend>{node} volume ranges</legend>
    <p id={helpId}>{help}</p>
    {drafts.map(({ minimum, maximum, applied }, index) => {
      const hidden = applied?.[2] === true
      const invalid = Boolean((minimum || maximum || applied) &&
        (!applied || minimum === '' || maximum === '' || Number(minimum) !== applied[0] || Number(maximum) !== applied[1]))
      return <div key={index}>
        <div className="vp-percent-range">
          <label>Minimum (%)<input type="number" min="0" max="100" step="any" inputMode="decimal"
            aria-label={`${node} range ${index + 1} minimum (%)`} aria-invalid={invalid}
            autoFocus={!minimum && !maximum && !applied} value={minimum} onChange={event => editRange(index, 'minimum', event.target.value)} /></label>
          <label>Maximum (%)<input type="number" min="0" max="100" step="any" inputMode="decimal"
            aria-label={`${node} range ${index + 1} maximum (%)`} aria-invalid={invalid}
            value={maximum} onChange={event => editRange(index, 'maximum', event.target.value)} /></label>
          <div className="vp-percent-range-actions">
            <button type="button" aria-label={`${node} range ${index + 1} visibility`} aria-pressed={!hidden && !!applied}
              title={hidden ? 'Show range' : 'Hide range'} disabled={!applied} onClick={() => applied && toggleRange(index, applied)}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" /><circle cx="12" cy="12" r="2.5" />
                {hidden && <path d="m3 3 18 18" />}
              </svg>
            </button>
            <button type="button" aria-label={`Remove ${node} range ${index + 1}`}
              onClick={() => updateDrafts(drafts.filter((_, at) => at !== index))}>×</button>
          </div>
        </div>
        {invalid && <small role="status">Enter both bounds from 0 to 100 with minimum at or below maximum.</small>}
      </div>
    })}
    <button type="button" aria-label={`Add ${node} range`}
      onClick={() => updateDrafts([...drafts, { minimum: '', maximum: '' }])}>+</button>
  </fieldset>
}
