import {
  confirmationCloseOptions, failureWindowOptions, maxAtrBufferPercent, maxZoneTolerancePercent, swingStrengthLimits,
  type MarketStructureSignalOptions,
} from '../market-data/indicators/market-structure/market-structure-preferences'
import { MarketStructureSignalControls } from '../market-data/indicators/market-structure/MarketStructureSignalControls'
import { backtestRuleLabels } from './backtest-run'
import type { BacktestSettings } from './market-structure-backtest'
import type { useBacktest } from './use-backtest'

type Rule = keyof typeof backtestRuleLabels
type NumericSetting = Exclude<keyof BacktestSettings, Rule | 'keepOuterLevels'>

export function BacktestStrategyRules({ id, settings, setSettings }: Pick<ReturnType<typeof useBacktest>, 'settings' | 'setSettings'> & { id: string }) {
  const changeSignalOptions = (changes: Partial<MarketStructureSignalOptions>) => setSettings(current => ({ ...current, ...changes }))

  function toggle(key: Rule, disabled = false) {
    return <label><input type="checkbox" checked={settings[key]} disabled={disabled}
      onChange={event => {
        const checked = event.currentTarget.checked
        setSettings(current => ({ ...current, [key]: checked,
          ...(key === 'useAtrStop' && !checked ? { useAtrStepTrail: false } : {}),
        }))
      }} />{backtestRuleLabels[key]}</label>
  }

  function numberInput(key: NumericSetting, label: string, { min, max, step, disabled }: {
    min: number; max?: number; step?: 'any'; disabled?: boolean
  }) {
    return <label>{label} <input type="number" required min={min} max={max} step={step} disabled={disabled}
      value={Number.isNaN(settings[key]) ? '' : settings[key]}
      onChange={event => {
        const value = event.currentTarget.valueAsNumber
        setSettings(current => ({ ...current, [key]: value }))
      }} /></label>
  }

  function selectInput(key: 'confirmationCloses' | 'failureWindow', label: string, options: number[]) {
    return <label>{label} <select value={settings[key]} onChange={event => {
      const value = Number(event.currentTarget.value)
      setSettings(current => ({ ...current, [key]: value }))
    }}>
      {options.map(count => <option key={count} value={count}>
        {key === 'confirmationCloses' && count === 1 ? '1 decisive close' : count || 'Off'}
      </option>)}
    </select></label>
  }

  return <div className="backtest-rules" id={id}>
    <div className="backtest-rule-groups">
      <fieldset>
        <legend>Entry rules</legend>
        <div className="backtest-rule-row">{toggle('enterBreakout')}
          <RuleHelp rule="enterBreakout">Buy above resistance or sell below support after the confirmed closes clear the outer edge.</RuleHelp>
        </div>
        <div className="backtest-rule-row">{toggle('enterSweep')}
          <RuleHelp rule="enterSweep">Go long after a wick crosses the bottom of support and closes back above that edge. Short entries mirror this at resistance.</RuleHelp>
        </div>
        <div className="backtest-rule-row">{toggle('enterRejection', settings.rejectionMode === 'off')}
          <RuleHelp rule="enterRejection">Enter after a touch reverses away from an active level. Choose a rejection rule under Market structure.</RuleHelp>
        </div>
      </fieldset>
      <fieldset>
        <legend>Exit rules</legend>
        <div className="backtest-exit-controls">
          <div>
            <div className="backtest-rule-row">{toggle('exitOppositeBreakout')}
              <RuleHelp rule="exitOppositeBreakout">Close the open trade without reversing it.</RuleHelp>
            </div>
            <div className="backtest-rule-row">{toggle('exitFailedBreakouts')}
              <RuleHelp rule="exitFailedBreakouts">Count failed attempts in the trade’s direction at the same swing level.</RuleHelp>
            </div>
            <div className="backtest-rule-row">{toggle('useAtrStop')}
              <RuleHelp rule="useAtrStop">The ATR risk at entry defines 1R for every run. Turn on the ATR stop to place a stop at that distance and check for hits intrabar.</RuleHelp>
            </div>
            <div className="backtest-rule-row">{toggle('useAtrStepTrail', !settings.useAtrStop)}
              <RuleHelp rule="useAtrStepTrail">Move the stop to breakeven after a completed candle reaches one step of profit. Each additional step locks in another step. R is the distance from entry to the original stop.</RuleHelp>
            </div>
          </div>
          <div className="backtest-rule-fields">
            {numberInput('failedBreakoutLimit', 'Failed-break count', { min: 1, disabled: !settings.exitFailedBreakouts })}
            {numberInput('stopAtrMultiplier', 'Risk (× ATR)', { min: 0, step: 'any' })}
            {numberInput('stopAtrPeriod', 'ATR period', { min: 1, max: 1000 })}
            {numberInput('atrStepR', 'Trail step (R)', { min: 0, step: 'any', disabled: !settings.useAtrStop || !settings.useAtrStepTrail })}
          </div>
        </div>
      </fieldset>
      <fieldset>
        <legend>Market structure</legend>
        <div className="backtest-structure-controls">
          <section className="backtest-rule-fields" aria-label="Swing levels">
            <h3>Swing levels</h3>
            {numberInput('swingStrength', 'Swing strength', swingStrengthLimits)}
            {numberInput('zoneTolerancePercent', 'Zone tolerance (% ATR)', { min: 0, max: maxZoneTolerancePercent })}
            <MarketStructureSignalControls compact section="levels" settings={settings} onChange={changeSignalOptions} />
          </section>
          <section className="backtest-rule-fields" aria-label="Signals">
            <h3>Signals</h3>
            {numberInput('atrBufferPercent', 'ATR buffer (%)', { min: 0, max: maxAtrBufferPercent })}
            {selectInput('confirmationCloses', 'Confirming closes', confirmationCloseOptions)}
            {selectInput('failureWindow', 'Failure window', failureWindowOptions)}
            <MarketStructureSignalControls compact section="breakout" settings={settings} onChange={changeSignalOptions} />
            <MarketStructureSignalControls compact section="rejection" settings={settings} onChange={changeSignalOptions} />
          </section>
        </div>
      </fieldset>
    </div>
    <p>Signal orders fill at the next candle’s open. One position at a time. No take-profit.</p>
  </div>
}

function RuleHelp({ rule, children }: { rule: Rule; children: string }) {
  return <details className="backtest-rule-help">
    <summary aria-label={`Help for ${backtestRuleLabels[rule]}`}>?</summary>
    <small>{children}</small>
  </details>
}
