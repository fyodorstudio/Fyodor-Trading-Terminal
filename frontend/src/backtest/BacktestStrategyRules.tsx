import {
  confirmationCloseOptions, failureWindowOptions, maxAtrBufferPercent, maxZoneTolerancePercent, swingStrengthLimits,
} from '../market-data/indicators/market-structure/market-structure-preferences'
import { MarketStructureSignalControls } from '../market-data/indicators/market-structure/MarketStructureSignalControls'
import { backtestRuleLabels, internalBreakActionLabels } from './backtest-run'
import type { InternalBreakAction } from './market-structure-backtest'
import type { useBacktest } from './use-backtest'

type Rule = keyof typeof backtestRuleLabels

export function BacktestStrategyRules({ id, settings, setTradeSettings, changeDetectionSettings }:
  Pick<ReturnType<typeof useBacktest>, 'settings' | 'setTradeSettings' | 'changeDetectionSettings'> & { id: string }) {
  const efficiencyDisabled = !settings.enterBreakout || !settings.useEfficiencyFilter

  function toggle(key: Rule, disabled = false) {
    return <label><input type="checkbox" checked={settings[key]} disabled={disabled}
      onChange={event => {
        const checked = event.currentTarget.checked
        setTradeSettings(current => ({ ...current, [key]: checked,
          ...(key === 'useAtrStop' && !checked ? { useAtrStepTrail: false } : {}),
        }))
      }} />{backtestRuleLabels[key]}</label>
  }

  function numberInput(value: number | null, label: string, { min, max, step, disabled, required = true, placeholder }: {
    min: number; max?: number; step?: 'any'; disabled?: boolean; required?: boolean; placeholder?: string
  }, onChange: (value: number) => void) {
    return <label>{label} <input type="number" required={required} min={min} max={max} step={step} disabled={disabled}
      placeholder={placeholder} value={value === null || Number.isNaN(value) ? '' : value}
      onChange={event => onChange(event.currentTarget.valueAsNumber)} /></label>
  }

  function selectInput(key: 'confirmationCloses' | 'failureWindow', label: string, options: number[]) {
    return <label>{label} <select value={settings[key]} onChange={event => {
      changeDetectionSettings({ [key]: Number(event.currentTarget.value) })
    }}>
      {options.map(count => <option key={count} value={count}>
        {key === 'confirmationCloses' && count === 1 ? '1 decisive close' : count || 'Off'}
      </option>)}
    </select></label>
  }

  return <div className="backtest-rules" id={id}>
    <label className="backtest-position-mode">Positions
      <select value={settings.allowMultiplePositions ? 'unlimited' : 'single'}
        onChange={event => {
          const allowMultiplePositions = event.currentTarget.value === 'unlimited'
          setTradeSettings(current => ({ ...current, allowMultiplePositions }))
        }}>
        <option value="single">One at a time</option>
        <option value="unlimited">Unlimited</option>
      </select>
    </label>
    <div className="backtest-rule-groups">
      <fieldset>
        <legend>Signal rules</legend>
        <div className="backtest-signal-groups">
          <div className="backtest-rule-stack">
            <section className="backtest-rule-card" aria-label="Breakout">
              <h3>Breakout</h3>
              <div className="backtest-rule-row">{toggle('enterBreakout')}
                <RuleHelp rule="enterBreakout">Buy above resistance or sell below support after the confirmed closes clear the outer edge.</RuleHelp>
              </div>
              <div className="backtest-rule-fields">
                {numberInput(settings.atrBufferPercent, 'ATR buffer (%)', { min: 0, max: maxAtrBufferPercent },
                  atrBufferPercent => changeDetectionSettings({ atrBufferPercent }))}
                {selectInput('confirmationCloses', 'Confirming closes', confirmationCloseOptions)}
                <MarketStructureSignalControls compact section="breakout" settings={settings} onChange={changeDetectionSettings} />
                {selectInput('failureWindow', 'Failure window', failureWindowOptions)}
                <label title="Wait for a close above the older resistance or below the older support, then enter at the next open. A close back through the original level cancels the setup.">
                  Internal break <select value={settings.internalBreakAction} disabled={!settings.enterBreakout} onChange={event => {
                    const internalBreakAction = event.currentTarget.value as InternalBreakAction
                    setTradeSettings(current => ({ ...current, internalBreakAction }))
                  }}>
                    {Object.entries(internalBreakActionLabels).map(([action, label]) => <option key={action} value={action}>{label}</option>)}
                  </select>
                </label>
              </div>
              <div className="backtest-rule-row">{toggle('useEfficiencyFilter', !settings.enterBreakout)}
                <RuleHelp rule="useEfficiencyFilter">Compare the net close change with the total back-and-forth move before the first qualifying breakout candle. A ratio at or below the cutoff skips the breakout entry. The filter uses candles from the backtest timeframe.</RuleHelp>
              </div>
              <div className="backtest-rule-fields">
                {numberInput(settings.efficiencyLookback, 'Lookback (candles)', { min: 1, disabled: efficiencyDisabled },
                  efficiencyLookback => setTradeSettings(current => ({ ...current, efficiencyLookback })))}
                {numberInput(settings.efficiencyThreshold, 'ER must exceed', { min: 0, max: 1, step: 'any', disabled: efficiencyDisabled },
                  efficiencyThreshold => setTradeSettings(current => ({ ...current, efficiencyThreshold })))}
              </div>
            </section>
            <section className="backtest-rule-card" aria-label="Reclaim">
              <h3>Reclaim</h3>
              <p>Marks a close back to the edge or inside after price closed past the edge but fell short of the breakout threshold.</p>
            </section>
          </div>
          <div className="backtest-rule-stack">
            <section className="backtest-rule-card" aria-label="Rejection">
              <h3>Rejection</h3>
              <div className="backtest-rule-row">{toggle('enterRejection', settings.rejectionMode === 'off')}
                <RuleHelp rule="enterRejection">Enter after a touch reverses away from an active level. Choose a rejection rule below to enable detection.</RuleHelp>
              </div>
              <MarketStructureSignalControls compact section="rejection" settings={settings} onChange={changeDetectionSettings} />
            </section>
            <section className="backtest-rule-card" aria-label="Sweep">
              <h3>Sweep</h3>
              <div className="backtest-rule-row">{toggle('enterSweep')}
                <RuleHelp rule="enterSweep">Go long after a wick crosses the bottom of support and closes back above that edge. Short entries mirror this at resistance.</RuleHelp>
              </div>
              <div className="backtest-rule-row">{toggle('sweepSafeguard', !settings.enterSweep)}
                <RuleHelp rule="sweepSafeguard">After a sweep entry, exit at the next candle’s open when MS confirms an internal break in either direction.</RuleHelp>
              </div>
            </section>
          </div>
        </div>
      </fieldset>
      <fieldset>
        <legend>Exit rules</legend>
        <div className="backtest-rule-stack">
          <div className="backtest-rule-card" role="group" aria-label={backtestRuleLabels.exitOppositeBreakout}>
            <div className="backtest-rule-row">{toggle('exitOppositeBreakout')}
              <RuleHelp rule="exitOppositeBreakout">Close trades when a breakout confirms in the opposite direction.</RuleHelp>
            </div>
          </div>
          <div className="backtest-rule-card" role="group" aria-label={backtestRuleLabels.exitFailedBreakouts}>
            <div className="backtest-rule-row">{toggle('exitFailedBreakouts')}
              <RuleHelp rule="exitFailedBreakouts">Count failed attempts in the trade’s direction at the same swing level.</RuleHelp>
            </div>
            <div className="backtest-rule-fields backtest-exit-fields">
              {numberInput(settings.failedBreakoutLimit, 'Failed-break count', { min: 1, disabled: !settings.exitFailedBreakouts },
                failedBreakoutLimit => setTradeSettings(current => ({ ...current, failedBreakoutLimit })))}
            </div>
          </div>
          <div className="backtest-rule-card" role="group" aria-label={backtestRuleLabels.useAtrStop}>
            <div className="backtest-rule-row">{toggle('useAtrStop')}
              <RuleHelp rule="useAtrStop">The ATR risk at entry defines 1R for every run. Turn on the ATR stop to place a stop at that distance and check for hits intrabar.</RuleHelp>
            </div>
            <div className="backtest-rule-fields backtest-exit-fields">
              {numberInput(settings.stopAtrMultiplier, 'Risk (× ATR)', { min: 0, step: 'any' },
                stopAtrMultiplier => setTradeSettings(current => ({ ...current, stopAtrMultiplier })))}
              {numberInput(settings.stopAtrPeriod, 'ATR period', { min: 1, max: 1000 },
                stopAtrPeriod => setTradeSettings(current => ({ ...current, stopAtrPeriod })))}
            </div>
          </div>
          <div className="backtest-rule-card" role="group" aria-label={backtestRuleLabels.useAtrStepTrail}>
            <div className="backtest-rule-row">{toggle('useAtrStepTrail', !settings.useAtrStop)}
              <RuleHelp rule="useAtrStepTrail">Each completed profit step moves the stop by the amount you set. Leave Stop move blank to move to breakeven on the first step and trail by the trigger step after that.</RuleHelp>
            </div>
            <div className="backtest-rule-fields backtest-exit-fields">
              {numberInput(settings.atrStepR, 'Trigger step (R)', { min: 0, step: 'any', disabled: !settings.useAtrStop || !settings.useAtrStepTrail },
                atrStepR => setTradeSettings(current => ({ ...current, atrStepR })))}
              {numberInput(settings.atrTrailMoveR, 'Stop move (R)', {
                min: 0, step: 'any', required: false, placeholder: 'BE first', disabled: !settings.useAtrStop || !settings.useAtrStepTrail,
              }, value => setTradeSettings(current => ({ ...current, atrTrailMoveR: Number.isNaN(value) ? null : value })))}
            </div>
          </div>
          <div className="backtest-rule-card" role="group" aria-label={backtestRuleLabels.useTakeProfit}>
            <div className="backtest-rule-row">{toggle('useTakeProfit')}
              <RuleHelp rule="useTakeProfit">Take profit when price reaches the target based on the initial ATR risk. If a candle touches both the target and stop and the order is unknown, the stop wins.</RuleHelp>
            </div>
            <div className="backtest-rule-fields backtest-exit-fields">
              {numberInput(settings.takeProfitR, 'Target (R)', { min: 0, step: 'any', disabled: !settings.useTakeProfit },
                takeProfitR => setTradeSettings(current => ({ ...current, takeProfitR })))}
            </div>
          </div>
        </div>
      </fieldset>
      <fieldset>
        <legend>Swing levels</legend>
        <div className="backtest-rule-card backtest-rule-fields">
          {numberInput(settings.swingStrength, 'Swing strength', swingStrengthLimits, swingStrength => changeDetectionSettings({ swingStrength }))}
          {numberInput(settings.zoneTolerancePercent, 'Zone tolerance (% ATR)', { min: 0, max: maxZoneTolerancePercent },
            zoneTolerancePercent => changeDetectionSettings({ zoneTolerancePercent }))}
          <MarketStructureSignalControls compact section="levels" settings={settings} onChange={changeDetectionSettings} />
        </div>
      </fieldset>
    </div>
    <p>Signal orders fill at the next candle’s open.</p>
  </div>
}

function RuleHelp({ rule, children }: { rule: Rule; children: string }) {
  return <details className="backtest-rule-help">
    <summary aria-label={`Help for ${backtestRuleLabels[rule]}`}>?</summary>
    <small>{children}</small>
  </details>
}
