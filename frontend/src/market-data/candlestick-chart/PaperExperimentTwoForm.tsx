import { useState } from 'react'
import { chartTimeframes, type ChartTimeframe } from '../contracts/ChartTimeframe'
import { hasPaperMilestones, paperExperimentTwoError, paperExperimentTwoUsesUsd, type PaperExperimentTwo, type PaperMaRule } from './paper-experiment-two'
import type { PaperTrailMilestone } from './paper-strategy'

function Amount({ label, value, change, signed = false, disabled }: {
  label: string; value: number; change: (value: number) => void; signed?: boolean; disabled?: boolean
}) {
  return <label>{label}<input type="number" min={signed ? undefined : 0} step="any" disabled={disabled}
    value={Number.isNaN(value) ? '' : value} onChange={event => change(event.currentTarget.valueAsNumber)} /></label>
}

function Average({ label, value, change }: {
  label: string; value: PaperMaRule['first']; change: (value: PaperMaRule['first']) => void
}) {
  return <div className="paper-experiment-fields">
    <label>{label}<select value={value.mode} onChange={event => change({ ...value, mode: event.currentTarget.value as typeof value.mode })}>
      <option value="simple">SMA</option><option value="exponential">EMA</option>
    </select></label>
    <label>{`${label} period`}<input type="number" min={1} step={1} value={Number.isNaN(value.length) ? '' : value.length}
      onChange={event => change({ ...value, length: event.currentTarget.valueAsNumber })} /></label>
  </div>
}

