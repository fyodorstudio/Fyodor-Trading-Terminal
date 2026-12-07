import {
  failureWindowOptions, maxAtrBufferPercent, maxAtrMovePercent, swingStrengthLimits,
  type MarketStructureSignalOptions,
} from './market-structure-preferences'

export function MarketStructureSignalControls({ settings, onChange, compact = false }: {
  settings: MarketStructureSignalOptions & { confirmationCloses: number }
  onChange: (changes: Partial<MarketStructureSignalOptions>) => void
  compact?: boolean
}) {
  const row = compact ? 'backtest-rule-row' : undefined
  function numberInput(key: 'decisiveClosePercent' | 'rejectionTouchPercent' | 'rejectionMovePercent' | 'secondarySwingStrength',
    label: string, min: number, max: number, disabled = false) {
    return <label>{label} <input type="number" required min={min} max={max} disabled={disabled}
      value={Number.isNaN(settings[key]) ? '' : settings[key]}
      onChange={event => onChange({ [key]: event.currentTarget.valueAsNumber })} /></label>
  }
  const keepOuter = <input type="checkbox" checked={settings.keepOuterLevels}
    onChange={event => onChange({ keepOuterLevels: event.currentTarget.checked })} />

  return <>
    {settings.confirmationCloses === 1 && <div className={row}>
      {numberInput('decisiveClosePercent', 'Decisive close (% ATR)', 1, maxAtrMovePercent)}
      {!compact && <p>A single close must clear the edge by the larger of this distance and the ATR buffer.</p>}
    </div>}
    <div className={row}>
      <label>{compact && keepOuter}Keep older outer levels{!compact && keepOuter}</label>
      {numberInput('secondarySwingStrength', 'Secondary strength (0 off)', 0, swingStrengthLimits.max)}
      {!compact && <p>Allow one outer zone per side. A secondary strength above the primary strength can supply that zone.</p>}
    </div>
    <div className={row}>
      <label>Rejection window <select value={settings.rejectionWindow}
        onChange={event => onChange({ rejectionWindow: Number(event.currentTarget.value) })}>
        {failureWindowOptions.map(count => <option key={count} value={count}>{count || 'Off'}</option>)}
      </select></label>
      {numberInput('rejectionTouchPercent', 'Touch (% ATR)', 0, maxAtrBufferPercent, settings.rejectionWindow === 0)}
      {numberInput('rejectionMovePercent', 'Reversal (% ATR)', 1, maxAtrMovePercent, settings.rejectionWindow === 0)}
      {!compact && <p>After an inside touch without a sweep, look for a later close away from the zone within this many candles.</p>}
    </div>
  </>
}
