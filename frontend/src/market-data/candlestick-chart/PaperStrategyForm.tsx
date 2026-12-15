import { useState } from 'react'
import { chartTimeframes, type ChartTimeframe } from '../contracts/ChartTimeframe'
import { hasPaperMilestones, paperStrategyError, paperStrategyUsesCash, type PaperStrategy, type PaperMaRule, type PaperTrailMilestone } from './paper-strategy'

function Amount({ label, value, change, signed = false, disabled, max }: {
  label: string; value: number; change: (value: number) => void; signed?: boolean; disabled?: boolean; max?: number
}) {
  return <label>{label}<input type="number" min={signed ? undefined : 0} max={max} step="any" disabled={disabled}
    value={Number.isNaN(value) ? '' : value} onChange={event => change(event.currentTarget.valueAsNumber)} /></label>
}

function Average({ label, value, change }: {
  label: string; value: PaperMaRule['first']; change: (value: PaperMaRule['first']) => void
}) {
  return <div className="paper-strategy-fields">
    <label>{label}<select value={value.mode} onChange={event => change({ ...value, mode: event.currentTarget.value as typeof value.mode })}>
      <option value="simple">SMA</option><option value="exponential">EMA</option>
    </select></label>
    <label>{`${label} period`}<input type="number" min={1} step={1} value={Number.isNaN(value.length) ? '' : value.length}
      onChange={event => change({ ...value, length: event.currentTarget.valueAsNumber })} /></label>
  </div>
}

