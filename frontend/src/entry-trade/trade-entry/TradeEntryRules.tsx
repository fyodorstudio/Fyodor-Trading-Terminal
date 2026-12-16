import { useId } from 'react'
import { cashUnitFactor } from '../../market-data/candlestick-chart/paper-strategy'
import { ProtectionUnit } from './TradeEntryPanel'
import { parseRules, type EntryRulesDraft } from './trade-entry-rules'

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
    {!parseRules(draft) && <small role="status">Use distinct positive profit triggers and a stop below each trigger. Zero is breakeven.</small>}
  </div>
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
