import { useId, useState } from 'react'
import type { ChartTimeframe } from '../contracts/ChartTimeframe'
import { PaperExperimentTwoForm } from './PaperExperimentTwoForm'
import type { PaperExperiment, PaperExperimentTwo } from './paper-experiment-two'
import { paperStrategyUsesAtr, paperStrategyUsesUsd, paperStrategyValid, type DistanceUnit, type PaperStrategy } from './paper-strategy'
import { ReplayPopover } from './ReplayPopover'

type Props = { settings: PaperStrategy; onChange: (settings: PaperStrategy) => void; entriesUnavailable: boolean; cashAvailable: boolean }
type Experiments = Props & { active: PaperExperiment; select: (experiment: PaperExperiment) => void;
  second: PaperExperimentTwo; changeSecond: (settings: PaperExperimentTwo) => void; chartTimeframe: ChartTimeframe }
const distanceUnit: Record<DistanceUnit, string> = { pips: 'pips', atr: '× ATR', usd: '$' }
const describeDistance = ({ amount, unit }: PaperStrategy['stop']) => unit === 'usd' ? `$${amount}` : `${amount} ${distanceUnit[unit]}`
const trailUnits: Record<PaperStrategy['trail']['unit'], string> = { r: 'R', pips: 'pips', usd: '$' }
type FirstStop = 'breakeven' | 'profit' | 'loss'