export function PaperExperimentTwoForm({ settings, onChange, entriesUnavailable, cashAvailable, close, chartTimeframe }: {
  settings: PaperExperimentTwo; onChange: (settings: PaperExperimentTwo) => void
  entriesUnavailable: boolean; cashAvailable: boolean; close: () => void; chartTimeframe: ChartTimeframe
}) {
  const [draft, setDraft] = useState(settings)
  const { stop, target, trail, maExit } = draft
  const { milestones, repeat } = trail
  const error = paperExperimentTwoError(draft)
  const missingCash = !cashAvailable && paperExperimentTwoUsesUsd(draft)
  const hasMilestones = hasPaperMilestones(milestones)
  const repeatEnabled = hasMilestones && repeat.enabled
  const slUnit = stop.unit === 'usd' ? '$' : 'pips'
  const tpUnit = target.unit === 'usd' ? '$' : 'pips'
  const cashAndPips = <><option value="usd" disabled={!cashAvailable}>$</option><option value="pips">Pips</option></>

  function update(next: PaperExperimentTwo) {
    setDraft(next)
    if (!paperExperimentTwoError(next) && (cashAvailable || !paperExperimentTwoUsesUsd(next))) onChange(next)
  }
  const changeTrail = (next: Partial<PaperExperimentTwo['trail']>) => update({ ...draft, trail: { ...trail, ...next } })
  const changeMilestones = (next: Partial<typeof milestones>) => changeTrail({ milestones: { ...milestones, ...next } })
  const changeRepeat = (next: Partial<typeof repeat>) => changeTrail({ repeat: { ...repeat, ...next } })
  const changeMa = (next: Partial<PaperExperimentTwo['maExit']>) => update({ ...draft, maExit: { ...maExit, ...next } })

  function changeMilestone(index: number, next: Partial<PaperTrailMilestone>) {
    changeMilestones({ levels: milestones.levels.map((level, row) => row === index ? { ...level, ...next } : level) })
  }

  return <form className="replay-strategy" onSubmit={event => event.preventDefault()}>
    <div className="replay-strategy-columns">
      <div className="paper-experiment-side">
        <fieldset className="replay-strategy-group">
          <legend>SL (Maximum Loss)</legend>
          <div className="paper-experiment-fields">
            <Amount label="Maximum loss" value={stop.amount} change={amount => update({ ...draft, stop: { ...stop, amount } })} />
            <label>SL and SL+ units<select value={stop.unit} onChange={event => update({ ...draft,
              stop: { ...stop, unit: event.currentTarget.value as typeof stop.unit },
            })}>{cashAndPips}</select></label>
          </div>
          <small className="replay-popover-note">0 disables the initial stop.</small>
        </fieldset>
        <fieldset className="replay-strategy-group">
          <legend>SL+</legend>
          <fieldset className="replay-strategy-group">
            <legend><label className="replay-strategy-check"><input type="checkbox" checked={milestones.enabled}
              onChange={event => changeMilestones({ enabled: event.currentTarget.checked })} />Milestones</label></legend>
            {milestones.levels.map(({ trigger, lock }, index) => <div className="paper-experiment-fields paper-milestone-row"
              key={index} role="group" aria-label={`Milestone ${index + 1}`}>
              <Amount label={`When profit reaches (${slUnit})`} value={trigger} disabled={!milestones.enabled}
                change={value => changeMilestone(index, { trigger: value })} />
              <Amount label={`Move stop to (${slUnit})`} value={lock} disabled={!milestones.enabled} signed
                change={value => changeMilestone(index, { lock: value })} />
              <button type="button" aria-label={`Remove milestone ${index + 1}`} disabled={!milestones.enabled}
                onClick={() => changeMilestones({ levels: milestones.levels.filter((_, row) => row !== index) })}>Remove</button>
            </div>)}
            <button type="button" className="paper-add-milestone" disabled={!milestones.enabled}
              onClick={() => changeMilestones({ levels: [...milestones.levels, { trigger: 0, lock: 0 }] })}>+ Add milestone</button>
            {milestones.enabled && <small className="replay-popover-note">Move stop to uses a loss (−), breakeven (0), or a profit (+). A zero trigger skips that milestone.</small>}
            <div className="paper-milestone-repeat">
              <label className="replay-strategy-check"><input type="checkbox" checked={repeat.enabled} disabled={!hasMilestones}
                onChange={event => changeRepeat({ enabled: event.currentTarget.checked })} />Repeat after the last milestone</label>
              <div className="paper-experiment-fields">
                <Amount label={`For each extra profit of (${slUnit})`} value={repeat.interval} disabled={!repeatEnabled}
                  change={interval => changeRepeat({ interval })} />
                <Amount label={`Tighten SL by (${slUnit})`} value={repeat.move} disabled={!repeatEnabled}
                  change={move => changeRepeat({ move })} />
              </div>
              {repeatEnabled && <small className="replay-popover-note">First repeat is one profit interval after the highest milestone. Zero in either field pauses the trail.</small>}
              {milestones.enabled && !hasMilestones && <small className="replay-popover-note">Set a milestone trigger above zero to use the repeating trail.</small>}
            </div>
          </fieldset>
        </fieldset>
      </div>
      <fieldset className="replay-strategy-group">
        <legend>TP (Maximum Profit)</legend>
        <div className="paper-experiment-fields">
          <Amount label={`Maximum profit (${tpUnit})`} value={target.amount} change={amount => update({ ...draft, target: { ...target, amount } })} />
          <label>TP units<select value={target.unit} onChange={event => update({ ...draft,
            target: { ...target, unit: event.currentTarget.value as typeof target.unit },
          })}>{cashAndPips}</select></label>
        </div>
        <small className="replay-popover-note">0 disables the price target.</small>
        <label className="replay-strategy-check"><input type="checkbox" checked={maExit.enabled}
          onChange={event => changeMa({ enabled: event.currentTarget.checked })} />Exit on MA crossover</label>
        {maExit.enabled && <>
          <label className="replay-strategy-check"><input type="checkbox" checked={maExit.fixed}
            onChange={event => changeMa({ fixed: event.currentTarget.checked, timeframe: maExit.timeframe ?? chartTimeframe })} />Fixed timeframe</label>
          {maExit.fixed && <label>MA timeframe<select value={maExit.timeframe ?? chartTimeframe}
            onChange={event => changeMa({ timeframe: event.currentTarget.value as ChartTimeframe })}>
            {chartTimeframes.map(frame => <option value={frame} key={frame}>{frame}</option>)}
          </select></label>}
          <Average label="First average" value={maExit.first} change={first => changeMa({ first })} />
          <Average label="Second average" value={maExit.second} change={second => changeMa({ second })} />
          <small className="replay-popover-note">Close a long when the first average crosses below the second. Close a short when it crosses above.</small>
          <small className="replay-popover-note">{maExit.fixed ? `Paper exit uses the ${maExit.timeframe ?? chartTimeframe} crossover candle’s closing price and time.`
            : `Uses the chart timeframe (${chartTimeframe}) for the crossover and exit.`}</small>
        </>}
      </fieldset>
    </div>
    <footer>
      <small role="status">{error || (missingCash ? 'USD values are unavailable for this symbol.' :
        entriesUnavailable ? 'Some entries kept their previous levels because this strategy could not be priced at entry.' :
          !cashAvailable ? 'USD values are unavailable for this symbol.' : '')}</small>
      <button type="button" onClick={close}>Done</button>
    </footer>
  </form>
}
