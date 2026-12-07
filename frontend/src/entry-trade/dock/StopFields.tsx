import type { StopField, StopsDraft, StopUnit } from './trade-stop-units'

export function StopFields({ id, draft, currency, cashAvailable, step, update, changeUnit, disabled, addOnChart, signedDistances }: {
  id: string; draft: StopsDraft; currency?: string; cashAvailable: boolean; step?: number | null
  update: (field: StopField, value: string) => void; changeUnit: (unit: StopUnit) => void
  disabled?: boolean; addOnChart?: (field: StopField) => void; signedDistances?: boolean
}) {
  return <>
    <label htmlFor={id + '-units'}>S/L & T/P units <select id={id + '-units'} value={draft.unit} disabled={disabled}
      onChange={event => changeUnit(event.target.value as StopUnit)}>
      <option value="price">Price</option><option value="pips">Pips</option>
      <option value="cash" disabled={!cashAvailable}>{currency === 'USD' ? 'Dollars (USD)' : (currency ?? 'Account currency')} · est.</option>
    </select></label>
    {([['sl', 'S/L'], ['tp', 'T/P']] as const).map(([field, label]) => <div className="mt5-stop-input" key={field}>
      <label htmlFor={id + '-' + field}>{label} <input id={id + '-' + field} type="number" min={signedDistances && draft.unit !== 'price' ? undefined : 0}
        step={draft.unit === 'price' ? (step || 'any') : 'any'} placeholder="—"
        value={draft[field]} disabled={disabled} onChange={event => update(field, event.target.value)} /></label>
      {addOnChart && !draft[field] && <button type="button" disabled={disabled} onClick={() => addOnChart(field)}
        aria-label={`Add ${label} on chart`} title={`Add ${label} on chart`}>+</button>}
    </div>)}
  </>
}