export function ReplayStrategy({ active, select, second, changeSecond, chartTimeframe, ...props }: Experiments) {
  const id = useId()
  return <ReplayPopover label="Strategy" width={760} doneOnly>{close => <>
    <div className="replay-popover-sections" role="tablist" aria-label="Strategy experiments">
      {([1, 2] as const).map(experiment => <button key={experiment} id={`${id}-${experiment}`} type="button" role="tab"
        aria-selected={experiment === active} aria-controls={id} tabIndex={experiment === active ? 0 : -1}
        onClick={() => select(experiment)} onKeyDown={event => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
          event.preventDefault()
          const other = experiment === 1 ? 2 : 1
          select(other)
          document.getElementById(`${id}-${other}`)?.focus()
        }}>Experiment #{experiment}</button>)}
    </div>
    <div id={id} role="tabpanel" aria-labelledby={`${id}-${active}`}>
      {active === 1 ? <StrategyForm {...props} close={close} /> : <PaperExperimentTwoForm settings={second} onChange={changeSecond}
        entriesUnavailable={props.entriesUnavailable} cashAvailable={props.cashAvailable} close={close} chartTimeframe={chartTimeframe} />}
    </div>
  </>}</ReplayPopover>
}

function NumberField({ label, value, onChange, disabled, whole = false }: {
  label: string; value: number; onChange: (value: number) => void; disabled?: boolean; whole?: boolean
}) {
  return <label>{label}<input type="number" min={whole ? 1 : Number.EPSILON} max={whole ? 1000 : undefined}
    step={whole ? 1 : 'any'} disabled={disabled} value={Number.isNaN(value) ? '' : value}
    onChange={event => onChange(event.currentTarget.valueAsNumber)} /></label>
}

function StrategyForm({ settings, onChange, entriesUnavailable, cashAvailable, close }: Props & { close: () => void }) {
  const [draft, setDraft] = useState(settings)
  const [firstStop, setFirstStop] = useState<FirstStop>(() => {
    const { breakeven, lock } = settings.trail
    if (breakeven || lock === 0) return 'breakeven'
    return lock < 0 ? 'loss' : 'profit'
  })
  const { stop, target, trail, atrPeriod } = draft
  const unit = trailUnits[trail.unit]
  const amount = (value: number) => trail.unit === 'usd' ? `$${value}` : `${value} ${unit}`
  const firstMove = trail.breakeven || trail.lock === 0 ? 'breakeven' : trail.lock > 0
    ? `lock in +${amount(trail.lock)}` : `stop at a loss of ${amount(Math.abs(trail.lock))}`
  const valid = paperStrategyValid(draft)
  const trailOff = !trail.enabled
  const firstStopAboveTrigger = !trailOff && firstStop === 'profit' && trail.lock > trail.trigger
  const repeating = trail.enabled && trail.kind === 'step' && trail.repeat
  const options = <><option value="usd" disabled={!cashAvailable}>$</option><option value="pips">Pip</option><option value="atr">ATR</option></>

  function update(next: PaperStrategy) {
    setDraft(next)
    if (paperStrategyValid(next) && (cashAvailable || !paperStrategyUsesUsd(next))) onChange(next)
  }
  const updateTrail = (next: Partial<PaperStrategy['trail']>) => update({ ...draft, trail: { ...trail, ...next } })

  function selectFirstStop(next: FirstStop) {
    setFirstStop(next)
    if (next === 'breakeven') updateTrail({ breakeven: true })
    else {
      const previousAmount = Math.abs(trail.lock)
      const lock = previousAmount || Math.min(1, trail.trigger)
      updateTrail({ breakeven: false, lock: next === 'loss' ? -lock : lock })
    }
  }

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
    <fieldset className="replay-strategy-group replay-trail-settings">
      <legend><label className="replay-strategy-check"><input type="checkbox" checked={trail.enabled}
        onChange={event => updateTrail({ enabled: event.currentTarget.checked })} />SL+ trailing stop</label></legend>
      {!trailOff && <>
        <div className="replay-strategy-columns">
          <label>Trail method<select value={trail.kind} onChange={event => updateTrail({ kind: event.currentTarget.value as typeof trail.kind })}>
            <option value="step">Step trail</option><option value="atr">Moving ATR trail</option>
          </select></label>
          <label>Measure in<select value={trail.unit}
            onChange={event => updateTrail({ unit: event.currentTarget.value as typeof trail.unit })}>
            <option value="r">R (initial risk)</option><option value="pips">Pips</option>
            <option value="usd" disabled={!cashAvailable}>Dollars (USD)</option>
          </select></label>
        </div>
        <fieldset className="replay-strategy-group">
          <legend>First move</legend>
          <div className="replay-trail-row">
            <NumberField label={`When profit reaches (${unit})`} value={trail.trigger} onChange={trigger => updateTrail({ trigger })} />
            <label>Move stop to<select value={firstStop} onChange={event => selectFirstStop(event.currentTarget.value as FirstStop)}>
              <option value="breakeven">Breakeven (entry price)</option>
              <option value="profit">Lock in profit</option>
              <option value="loss">Set stop at a loss</option>
            </select></label>
            {firstStop !== 'breakeven' && <NumberField label={`${firstStop === 'profit' ? 'Profit to lock in' : 'Loss at stop'} (${unit})`}
              value={Math.abs(trail.lock)} onChange={value => updateTrail({ lock: value > 0 ? (firstStop === 'loss' ? -value : value) : NaN })} />}
          </div>
        </fieldset>
        <fieldset className="replay-strategy-group">
          <legend>After the first move</legend>
          <div className="replay-trail-row">
            {trail.kind === 'step' ? <>
              <label className="replay-strategy-check"><input type="checkbox" checked={trail.repeat}
                onChange={event => updateTrail({ repeat: event.currentTarget.checked })} />Keep tightening in steps</label>
              <NumberField label={`For each extra profit of (${unit})`} value={trail.interval} disabled={!repeating}
                onChange={interval => updateTrail({ interval })} />
              <NumberField label={`Tighten SL by (${unit})`} value={trail.move} disabled={!repeating} onChange={move => updateTrail({ move })} />
            </> : <NumberField label="Distance behind best price (× ATR)" value={trail.atrMultiple}
              onChange={atrMultiple => updateTrail({ atrMultiple })} />}
          </div>
        </fieldset>
      </>}
    </fieldset>
    <fieldset className="replay-strategy-group">
      <legend>Result</legend>
      {valid && <p className="replay-popover-note">SL {describeDistance(stop)} · {target.enabled ? `TP ${describeDistance(target)}` : 'TP off'}
        {trailOff ? ' · SL+ off' : ` · At +${amount(trail.trigger)} → ${firstMove}`}
        {repeating && ` · Then tighten by ${amount(trail.move)} every additional ${amount(trail.interval)}`}
        {!trailOff && trail.kind === 'atr' && ` · Trail by ${trail.atrMultiple} × ATR`}</p>}
    </fieldset>
    <footer>
      <small role="status">{firstStopAboveTrigger ? 'Profit to lock in must be at or below the profit trigger.' :
        !valid ? 'Enter positive amounts for the enabled settings.' :
        !cashAvailable ? 'USD values are unavailable for this symbol.' :
        entriesUnavailable ? 'Some entries kept their previous levels because this strategy could not be priced at entry.' : ''}</small>
      <button type="button" onClick={close}>Done</button>
    </footer>
  </form>
}
