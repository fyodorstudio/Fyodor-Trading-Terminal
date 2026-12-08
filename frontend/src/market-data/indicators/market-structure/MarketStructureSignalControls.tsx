import {
  maxAtrBufferPercent, maxAtrMovePercent, rejectionModeLabels, rejectionWindowOptions, swingStrengthLimits,
  type MarketStructureSignalOptions,
} from './market-structure-preferences'

export function MarketStructureSignalControls({ settings, onChange, compact = false, section = 'all' }: {
  settings: MarketStructureSignalOptions & { confirmationCloses: number }
  onChange: (changes: Partial<MarketStructureSignalOptions>) => void
  compact?: boolean
  section?: 'all' | 'levels' | 'breakout' | 'rejection'
}) {
  const row = compact ? 'backtest-rule-fields' : undefined
  const shows = (item: 'levels' | 'breakout' | 'rejection') => section === 'all' || section === item
  function numberInput(key: 'decisiveClosePercent' | 'rejectionTouchPercent' | 'rejectionMovePercent' | 'secondarySwingStrength',
    label: string, min: number, max: number) {
    return <label>{label} <input type="number" required min={min} max={max}
      value={Number.isNaN(settings[key]) ? '' : settings[key]}
      onChange={event => onChange({ [key]: event.currentTarget.valueAsNumber })} /></label>
  }
  const keepOuter = <input type="checkbox" checked={settings.keepOuterLevels}
    onChange={event => onChange({ keepOuterLevels: event.currentTarget.checked })} />

  return <>
    {shows('breakout') && settings.confirmationCloses === 1 && <div className={row}>
      {numberInput('decisiveClosePercent', 'Decisive close (% ATR)', 1, maxAtrMovePercent)}
      {!compact && <p>A single close must clear the edge by the larger of this distance and the ATR buffer.</p>}
    </div>}
    {shows('levels') && <div className={row}>
      <label>Keep older outer levels{keepOuter}</label>
      {numberInput('secondarySwingStrength', 'Secondary strength (0 off)', 0, swingStrengthLimits.max)}
      {!compact && <p>Keep one farther resistance and one farther support eligible for signals. A secondary strength above the primary strength can supply those levels.</p>}
      <label>Reactivate retested zones <input type="checkbox" checked={settings.reactivateRetestedZones}
        onChange={event => onChange({ reactivateRetestedZones: event.currentTarget.checked })} /></label>
      {!compact && <p>Use the rejection rule to extend an older zone after a confirmed retest. Breaks can turn old resistance into support and old support into resistance.</p>}
    </div>}
    {shows('rejection') && <div className={row}>
      <label>Rejection rule <select value={settings.rejectionMode}
        onChange={event => onChange({ rejectionMode: event.currentTarget.value as MarketStructureSignalOptions['rejectionMode'] })}>
        {Object.entries(rejectionModeLabels).map(([mode, label]) => <option key={mode} value={mode}>{label}</option>)}
      </select></label>
      {settings.rejectionMode === 'atr' && <>
        <label>Rejection window <select value={settings.rejectionWindow}
          onChange={event => onChange({ rejectionWindow: Number(event.currentTarget.value) })}>
          {rejectionWindowOptions.map(count => <option key={count} value={count}>{count}</option>)}
        </select></label>
        {numberInput('rejectionTouchPercent', 'Touch (% ATR)', 0, maxAtrBufferPercent)}
        {numberInput('rejectionMovePercent', 'Reversal (% ATR)', 1, maxAtrMovePercent)}
      </>}
    </div>}
  </>
}
