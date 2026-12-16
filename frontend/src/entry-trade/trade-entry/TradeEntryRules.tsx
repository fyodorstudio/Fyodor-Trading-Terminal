import { useId } from 'react'
import { cashUnitFactor } from '../../market-data/candlestick-chart/paper-strategy'
import { chartTimeframes, type ChartTimeframe } from '../../market-data/contracts/ChartTimeframe'
import { ProtectionUnit } from './TradeEntryPanel'
import { parseRules, validMaExit, type EntryRulesDraft, type MaExit } from './trade-entry-rules'

export function TradeEntryMilestones({ draft, change, cashAvailable, disabled }: {
  draft: EntryRulesDraft; change: (draft: EntryRulesDraft) => void; cashAvailable: boolean; disabled?: boolean
}) {
  const unitLabel = { usd: '$', cnt: 'CNT', pips: 'pips' }[draft.unit]
  return <div className="trade-entry-milestones">
    <label><input type="checkbox" checked={draft.enabled} disabled={disabled}
      onChange={event => change({ ...draft, enabled: event.target.checked })} /> SL+ Milestones</label>
    {draft.enabled && <>
      <ProtectionUnit label="Milestone units" unit={draft.unit} cashAvailable={cashAvailable} disabled={disabled} change={unit => {
        const bothCash = unit !== 'pips' && draft.unit !== 'pips'
        const factor = cashUnitFactor(draft.unit, unit)
        const convert = (text: string) => bothCash && text ? String(Number((Number(text) * factor).toPrecision(12))) : text
        change({ ...draft, unit, levels: draft.levels.map(level => ({ trigger: convert(level.trigger), lock: convert(level.lock) })) })
      }} />
      <table aria-label="SL+ Milestones">
        <thead><tr><th scope="col">When profit reaches ({unitLabel})</th><th scope="col">Move stop to ({unitLabel})</th><td /></tr></thead>
        <tbody>{draft.levels.map((level, index) => <tr key={index}>
          {(['trigger', 'lock'] as const).map(field => <td key={field}>
            <input type="number" step="any" disabled={disabled} value={level[field]}
              aria-label={`Milestone ${index + 1} ${field === 'trigger' ? 'profit trigger' : 'stop amount'}`}
              onChange={event => change({ ...draft, levels: draft.levels.map((row, rowIndex) =>
                rowIndex === index ? { ...row, [field]: event.target.value } : row) })} />
          </td>)}
          <td><button type="button" disabled={disabled} aria-label={`Remove milestone ${index + 1}`}
            onClick={() => change({ ...draft, levels: draft.levels.filter((_, rowIndex) => rowIndex !== index) })}>×</button></td>
        </tr>)}</tbody>
      </table>
      <button type="button" disabled={disabled} aria-label="Add milestone"
        onClick={() => change({ ...draft, levels: [...draft.levels, { trigger: '', lock: '0' }] })}>+</button>
    </>}
    {validMaExit(draft.maExit) && !parseRules(draft) &&
      <small role="status">Use distinct positive profit triggers and a stop below each trigger. Zero is breakeven.</small>}
  </div>
}

export function TradeEntryMaExit({ rule, timeframe, change, disabled }: {
  rule: MaExit; timeframe: ChartTimeframe; change: (rule: MaExit) => void; disabled?: boolean
}) {
  return <fieldset className="trade-entry-ma-exit" disabled={disabled}>
    <label><input type="checkbox" checked={rule.enabled} onChange={event => {
      const enabled = event.target.checked
      change(!enabled && !validMaExit(rule) ? { ...rule, enabled, first: { ...rule.first, length: 75 }, second: { ...rule.second, length: 200 } }
        : { ...rule, enabled })
    }} /> Exit on MA crossover</label>
    {rule.enabled && <>
      <label><input type="checkbox" checked={rule.fixed}
        onChange={event => change({ ...rule, fixed: event.target.checked, timeframe: rule.timeframe ?? timeframe })} /> Fixed timeframe</label>
      {rule.fixed && <label>MA timeframe <select value={rule.timeframe ?? timeframe}
        onChange={event => change({ ...rule, timeframe: event.target.value as ChartTimeframe })}>
        {chartTimeframes.map(frame => <option key={frame}>{frame}</option>)}
      </select></label>}
      {(['first', 'second'] as const).map(key => {
        const label = key === 'first' ? 'First average' : 'Second average'
        const average = rule[key]
        return <div className="trade-entry-ma-fields" key={key}>
          <label>{label}<select value={average.mode}
            onChange={event => change({ ...rule, [key]: { ...average, mode: event.target.value as typeof average.mode } })}>
            <option value="simple">SMA</option><option value="exponential">EMA</option>
          </select></label>
          <label>{label} period<input type="number" min="1" max="4998" step="1" value={Number.isNaN(average.length) ? '' : average.length}
            onChange={event => change({ ...rule, [key]: { ...average, length: event.currentTarget.valueAsNumber } })} /></label>
        </div>
      })}
      <small>Uses closed {rule.fixed ? rule.timeframe ?? timeframe : timeframe} candles. A cross below exits a long. A cross above exits a short.</small>
      {!validMaExit(rule) && <small role="status">Enter whole MA periods from 1 to 4,998.</small>}
    </>}
  </fieldset>
}

export function TradeEntryRollover({ checked, change, disabled }: { checked: boolean; change: (checked: boolean) => void; disabled?: boolean }) {
  const tooltip = useId()
  return <div className="trade-entry-rollover">
    <label><input type="checkbox" checked={checked} disabled={disabled}
      onChange={event => change(event.target.checked)} /> Force close one hour before New York rollover</label>
    <span className="trade-entry-rollover-help" tabIndex={0} aria-label="Rollover time in Jakarta" aria-describedby={tooltip}>?
      <span role="tooltip" id={tooltip}>3:00 AM Jakarta during New York daylight time, 4:00 AM during standard time.</span>
    </span>
  </div>
}
