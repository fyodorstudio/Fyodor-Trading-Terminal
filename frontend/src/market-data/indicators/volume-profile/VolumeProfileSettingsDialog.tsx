import { useEffect, useId, useRef, useState } from 'react'
import type { ProfileSensitivity } from './volume-profile'
import { defaultVolumeProfilePreferences, profileModeOptions, type VolumeProfilePreferences } from './volume-profile-preferences'
import { VolumeProfilePreloadControls } from './VolumeProfilePreloadControls'
import './volume-profile.css'
import '../rsi/rsi.css'

const directionColors = [['up', 'Upticks'], ['down', 'Downticks']] as const
const deltaColors = [['up', 'Positive delta'], ['down', 'Negative delta']] as const
const nodeColors = [['POC', 'Point of control'], ['HVN', 'High-volume nodes'], ['LVN', 'Low-volume nodes']] as const
const tabs = [['inputs', 'Inputs'], ['style', 'Style'], ['sensitivity', 'Sensitivity']] as const

export function VolumeProfileSettingsDialog({ preferences, symbol, connected, brokerOffset, preloadTimeout, onSave, onClose }: {
  preferences: VolumeProfilePreferences; onSave: (value: VolumeProfilePreferences) => void; onClose: () => void
  symbol: string; connected: boolean; brokerOffset: number; preloadTimeout?: number
}) {
  const [draft, setDraft] = useState(preferences)
  const [tab, setTab] = useState<typeof tabs[number][0]>('inputs')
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
    return () => { window.removeEventListener('keydown', keydown, true); focus?.focus() }
  }, [onClose])
  const patch = (values: Partial<VolumeProfilePreferences>) => setDraft(current => ({ ...current, ...values }))
  const changeSensitivity = (values: Partial<ProfileSensitivity>) => setDraft(current => ({
    ...current, sensitivity: { ...current.sensitivity, ...values },
  }))
  const histogramColors = draft.barStyle === 'delta' ? deltaColors : draft.barStyle === 'split'
    ? [...directionColors, ['bars', 'Neutral ticks'] as const] : [['bars', 'Profile bars'] as const]
  return <div className="rsi-dialog-backdrop" onPointerDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <form ref={dialog} className="rsi-settings-dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}
      onSubmit={event => { event.preventDefault(); onSave(draft); onClose() }}>
      <header><strong id={`${id}-title`}>Volume Profile</strong><button type="button" onClick={onClose} aria-label="Close Volume Profile settings">×</button></header>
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
        </fieldset><VolumeProfilePreloadControls symbol={symbol} connected={connected} brokerOffset={brokerOffset} timeout={preloadTimeout} />
        </> : tab === 'style' ? <><fieldset><legend>Histogram</legend>
          <label>Placement<select value={draft.side} onChange={event => patch({ side: event.target.value as VolumeProfilePreferences['side'] })}>
            <option value="left">Left</option><option value="right">Right</option>
          </select></label>
          <label>Bar style<select value={draft.barStyle} onChange={event => patch({ barStyle: event.target.value as VolumeProfilePreferences['barStyle'] })}>
            <option value="total">Total ticks</option><option value="split">Split ticks</option><option value="delta">Delta</option>
          </select></label>
          {draft.barStyle === 'split' && <>
            <label>Show total volume on node labels<input type="checkbox" checked={draft.showNodeTotal}
              onChange={event => patch({ showNodeTotal: event.target.checked })} /></label>
            <label>Show delta volume on node labels<input type="checkbox" checked={draft.showNodeDelta}
              onChange={event => patch({ showNodeDelta: event.target.checked })} /></label>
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
          {(['POC', 'HVN', 'LVN'] as const).map(node => <label key={node}>Show {node} line<input type="checkbox" checked={draft.lines[node]}
            onChange={event => patch({ lines: { ...draft.lines, [node]: event.target.checked } })} /></label>)}
        </fieldset></> : <fieldset><legend>Chart levels</legend>
          <label>POC smoothing<select value={draft.sensitivity.pocRows} aria-describedby={`${id}-poc-help`} onChange={event => {
            const rows = Number(event.target.value)
            changeSensitivity({ pocRows: rows === 3 || rows === 5 ? rows : 1 })
          }}>
            <option value="1">1 row</option><option value="3">3 rows</option><option value="5">5 rows</option>
          </select></label>
          <p id={`${id}-poc-help`}>1 row uses the busiest row. Larger windows favor peaks with more volume nearby.</p>
          {([
            ['hvnPercent', 'HVN minimum volume', 'Compared with the busiest row. Lower this to show smaller peaks.'],
            ['lvnPercent', 'LVN maximum volume', 'Compared with the quieter adjacent row. Raise this to show shallower dips.'],
          ] as const).map(([key, label, help]) => <div key={key}>
            <label>{label}<span className="vp-setting-range"><input type="range" min="0" max="100" step="1"
              value={draft.sensitivity[key]} aria-valuetext={`${draft.sensitivity[key]}%`} aria-describedby={`${id}-${key}-help`}
              onChange={event => changeSensitivity({ [key]: Number(event.target.value) })} />
              <output aria-hidden="true">{draft.sensitivity[key]}%</output></span></label>
            <p id={`${id}-${key}-help`}>{help}</p>
          </div>)}
        </fieldset>}
      </div>
      <footer><button type="button" onClick={() => setDraft(defaultVolumeProfilePreferences)}>Reset defaults</button>
        <button type="button" onClick={onClose}>Cancel</button><button type="submit">OK</button></footer>
    </form>
  </div>
}
