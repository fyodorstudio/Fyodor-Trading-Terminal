import { useState } from 'react'
import { paperStrategyUsesAtr, paperStrategyUsesUsd, paperStrategyValid, type DistanceUnit, type PaperStrategy } from './paper-strategy'
import { ReplayPopover } from './ReplayPopover'

type Props = { settings: PaperStrategy; onChange: (settings: PaperStrategy) => void; entriesUnavailable: boolean; cashAvailable: boolean }
const distanceUnit: Record<DistanceUnit, string> = { pips: 'pips', atr: '× ATR', usd: '$' }
const describeDistance = ({ amount, unit }: PaperStrategy['stop']) => unit === 'usd' ? `$${amount}` : `${amount} ${distanceUnit[unit]}`

export function ReplayStrategy(props: Props) {
  return <ReplayPopover label="Strategy" width={760}>{close => <StrategyForm {...props} close={close} />}</ReplayPopover>
}

function NumberField({ label, value, onChange, disabled, whole = false, signed = false }: {
  label: string; value: number; onChange: (value: number) => void; disabled?: boolean; whole?: boolean; signed?: boolean
}) {
  return <label>{label}<input type="number" min={signed ? undefined : whole ? 1 : Number.EPSILON} max={whole ? 1000 : undefined}
    step={whole ? 1 : 'any'} disabled={disabled} value={Number.isNaN(value) ? '' : value}
    onChange={event => onChange(event.currentTarget.valueAsNumber)} /></label>
}

function StrategyForm({ settings, onChange, entriesUnavailable, cashAvailable, close }: Props & { close: () => void }) {
  const [draft, setDraft] = useState(settings)
  const { stop, target, trail, atrPeriod } = draft
  const unit = trail.unit === 'r' ? 'R' : 'pips'
  const firstMove = trail.breakeven || trail.lock === 0 ? 'breakeven' : trail.lock > 0
    ? `lock in +${trail.lock} ${unit}` : `SL at −${Math.abs(trail.lock)} ${unit} from entry`
  const valid = paperStrategyValid(draft)
  const trailOff = !trail.enabled
  const repeating = trail.enabled && trail.kind === 'step' && trail.repeat
  const options = <><option value="usd" disabled={!cashAvailable}>$</option><option value="pips">Pip</option><option value="atr">ATR</option></>

  function update(next: PaperStrategy) {
    setDraft(next)
    if (paperStrategyValid(next) && (cashAvailable || !paperStrategyUsesUsd(next))) onChange(next)
  }
  const updateTrail = (next: Partial<PaperStrategy['trail']>) => update({ ...draft, trail: { ...trail, ...next } })

  return <form className="replay-strategy" onSubmit={event => event.preventDefault()}>
    <div className="replay-strategy-columns">
      <fieldset className="replay-strategy-group">
        <legend><label className="replay-strategy-measure">SL Measurement <select value={stop.unit}
          onChange={event => update({ ...draft, stop: { ...stop, unit: event.currentTarget.value as typeof stop.unit } })}>
          {options}
        </select></label></legend>
        <NumberField label={`Stop distance (${distanceUnit[stop.unit]})`} value={stop.amount}
          onChange={amount => update({ ...draft, stop: { ...stop, amount } })} />
      </fieldset>
      <fieldset className="replay-strategy-group">
        <legend><label className="replay-strategy-measure">TP Measurement <select value={target.unit}
          onChange={event => update({ ...draft, target: { ...target, unit: event.currentTarget.value as typeof target.unit } })}>
          {options}
        </select></label></legend>
        <NumberField label={`Target distance (${distanceUnit[target.unit]})`} value={target.amount} disabled={!target.enabled}
          onChange={amount => update({ ...draft, target: { ...target, amount } })} />
        <label className="replay-strategy-check"><input type="checkbox" checked={target.enabled}
          onChange={event => update({ ...draft, target: { ...target, enabled: event.currentTarget.checked } })} />Enable TP</label>
      </fieldset>
    </div>
    {paperStrategyUsesAtr(draft) && <NumberField label="ATR period" value={atrPeriod} whole
      onChange={value => update({ ...draft, atrPeriod: value })} />}
    <fieldset className="replay-strategy-group">
      <legend><label className="replay-strategy-check"><input type="checkbox" checked={trail.enabled}
        onChange={event => updateTrail({ enabled: event.currentTarget.checked })} />SL+ Configuration</label></legend>
      <div className="replay-strategy-columns">
        <div className="replay-strategy-fields">
          <label>Mode<select value={trail.kind} disabled={trailOff} onChange={event => updateTrail({ kind: event.currentTarget.value as typeof trail.kind })}>
            <option value="step">Step trail</option><option value="atr">Moving ATR trail</option>
          </select></label>
          <label>Measure profit in<select value={trail.unit} disabled={trailOff}
            onChange={event => updateTrail({ unit: event.currentTarget.value as typeof trail.unit })}>
            <option value="r">R</option><option value="pips">Pips</option>
          </select></label>
          <NumberField label={`First move at profit (${unit})`} value={trail.trigger} disabled={trailOff} onChange={trigger => updateTrail({ trigger })} />
          <label className="replay-strategy-check"><input type="checkbox" checked={trail.breakeven} disabled={trailOff}
            onChange={event => updateTrail({ breakeven: event.currentTarget.checked })} />Move SL to breakeven first</label>
          <NumberField label={`Move SL to (${unit} from entry)`} value={trail.lock} signed disabled={trailOff || trail.breakeven}
            onChange={lock => updateTrail({ lock })} />
        </div>
        <div className="replay-strategy-fields">
          <NumberField label="Trail by ATR multiple" value={trail.atrMultiple} disabled={trailOff || trail.kind !== 'atr'}
            onChange={atrMultiple => updateTrail({ atrMultiple })} />
          <label className="replay-strategy-check"><input type="checkbox" checked={trail.repeat} disabled={trailOff || trail.kind !== 'step'}
            onChange={event => updateTrail({ repeat: event.currentTarget.checked })} />Repeat after the first move</label>
          <NumberField label={`Every additional profit (${unit})`} value={trail.interval} disabled={!repeating}
            onChange={interval => updateTrail({ interval })} />
          <NumberField label={`Tighten SL by (${unit})`} value={trail.move} disabled={!repeating} onChange={move => updateTrail({ move })} />
        </div>
      </div>
    </fieldset>
    <fieldset className="replay-strategy-group">
      <legend>Result</legend>
      {valid && <p className="replay-popover-note">SL {describeDistance(stop)} · {target.enabled ? `TP ${describeDistance(target)}` : 'TP off'}
        {trailOff ? ' · SL+ off' : ` · At +${trail.trigger} ${unit} → ${firstMove}`}
        {repeating && ` · Then tighten by ${trail.move} ${unit} every additional ${trail.interval} ${unit}`}
        {!trailOff && trail.kind === 'atr' && ` · Trail by ${trail.atrMultiple} × ATR`}</p>}
    </fieldset>
    <footer>
      <small role="status">{!valid ? 'Use positive distances. The first SL offset cannot exceed its profit trigger.' :
        !cashAvailable ? 'USD values are unavailable for this symbol.' :
        entriesUnavailable ? 'Some entries kept their previous levels because this strategy could not be priced at entry.' : ''}</small>
      <button type="button" onClick={close}>Done</button>
    </footer>
  </form>
}
