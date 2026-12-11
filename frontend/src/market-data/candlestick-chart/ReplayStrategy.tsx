import { useState } from 'react'
import { paperStrategyUsesAtr, paperStrategyValid, type PaperStrategy } from './paper-strategy'
import { ReplayPopover } from './ReplayPopover'

type Props = { settings: PaperStrategy; onChange: (settings: PaperStrategy) => void }

export function ReplayStrategy(props: Props) {
  return <ReplayPopover label="Strategy">{close => <StrategyForm {...props} close={close} />}</ReplayPopover>
}

function NumberField({ label, value, onChange, whole = false, signed = false }: {
  label: string; value: number; onChange: (value: number) => void; whole?: boolean; signed?: boolean
}) {
  return <label>{label}<input type="number" min={signed ? undefined : whole ? 1 : Number.EPSILON} max={whole ? 1000 : undefined}
    step={whole ? 1 : 'any'} required value={Number.isNaN(value) ? '' : value}
    onChange={event => onChange(event.currentTarget.valueAsNumber)} /></label>
}

function StrategyForm({ settings, onChange, close }: Props & { close: () => void }) {
  const [draft, setDraft] = useState(settings)
  const [section, setSection] = useState<'SL' | 'TP'>('SL')
  const { stop, target, trail, atrPeriod } = draft
  const unit = trail.unit === 'r' ? 'R' : 'pips'
  const firstMove = trail.breakeven || trail.lock === 0 ? 'breakeven' : trail.lock > 0
    ? `lock in +${trail.lock} ${unit}` : `SL at −${Math.abs(trail.lock)} ${unit} from entry`
  const valid = paperStrategyValid(draft)
  const updateTrail = (next: Partial<PaperStrategy['trail']>) =>
    setDraft(current => ({ ...current, trail: { ...current.trail, ...next } }))
  const amountLabel = (mode: 'pips' | 'atr') => mode === 'pips' ? 'Distance (pips)' : 'ATR multiple'

  return <form className="replay-strategy" onSubmit={event => {
    event.preventDefault()
    if (valid) { onChange(draft); close() }
  }}>
    <div className="replay-popover-sections" role="group" aria-label="Strategy section">
      <button type="button" aria-pressed={section === 'SL'} onClick={() => setSection('SL')}>SL</button>
      <button type="button" aria-pressed={section === 'TP'} onClick={() => setSection('TP')}>TP</button>
    </div>
    <div className="replay-strategy-fields">
      {section === 'SL' ? <>
        <label>Stop loss<select value={stop.unit} onChange={event => setDraft({ ...draft, stop: { ...stop, unit: event.currentTarget.value as typeof stop.unit } })}>
          <option value="pips">Pips</option><option value="atr">ATR multiple</option>
        </select></label>
        <NumberField label={amountLabel(stop.unit)} value={stop.amount} onChange={amount => setDraft({ ...draft, stop: { ...stop, amount } })} />
      </> : <>
        <label>Take profit<select value={target.unit} onChange={event => setDraft({ ...draft, target: { ...target, unit: event.currentTarget.value as typeof target.unit } })}>
          <option value="off">Off</option><option value="pips">Pips</option><option value="atr">ATR multiple</option>
        </select></label>
        {target.unit !== 'off' && <NumberField label={amountLabel(target.unit)} value={target.amount}
          onChange={amount => setDraft({ ...draft, target: { ...target, amount } })} />}
      </>}
      {paperStrategyUsesAtr(draft) && <NumberField label="ATR period" value={atrPeriod} whole onChange={value => setDraft({ ...draft, atrPeriod: value })} />}
      {section === 'SL' && <fieldset className="replay-strategy-trail">
        <legend>Trailing stop</legend>
        <label>Mode<select value={trail.kind} onChange={event => updateTrail({ kind: event.currentTarget.value as typeof trail.kind })}>
          <option value="off">Off</option><option value="step">Step trail</option><option value="atr">Moving ATR trail</option>
        </select></label>
        {trail.kind !== 'off' && <>
          <label>Measure profit in<select value={trail.unit} onChange={event => updateTrail({ unit: event.currentTarget.value as typeof trail.unit })}>
            <option value="r">R</option><option value="pips">Pips</option>
          </select></label>
          <NumberField label={`First move at profit (${unit})`} value={trail.trigger} onChange={trigger => updateTrail({ trigger })} />
          <label className="replay-strategy-check"><input type="checkbox" checked={trail.breakeven}
            onChange={event => updateTrail({ breakeven: event.currentTarget.checked })} />Move SL to breakeven first</label>
          {!trail.breakeven && <NumberField label={`Move SL to (${unit} from entry)`} value={trail.lock} signed onChange={lock => updateTrail({ lock })} />}
          {trail.kind === 'atr' ? <NumberField label="Trail by ATR multiple" value={trail.atrMultiple} onChange={atrMultiple => updateTrail({ atrMultiple })} /> : <>
            <label className="replay-strategy-check"><input type="checkbox" checked={trail.repeat}
              onChange={event => updateTrail({ repeat: event.currentTarget.checked })} />Repeat after the first move</label>
            {trail.repeat && <>
              <NumberField label={`Every additional profit (${unit})`} value={trail.interval} onChange={interval => updateTrail({ interval })} />
              <NumberField label={`Tighten SL by (${unit})`} value={trail.move} onChange={move => updateTrail({ move })} />
            </>}
          </>}
          {valid && <p className="replay-popover-note">At +{trail.trigger} {unit} → {firstMove}
            {trail.kind === 'step' && trail.repeat && ` · Then tighten by ${trail.move} ${unit} every additional ${trail.interval} ${unit}`}</p>}
        </>}
      </fieldset>}
    </div>
    <footer>
      {!valid && <small role="status">Use positive distances. The first SL offset cannot exceed its profit trigger.</small>}
      <button type="button" onClick={close}>Cancel</button><button type="submit" disabled={!valid}>Apply</button>
    </footer>
  </form>
}
