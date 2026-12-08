import { useId, useState } from 'react'
import type { UTCTimestamp } from 'lightweight-charts'
import { useDisplayClock } from '../appearance/time-display/useDisplayClock'
import { formatChartCrosshairTime } from '../appearance/time-display/time-display-preference'
import type { ChartTimeframe } from '../market-data/contracts/ChartTimeframe'
import { rejectionModeLabels } from '../market-data/indicators/market-structure/market-structure-preferences'
import type { useBacktest } from './use-backtest'
import { backtestRuleLabels, backtestUsdFormatter, internalBreakActionLabels, summarizeBacktest, type BacktestRun } from './backtest-run'
import type { BacktestTrade } from './market-structure-backtest'
import { BacktestStrategyRules } from './BacktestStrategyRules'
import { BacktestTradeTable } from './BacktestTradeTable'
import { fastForwardSpeeds, tickSpeeds } from '../market-data/candlestick-chart/replay-speeds'
import './backtest.css'

const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 })

export function BacktestDock({ backtest, symbol, timeframe, precision, onPickStart, onJumpToEntry }: {
  backtest: ReturnType<typeof useBacktest>; symbol: string; timeframe: ChartTimeframe; precision: number; onPickStart: () => void
  onJumpToEntry: (run: BacktestRun, entry: BacktestTrade['entry']) => void
}) {
  const { preference, scope } = useDisplayClock()
  const [rulesOpen, setRulesOpen] = useState(false)
  const rulesId = useId()
  const { anchor, end, picking, settings, setTradeSettings, changeDetectionSettings, runs, selectedRun, mode, replay, replayUnavailable } = backtest
  const replayMode = mode === 'replay'
  const runDisabled = anchor === null || picking || backtest.metadataLoading || !backtest.validLots ||
    Boolean(backtest.settingsError || (replayMode && replayUnavailable))
  const fastForward = replay.speed.kind === 'fast-forward'
  const view = replay.view
  const run = replayMode ? view?.run : selectedRun
  const unsaved = backtest.unsaved?.run.id === run?.id ? backtest.unsaved : undefined
  const result = replayMode ? view?.result : selectedRun?.result
  const markPrice = replayMode ? view?.bars.at(-1)?.close : run?.lastPrice
  const label = (time: number) => formatChartCrosshairTime(time as UTCTimestamp, preference, scope)
  const summary = run && result && summarizeBacktest(run, result.trades)
  const resultLabel = (time: number) => formatChartCrosshairTime(time as UTCTimestamp, preference, run?.clock)
  const sameRange = run && anchor === run.start && end === run.end && symbol === run.symbol &&
    timeframe === run.timeframe && scope.brokerId === run.clock.brokerId
  const canJump = !picking && run?.clock.brokerId === scope.brokerId
  const savedDifferences = run ? [
    run.settings.swingStrength !== settings.swingStrength && `Swing ${run.settings.swingStrength}`,
    run.settings.zoneTolerancePercent !== settings.zoneTolerancePercent &&
      (run.settings.zoneTolerancePercent ? `Zone tolerance ${run.settings.zoneTolerancePercent}% ATR` : 'Single-price levels'),
    run.settings.atrBufferPercent !== settings.atrBufferPercent && `ATR buffer ${run.settings.atrBufferPercent}%`,
    run.settings.confirmationCloses !== settings.confirmationCloses && `${run.settings.confirmationCloses} confirming closes`,
    run.settings.confirmationCloses === 1 && run.settings.decisiveClosePercent !== settings.decisiveClosePercent &&
      `Decisive close ${run.settings.decisiveClosePercent}% ATR`,
    run.settings.keepOuterLevels !== settings.keepOuterLevels && `Older outer levels ${run.settings.keepOuterLevels ? 'on' : 'off'}`,
    run.settings.secondarySwingStrength !== settings.secondarySwingStrength && `Secondary strength ${run.settings.secondarySwingStrength || 'off'}`,
    run.settings.reactivateRetestedZones !== settings.reactivateRetestedZones &&
      `Reactivate retested zones ${run.settings.reactivateRetestedZones ? 'on' : 'off'}`,
    run.settings.rejectionMode !== settings.rejectionMode && `Rejection ${rejectionModeLabels[run.settings.rejectionMode]}`,
    run.settings.rejectionMode === 'atr' && run.settings.rejectionWindow !== settings.rejectionWindow && `Rejection window ${run.settings.rejectionWindow}`,
    run.settings.rejectionMode === 'atr' && run.settings.rejectionTouchPercent !== settings.rejectionTouchPercent &&
      `Rejection touch ${run.settings.rejectionTouchPercent}% ATR`,
    run.settings.rejectionMode === 'atr' && run.settings.rejectionMovePercent !== settings.rejectionMovePercent &&
      `Reversal ${run.settings.rejectionMovePercent}% ATR`,
    run.settings.failureWindow !== settings.failureWindow && `Failure window ${run.settings.failureWindow || 'off'}`,
    run.settings.internalBreakAction !== settings.internalBreakAction && `Internal break · ${internalBreakActionLabels[run.settings.internalBreakAction]}`,
    run.settings.allowMultiplePositions !== settings.allowMultiplePositions &&
      `Positions · ${run.settings.allowMultiplePositions ? 'Unlimited' : 'One at a time'}`,
    run.settings.useEfficiencyFilter && run.settings.efficiencyLookback !== settings.efficiencyLookback &&
      `ER lookback ${run.settings.efficiencyLookback} candles`,
    run.settings.useEfficiencyFilter && run.settings.efficiencyThreshold !== settings.efficiencyThreshold &&
      `ER above ${run.settings.efficiencyThreshold}`,
    run.settings.stopAtrMultiplier !== settings.stopAtrMultiplier && `Risk ×${run.settings.stopAtrMultiplier} ATR`,
    run.settings.stopAtrPeriod !== settings.stopAtrPeriod && `ATR period ${run.settings.stopAtrPeriod}`,
    run.settings.failedBreakoutLimit !== settings.failedBreakoutLimit && `Failed-break count ${run.settings.failedBreakoutLimit}`,
    run.settings.atrStepR !== settings.atrStepR && `ATR trigger step ${run.settings.atrStepR} R`,
    run.settings.useAtrStepTrail && run.settings.atrTrailMoveR !== settings.atrTrailMoveR &&
      (run.settings.atrTrailMoveR === null ? 'ATR trail starts at breakeven' : `ATR stop move ${run.settings.atrTrailMoveR} R`),
    run.settings.useTakeProfit && run.settings.takeProfitR !== settings.takeProfitR && `Take-profit target ${run.settings.takeProfitR} R`,
    run.lots !== backtest.lots && `Lots ${run.lots ?? '—'}`,
    ...(Object.keys(backtestRuleLabels) as (keyof typeof backtestRuleLabels)[]).map(key =>
      run.settings[key] !== settings[key] && `${backtestRuleLabels[key]} ${run.settings[key] ? 'on' : 'off'}`),
  ].filter(Boolean).join(' · ') : ''

  return <section className="backtest-dock" aria-label="MS Backtest">
    <form onSubmit={event => {
      event.preventDefault()
      backtest.run({ symbol, timeframe, precision, clock: scope })
    }}>
      <div className="backtest-controls backtest-toolbar">
        <div className="backtest-controls backtest-toolbar-fields">
          <strong>MS Backtest</strong>
          <div className="backtest-modes" role="group" aria-label="Backtest mode">
            <button type="button" aria-pressed={!replayMode} onClick={() => backtest.setMode('instant')}>Instant</button>
            <button type="button" aria-pressed={replayMode} onClick={() => backtest.setMode('replay')}>True Replay</button>
          </div>
          <button type="button" aria-label="Choose backtest start on chart" title="Choose backtest start on chart"
            aria-pressed={picking} disabled={!backtest.canPick}
            onClick={picking ? backtest.cancelPicking : onPickStart}>⌖</button>
          <label>Lots <input type="number" required min={backtest.lotQuote?.volume_min ?? Number.EPSILON}
            max={backtest.lotQuote?.volume_max} step={backtest.lotQuote?.volume_step ?? 'any'}
            aria-invalid={!backtest.validLots} value={Number.isNaN(backtest.lots) ? '' : backtest.lots}
            onChange={event => backtest.setLots(event.target.valueAsNumber)} /></label>
          {replayMode && <label>Candle speed <select value={fastForward ? `fast-${replay.speed.value}` : replay.speed.value} onChange={event => {
            const value = event.target.value
            const ticks = tickSpeeds.find(speed => String(speed) === value)
            if (ticks !== undefined) replay.setSpeed({ kind: 'ticks', value: ticks })
            const fast = fastForwardSpeeds.find(speed => `fast-${speed}` === value)
            if (fast !== undefined) replay.setSpeed({ kind: 'fast-forward', value: fast })
          }}>
            <optgroup label="Historical ticks">
              {tickSpeeds.map(speed => <option key={speed} value={speed}>{speed === 0.10 ? speed.toFixed(2) : speed} s / candle</option>)}
            </optgroup>
            <optgroup label="Fast-forward · completed candles">
              {fastForwardSpeeds.map(speed => <option key={speed} value={`fast-${speed}`}>{speed} candles / s</option>)}
            </optgroup>
          </select></label>}
          <label className="backtest-save-run" title="Keep completed runs in saved history">
            <input type="checkbox" checked={backtest.saveRuns} onChange={event => backtest.setSaveRuns(event.currentTarget.checked)} />Save run
          </label>
          <div className="backtest-run-actions">
            <button type="button" aria-expanded={rulesOpen} aria-controls={rulesId} onClick={() => setRulesOpen(open => !open)}>Strategy rules</button>
            {!replayMode && <button type="submit" disabled={runDisabled}>Run backtest</button>}
          </div>
          {!replayMode && run && <label>Run <select value={run.id} onChange={event => backtest.selectRun(event.target.value)}>
            {unsaved && <option value={run.id}>Unsaved run</option>}
            {runs.map((run, index) => <option key={run.id} value={run.id}>
              #{runs.length - index} · {run.symbol} · {run.timeframe}
            </option>)}
          </select></label>}
          <button type="button" className="backtest-trash" disabled={!runs.length} aria-label="Delete all saved backtest runs"
            title={runs.length ? 'Delete all saved backtest runs' : 'No saved backtest runs'}
            onClick={() => {
              if (window.confirm('Delete all saved backtest runs?')) backtest.clearRuns()
            }}>
            <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2.5 4h11M6 4V2h4v2M4 4l.7 10h6.6L12 4M6.5 7v4.5M9.5 7v4.5" />
            </svg>
          </button>
          {run && summary &&
            <div className="backtest-summary" role="group" aria-label="Backtest run summary">
              <span title={summary.totalR === undefined ? 'Initial ATR risk is missing for one or more closed trades' : 'Total realized R'}>
                {summary.totalR?.toFixed(2) ?? 'N/A'} R
              </span>
              <span className="backtest-profit" data-sign={summary.totalUsd === undefined ? undefined : Math.sign(summary.totalUsd)}
                title={summary.totalUsd === undefined ? 'USD tick values or lot size are missing for this run' : 'Total realized P/L in USD before costs'}>
                {summary.totalUsd === undefined ? 'N/A' : backtestUsdFormatter.format(summary.totalUsd)} USD
              </span>
              <span title="Wins divided by all closed trades">{summary.winRate === undefined ? '—' : percent.format(summary.winRate)}</span>
              <span>{summary.wins} Win · {summary.losses} Lose{summary.flat > 0 && ` · ${summary.flat} BE`}</span>
              <span>{summary.closed} closed · {summary.open} open</span>
              <span>{resultLabel(run.start)} → {resultLabel(run.end)}</span>
            </div>
          }
          {picking ? <output>Click a completed candle · Esc cancels</output> :
            !sameRange && <output>{anchor === null ? 'Choose a start candle' :
              `${run ? 'Next run · ' : ''}${label(anchor)} → ${end === undefined ? '—' : label(end)}`}</output>}
        </div>
        {replayMode && <div className="backtest-run-actions" role="group" aria-label="Replay controls">
          {view?.error && <button type="button" onClick={replay.retry} disabled={Boolean(replayUnavailable)}>Retry ticks</button>}
          <button type="submit" disabled={runDisabled}>{view ? 'Restart replay' : 'Start replay'}</button>
          {view && !view.finished && <button type="button" onClick={replay.togglePlaying} disabled={Boolean(view.error || replayUnavailable)}>
            {view.playing ? 'Pause' : 'Play'}
          </button>}
        </div>}
      </div>
      {rulesOpen && <BacktestStrategyRules id={rulesId} settings={settings}
        setTradeSettings={setTradeSettings} changeDetectionSettings={changeDetectionSettings} />}
    </form>
    {backtest.clearRunsFailed && <p role="status">Browser storage prevented deleting saved backtest runs.</p>}
    {backtest.settingsError && <p role="status">{backtest.settingsError}</p>}
    {backtest.metadataLoading && <p role="status">Loading MT5 lot limits…</p>}
    {!backtest.validLots && <p role="status">{backtest.lotQuote ?
      `Enter ${backtest.lotQuote.volume_min}–${backtest.lotQuote.volume_max} lots in steps of ${backtest.lotQuote.volume_step}.` :
      'Enter a positive lot size.'}</p>}
    {replayMode && <div className="backtest-controls backtest-playback">
      {view?.time !== undefined && <span>{label(view.time)}</span>}
      <span role="status">{replayUnavailable ?? (view?.error ? `Tick load failed. ${view.error}` :
        view?.finished ? 'Replay complete' : view?.loading ? 'Loading historical ticks…' :
        view?.closeOnly ? 'Tick history is incomplete. This candle appears at close.' :
        view ? view.playing ? fastForward ? 'Fast-forwarding completed candles' : 'Playing historical ticks' : 'Replay paused' : '')}</span>
      {!!view?.gaps && <span>{view.gaps} {view.gaps === 1 ? 'candle' : 'candles'} shown at close</span>}
      {unsaved && <span>Unsaved run</span>}
    </div>}
    {unsaved?.storageFailed && <p role="status">Browser storage is unavailable. This run is available for this session.</p>}
    {run && result && <div className="backtest-results">
      {savedDifferences && <div className="backtest-run-settings">Saved settings · {savedDifferences}</div>}
      {!!result.trades.length && !run.usd && <p role="status">P/L USD requires USD tick values saved with this run.</p>}
      {result.pendingEntry !== undefined && <p>Entry signal at {resultLabel(result.pendingEntry)} is awaiting the next open.</p>}
      {!result.trades.length ? <p>{view && !view.finished ? 'No trades filled yet.' : 'No trades filled in this range.'}</p> :
        <BacktestTradeTable run={run} result={result} markPrice={markPrice} formatTime={resultLabel}
          canJump={canJump} onJumpToEntry={onJumpToEntry} />}
    </div>}
  </section>
}