export function PaperStrategyForm({ settings, onChange, onDraftChange, save, entriesUnavailable, cashAvailable, close, chartTimeframe, levelsInPosition, saveDisabled }: {
  settings: PaperStrategy; onChange?: (settings: PaperStrategy) => void
  save?: (settings: PaperStrategy) => Promise<string | undefined>
  entriesUnavailable: boolean; cashAvailable: boolean; close: () => void; chartTimeframe: ChartTimeframe
  levelsInPosition?: boolean
  saveDisabled?: boolean
  onDraftChange?: (settings: PaperStrategy) => void
}) {
  const [localDraft, setDraft] = useState(settings)
  const draft = onDraftChange ? settings : localDraft
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string>()
  const { stop, target, trail, maExit } = draft
  const { milestones, repeat } = trail
  const error = paperStrategyError(draft) || (save && maExit.enabled && Math.max(maExit.first.length, maExit.second.length) > 4998
    ? 'Live MA periods must be 4,998 or smaller.' : '')
  const missingCash = !cashAvailable && (levelsInPosition ? stop.unit !== 'pips' && hasPaperMilestones(milestones) : paperStrategyUsesCash(draft))
  const hasMilestones = hasPaperMilestones(milestones)
  const repeatEnabled = hasMilestones && repeat.enabled
  const sharedUnits = !!save && !levelsInPosition
  const unitLabels = { usd: '$', cnt: 'CNT', pips: 'pips' } as const
  const slUnit = unitLabels[stop.unit]
  const tpUnit = unitLabels[target.unit]
  const cashAndPips = <><option value="usd" disabled={!cashAvailable}>$</option>
    {!save && <option value="cnt" disabled={!cashAvailable}>CNT</option>}<option value="pips">Pips</option></>

  function update(next: PaperStrategy) {
    if (onDraftChange) onDraftChange(next)
    else setDraft(next)
    setSaveError(undefined)
    if (!paperStrategyError(next) && (cashAvailable || !paperStrategyUsesCash(next))) onChange?.(next)
  }
  async function apply() {
    if (!save || saving || error || missingCash || saveDisabled) return
    setSaving(true)
    try {
      const message = await save(draft)
      if (message) setSaveError(message)
      else close()
    } finally {
      setSaving(false)
    }
  }
  const changeTrail = (next: Partial<PaperStrategy['trail']>) => update({ ...draft, trail: { ...trail, ...next } })
  const changeMilestones = (next: Partial<typeof milestones>) => changeTrail({ milestones: { ...milestones, ...next } })
  const changeRepeat = (next: Partial<typeof repeat>) => changeTrail({ repeat: { ...repeat, ...next } })
  const changeMa = (next: Partial<PaperStrategy['maExit']>) => update({ ...draft, maExit: { ...maExit, ...next } })

  function cashUnitFactor(from: typeof stop.unit, to: typeof stop.unit) {
    if (from === 'usd' && to === 'cnt') return 100
    if (from === 'cnt' && to === 'usd') return 1 / 100
    return 1
  }

  function changeStopUnit(unit: typeof stop.unit) {
    const factor = cashUnitFactor(stop.unit, unit)
    update({ ...draft, stop: { unit, amount: stop.amount * factor },
      target: sharedUnits ? { unit, amount: target.amount * cashUnitFactor(target.unit, unit) } : target, trail: {
      milestones: { ...milestones, levels: milestones.levels.map(({ trigger, lock }) => ({ trigger: trigger * factor, lock: lock * factor })) },
      repeat: { ...repeat, interval: repeat.interval * factor, move: repeat.move * factor },
    } })
  }

  function changeMilestone(index: number, next: Partial<PaperTrailMilestone>) {
    changeMilestones({ levels: milestones.levels.map((level, row) => row === index ? { ...level, ...next } : level) })
  }

  return <form className="replay-strategy" onSubmit={event => event.preventDefault()}>
    <fieldset disabled={saving} className="replay-strategy-columns paper-strategy-form-fields">
      <div className="paper-strategy-side">
        {!levelsInPosition && <fieldset className="replay-strategy-group">
          <legend>SL (Maximum Loss)</legend>
          <div className="paper-strategy-fields">
            <Amount label="Maximum loss" signed max={0} value={stop.amount === 0 ? 0 : -stop.amount}
              change={amount => update({ ...draft, stop: { ...stop, amount: -amount } })} />
            <label>{sharedUnits ? 'SL, TP and SL+ units' : 'SL and SL+ units'}<select
              value={sharedUnits && stop.unit !== target.unit ? 'mixed' : stop.unit}
              onChange={event => changeStopUnit(event.currentTarget.value as typeof stop.unit)}>
              {sharedUnits && stop.unit !== target.unit && <option value="mixed" disabled>Mixed preset</option>}{cashAndPips}
            </select></label>
          </div>
          <small className="replay-popover-note">0 disables the initial stop.</small>
        </fieldset>}
        <fieldset className="replay-strategy-group">
          <legend>SL+</legend>
          {levelsInPosition && <label>SL+ units<select value={stop.unit}
            onChange={event => changeStopUnit(event.currentTarget.value as typeof stop.unit)}>{cashAndPips}</select></label>}
          <fieldset className="replay-strategy-group">
            <legend><label className="replay-strategy-check"><input type="checkbox" checked={milestones.enabled}
              onChange={event => changeMilestones({ enabled: event.currentTarget.checked })} />Milestones</label></legend>
            {milestones.levels.map(({ trigger, lock }, index) => <div className="paper-strategy-fields paper-milestone-row"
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
              <div className="paper-strategy-fields">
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
        <legend>{levelsInPosition ? 'Exit rules' : 'TP (Maximum Profit)'}</legend>
        {!levelsInPosition && <>
          <div className="paper-strategy-fields">
            <Amount label={`Maximum profit (${tpUnit})`} value={target.amount} change={amount => update({ ...draft, target: { ...target, amount } })} />
            {!sharedUnits && <label>TP units<select value={target.unit} onChange={event => {
              const unit = event.currentTarget.value as typeof target.unit
              update({ ...draft, target: { unit, amount: target.amount * cashUnitFactor(target.unit, unit) } })
            }}>{cashAndPips}</select></label>}
          </div>
          <small className="replay-popover-note">0 disables the price target.</small>
        </>}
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
          <small className="replay-popover-note">{save
            ? `Watches closed ${maExit.fixed ? maExit.timeframe ?? chartTimeframe : chartTimeframe} candles. MT5 records the live fill.`
            : maExit.fixed ? `Paper exit uses the ${maExit.timeframe ?? chartTimeframe} crossover candle’s closing price and time.`
              : `Uses the chart timeframe (${chartTimeframe}) for the crossover and exit.`}</small>
        </>}
        <fieldset className="replay-strategy-group">
          <legend>Special rules</legend>
          <label className="replay-strategy-check">
            <input type="checkbox" checked={draft.closeBeforeRollover === true}
              onChange={event => update({ ...draft, closeBeforeRollover: event.currentTarget.checked })} />
            Force close one hour before New York rollover
          </label>
          <small className="replay-popover-note">3:00 AM Jakarta during New York daylight time, 4:00 AM during standard time.</small>
        </fieldset>
      </fieldset>
    </fieldset>
    <footer>
      <small role="status">{saveError || error || (missingCash ? 'USD values are unavailable for this symbol.' :
        entriesUnavailable ? 'Some entries kept their previous levels because this strategy could not be priced at entry.' :
          !cashAvailable ? 'USD values are unavailable for this symbol.' : '')}</small>
      {save ? <>
        <button type="button" onClick={close} disabled={saving}>Cancel</button>
        <button type="button" onClick={() => void apply()} disabled={saving || !!error || missingCash || saveDisabled}>{saving ? 'Saving…' : 'Save strategy'}</button>
      </> : <button type="button" onClick={close}>Done</button>}
    </footer>
  </form>
}
