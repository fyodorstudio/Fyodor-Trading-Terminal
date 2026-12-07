import type { UTCTimestamp } from 'lightweight-charts'
import { useDisplayClock } from '../appearance/time-display/useDisplayClock'
import { formatChartCrosshairTime } from '../appearance/time-display/time-display-preference'
import type { ChartTimeframe } from '../market-data/contracts/ChartTimeframe'
import { confirmationCloseOptions, failureWindowOptions, maxAtrBufferPercent, swingStrengthLimits } from '../market-data/indicators/market-structure/market-structure-preferences'
import type { useBacktest } from './use-backtest'
import { backtestProfitUsd } from './backtest-run'
import { fastForwardSpeeds, tickSpeeds } from './use-backtest-replay'
import './backtest.css'

const exitLabels = {
  'opposite-break': 'Opposite breakout',
  'three-failures': 'Three failed breakouts',
  'atr-stop': 'ATR stop',
}
const usdFormatter = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

export function BacktestDock({ backtest, symbol, timeframe, precision, onPickStart }: {
  backtest: ReturnType<typeof useBacktest>; symbol: string; timeframe: ChartTimeframe; precision: number; onPickStart: () => void
}) {
  const { preference, scope } = useDisplayClock()
  const { anchor, end, picking, settings, setSettings, runs, selectedRun, mode, replay, replayUnavailable } = backtest
  const replayMode = mode === 'replay'
  const fastForward = replay.speed.kind === 'fast-forward'
  const view = replay.view
  const run = replayMode ? view?.run : selectedRun
  const result = replayMode ? view?.result : selectedRun?.result
  const markPrice = replayMode ? view?.bars.at(-1)?.close : run?.lastPrice
  const label = (time: number) => formatChartCrosshairTime(time as UTCTimestamp, preference, scope)
  const filledTrades = result?.trades.filter(trade => trade.exit) ?? []
  const totalR = filledTrades.reduce((total, trade) => total + (trade.exit?.profitR ?? 0), 0)
  const resultLabel = (time: number) => formatChartCrosshairTime(time as UTCTimestamp, preference, run?.clock)
  const price = (value: number) => value.toFixed(run?.precision ?? precision)

  return <section className="backtest-dock" aria-label="Backtest">
    <form className="backtest-controls" onSubmit={event => {
      event.preventDefault()
      backtest.run({ symbol, timeframe, precision, clock: scope })
    }}>
      <strong>MS Breakout</strong>
      <div className="backtest-modes" role="group" aria-label="Backtest mode">
        <button type="button" aria-pressed={!replayMode} onClick={() => backtest.setMode('instant')}>Instant</button>
        <button type="button" aria-pressed={replayMode} onClick={() => backtest.setMode('replay')}>True Replay</button>
      </div>
      <button type="button" aria-label="Choose backtest start on chart" title="Choose backtest start on chart"
        aria-pressed={picking} disabled={!backtest.canPick}
        onClick={picking ? backtest.cancelPicking : onPickStart}>⌖</button>
      <output>{picking ? 'Click a completed candle · Esc cancels' : anchor === null ? 'Choose a start candle' :
        `${label(anchor)} → ${end === undefined ? '—' : label(end)}`}</output>
      <label>Swing strength <input type="number" required min={swingStrengthLimits.min} max={swingStrengthLimits.max} value={Number.isNaN(settings.swingStrength) ? '' : settings.swingStrength}
        onChange={event => setSettings({ ...settings, swingStrength: event.target.valueAsNumber })} /></label>
      <label>ATR buffer (%) <input type="number" required min={0} max={maxAtrBufferPercent} value={Number.isNaN(settings.atrBufferPercent) ? '' : settings.atrBufferPercent}
        onChange={event => setSettings({ ...settings, atrBufferPercent: event.target.valueAsNumber })} /></label>
      <label>Closes <select value={settings.confirmationCloses}
        onChange={event => setSettings({ ...settings, confirmationCloses: Number(event.target.value) })}>
        {confirmationCloseOptions.map(count => <option key={count}>{count}</option>)}
      </select></label>
      <label>Failure window <select value={settings.failureWindow}
        onChange={event => setSettings({ ...settings, failureWindow: Number(event.target.value) })}>
        {failureWindowOptions.map(count => <option key={count} value={count}>{count || 'Off'}</option>)}
      </select></label>
      <label>Lots <input type="number" required min={backtest.lotQuote?.volume_min ?? Number.EPSILON}
        max={backtest.lotQuote?.volume_max} step={backtest.lotQuote?.volume_step ?? 'any'}
        aria-invalid={!backtest.validLots} value={Number.isNaN(backtest.lots) ? '' : backtest.lots}
        onChange={event => backtest.setLots(event.target.valueAsNumber)} /></label>
      <label>Stop (× ATR) <input type="number" required min={Number.EPSILON} step="any"
        value={Number.isNaN(settings.stopAtrMultiplier) ? '' : settings.stopAtrMultiplier}
        onChange={event => setSettings({ ...settings, stopAtrMultiplier: event.target.valueAsNumber })} /></label>
      <label>Stop ATR period <input type="number" required min={1} max={1000}
        value={Number.isNaN(settings.stopAtrPeriod) ? '' : settings.stopAtrPeriod}
        onChange={event => setSettings({ ...settings, stopAtrPeriod: event.target.valueAsNumber })} /></label>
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
      <button type="submit" disabled={anchor === null || picking || backtest.metadataLoading || !backtest.validLots || Boolean(replayMode && replayUnavailable)}>
        {replayMode ? view ? 'Restart replay' : 'Start replay' : 'Run backtest'}
      </button>
    </form>
    {backtest.metadataLoading && <p role="status">Loading MT5 lot limits…</p>}
    {!backtest.validLots && <p role="status">{backtest.lotQuote ?
      `Enter ${backtest.lotQuote.volume_min}–${backtest.lotQuote.volume_max} lots in steps of ${backtest.lotQuote.volume_step}.` :
      'Enter a positive lot size.'}</p>}
    {replayMode && <div className="backtest-controls backtest-playback">
      {view && !view.finished && <button type="button" onClick={replay.togglePlaying} disabled={Boolean(view.error || replayUnavailable)}>
        {view.playing ? 'Pause' : 'Play'}
      </button>}
      {view?.error && <button type="button" onClick={replay.retry} disabled={Boolean(replayUnavailable)}>Retry ticks</button>}
      {view?.time !== undefined && <span>{label(view.time)}</span>}
      <span role="status">{replayUnavailable ?? (view?.error ? `Tick load failed. ${view.error}` :
        view?.finished ? 'Replay complete' : view?.loading ? 'Loading historical ticks…' :
        view?.closeOnly ? 'Tick history is incomplete. This candle appears at close.' :
        view ? view.playing ? fastForward ? 'Fast-forwarding completed candles' : 'Playing historical ticks' : 'Replay paused' : '')}</span>
      {!!view?.gaps && <span>{view.gaps} {view.gaps === 1 ? 'candle' : 'candles'} shown at close</span>}
    </div>}
    {backtest.saveFailed && <p role="status">Browser storage is unavailable. The latest run is available for this session.</p>}
    {run && result && <div className="backtest-results">
      <div className="backtest-controls">
        {!replayMode && <label>Run <select value={run.id} onChange={event => backtest.selectRun(event.target.value)}>
          {runs.map((run, index) => <option key={run.id} value={run.id}>
            #{runs.length - index} · {run.symbol} · {run.timeframe} · Swing {run.settings.swingStrength} · {run.settings.atrBufferPercent}% ATR · {run.settings.confirmationCloses} closes · {run.settings.failureWindow} failure window
          </option>)}
        </select></label>}
        <span>{resultLabel(run.start)} → {resultLabel(run.end)}</span>
        <span>{filledTrades.length} closed · {result.trades.length - filledTrades.length} open · {totalR.toFixed(2)} R</span>
      </div>
      <div className="backtest-run-settings">
        Swing {run.settings.swingStrength} · ATR buffer {run.settings.atrBufferPercent}% · {run.settings.confirmationCloses} confirming closes ·
        Failure window {run.settings.failureWindow} · {run.settings.stopAtrMultiplier}× ATR({run.settings.stopAtrPeriod}) stop ·
        Lots {run.lots ?? '—'} · Exit on opposite breakout or three failed breakouts · No take-profit
      </div>
      {!!result.trades.length && !run.usd && <p role="status">P/L USD requires USD tick values saved with this run.</p>}
      {result.pendingEntry !== undefined && <p>Entry signal at {resultLabel(result.pendingEntry)} is awaiting the next open.</p>}
      {!result.trades.length ? <p>{view && !view.finished ? 'No trades filled yet.' : 'No trades filled in this range.'}</p> :
        <table aria-label="Backtest trades">
          <thead><tr><th>Side</th><th>Entry signal</th><th>Entry fill</th><th>Entry price</th><th>Stop</th>
            <th>Exit signal</th><th>Exit fill</th><th>Exit price</th><th>Exit reason</th><th>R</th>
            <th title="Gross estimate using the broker USD tick values saved with the run">P/L USD</th></tr></thead>
          <tbody>{result.trades.map(trade => {
            const { entry, side, stop, exit } = trade
            const pending = exit ? undefined : result.pendingExit
            const exitSignal = exit?.signalTime ?? pending?.signalTime
            const profit = backtestProfitUsd(run, trade, markPrice)
            return <tr key={entry.time}>
              <td>{side === 'long' ? 'Long' : 'Short'}</td><td>{resultLabel(entry.signalTime)}</td><td>{resultLabel(entry.time)}</td>
              <td>{price(entry.price)}</td><td>{price(stop)}</td>
              <td>{exitSignal === undefined ? '—' : resultLabel(exitSignal)}</td><td>{exit ? resultLabel(exit.time) : '—'}</td>
              <td>{exit ? price(exit.price) : '—'}</td>
              <td>{exit ? exitLabels[exit.reason] : pending ? `${exitLabels[pending.reason]} · awaiting next open` : 'Open'}</td>
              <td>{exit ? exit.profitR.toFixed(2) : '—'}</td>
              <td className="backtest-profit" data-sign={profit === undefined ? undefined : Math.sign(profit)}>
                {profit === undefined ? '—' : usdFormatter.format(profit)}{profit !== undefined && !exit && <small> Unrealized</small>}
              </td>
            </tr>
          })}</tbody>
        </table>}
    </div>}
  </section>
}
