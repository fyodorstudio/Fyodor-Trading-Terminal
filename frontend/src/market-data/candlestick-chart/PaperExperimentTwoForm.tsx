import { useState } from 'react'
import { chartTimeframes, type ChartTimeframe } from '../contracts/ChartTimeframe'
import { paperExperimentTwoError, paperExperimentTwoUsesUsd, type PaperExperimentTwo, type PaperMaRule } from './paper-experiment-two'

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
  const error = paperExperimentTwoError(draft)
  const missingCash = !cashAvailable && paperExperimentTwoUsesUsd(draft)
  const trailActive = trail.enabled && trail.trigger > 0
  const slUnit = stop.unit === 'usd' ? '$' : 'pips'
  const tpUnit = target.unit === 'usd' ? '$' : 'pips'
  const cashAndPips = <><option value="usd" disabled={!cashAvailable}>$</option><option value="pips">Pips</option></>

  function update(next: PaperExperimentTwo) {
    setDraft(next)
    if (!paperExperimentTwoError(next) && (cashAvailable || !paperExperimentTwoUsesUsd(next))) onChange(next)
  }
  const changeTrail = (next: Partial<PaperExperimentTwo['trail']>) => update({ ...draft, trail: { ...trail, ...next } })
  const changeMa = (next: Partial<PaperExperimentTwo['maExit']>) => update({ ...draft, maExit: { ...maExit, ...next } })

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
          <legend><label className="replay-strategy-check"><input type="checkbox" checked={trail.enabled}
            onChange={event => changeTrail({ enabled: event.currentTarget.checked })} />SL+</label></legend>
          <div className="paper-experiment-fields">
            <Amount label={`When profit reaches (${slUnit})`} value={trail.trigger} disabled={!trail.enabled}
              change={trigger => changeTrail({ trigger })} />
            <Amount label={`Move stop to (${slUnit})`} value={trail.lock} disabled={!trailActive} signed
              change={lock => changeTrail({ lock })} />
            <Amount label={`For each extra profit of (${slUnit})`} value={trail.interval} disabled={!trailActive}
              change={interval => changeTrail({ interval })} />
            <Amount label={`Tighten SL by (${slUnit})`} value={trail.move} disabled={!trailActive}
              change={move => changeTrail({ move })} />
          </div>
          {trail.enabled && <small className="replay-popover-note">Move stop to uses a loss (−), breakeven (0), or a profit (+). A zero trigger or repeat amount turns that step off.</small>}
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
